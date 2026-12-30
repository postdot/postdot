// cspell:ignore NEWUSER infobars framenavigated
import { spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, open as openFile, readFile, rename, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

import { logError, logInfo, sessionRef } from './log.mjs'
import {
    applyBrowserPresentation,
    ArchiveLimitError,
    browserContextOptions,
    browserPresentationFromEnv,
    buildBrowserPresentation,
    ChromiumSandboxError,
    createPageTracker,
    isSandboxFailureMessage,
    isUnsandboxedAllowed,
} from './profiles.mjs'

/**
 * Shared `chromium-headless-shell` host for postdot-browser.
 *
 * Runs ONE browser process for all active people, giving each person an
 * isolated `BrowserContext` (separate cookies, localStorage, IndexedDB, and
 * HTTP cache). Each context's `storageState` is encrypted with AES-256-GCM
 * under its per-profile key and saved every 60s, on takeover release, and
 * after sign-in/navigation changes. If the shared browser process crashes,
 * the host restarts it automatically and reopens each active profile with its
 * encrypted `storageState` and tracked tab URLs.
 *
 * Set `POSTDOT_BROWSER_MODE=isolated` to fall back to the legacy one-Chromium-
 * process-per-person mode.
 */

export const defaultMaxStorageStateBytes = 16 * 1024 * 1024
const stateHeaderBytes = 28
const maxStartupStderrBytes = 8192

export function resolveBrowserMode(env = process.env) {
    return env.POSTDOT_BROWSER_MODE === 'isolated' ? 'isolated' : 'shared'
}

export function resolveHeadlessShellExecutable(env = process.env) {
    if (env.POSTDOT_BROWSER_EXECUTABLE) {
        return {
            path: env.POSTDOT_BROWSER_EXECUTABLE,
            useFullChromium: !env.POSTDOT_BROWSER_EXECUTABLE.includes('headless-shell'),
        }
    }
    if (existsSync('/usr/bin/chromium-headless-shell')) {
        return { path: '/usr/bin/chromium-headless-shell', useFullChromium: false }
    }
    return { path: '/usr/bin/chromium', useFullChromium: true }
}

export function buildHeadlessShellArgs(
    directory,
    { allowUnsandboxed = false, useFullChromium = false } = {}
) {
    return [
        ...(allowUnsandboxed ? ['--no-sandbox'] : []),
        ...(useFullChromium ? ['--headless=new'] : []),
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-blink-features=AutomationControlled',
        '--disable-quic',
        '--disable-background-networking',
        '--disk-cache-size=33554432',
        '--media-cache-size=33554432',
        '--proxy-server=http://127.0.0.1:3128',
        '--proxy-bypass-list=<-loopback>',
        '--remote-debugging-port=0',
        '--window-size=1280,800',
        `--user-data-dir=${directory}/data`,
        'about:blank',
    ]
}

export function storageStatePath(profilesDir, id) {
    return `${profilesDir}/${id}.state.aes`
}

/** Encrypts a Playwright `storageState` object with AES-256-GCM and writes it atomically. */
export async function saveEncryptedStorageState({
    id,
    key,
    state,
    statePath,
    maxBytes = defaultMaxStorageStateBytes,
}) {
    const plaintext = Buffer.from(JSON.stringify(state), 'utf8')
    if (plaintext.byteLength > maxBytes) {
        throw new ArchiveLimitError('Browser session state exceeds the maximum allowed size')
    }
    const iv = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, iv)
    cipher.setAAD(Buffer.from(id, 'utf8'))
    const encrypted = Buffer.concat([cipher.update(plaintext), cipher.final()])
    const tag = cipher.getAuthTag()
    const payload = Buffer.concat([iv, tag, encrypted])

    const tmpPath = `${statePath}.${randomBytes(6).toString('hex')}.tmp`
    const handle = await openFile(tmpPath, 'w', 0o600)
    try {
        await handle.writeFile(payload)
        await handle.sync()
    } finally {
        await handle.close()
    }
    try {
        await rename(tmpPath, statePath)
    } catch (error) {
        await rm(tmpPath, { force: true }).catch(() => {})
        throw error
    }
}

/** Reads and decrypts a previously saved Playwright `storageState`, or returns undefined if absent. */
export async function restoreEncryptedStorageState({
    id,
    key,
    statePath,
    maxBytes = defaultMaxStorageStateBytes,
}) {
    let raw
    try {
        raw = await readFile(statePath)
    } catch (error) {
        if (error && error.code === 'ENOENT') return undefined
        throw error
    }
    if (raw.byteLength < stateHeaderBytes) {
        throw new Error('Encrypted browser session state is truncated')
    }
    if (raw.byteLength > maxBytes + stateHeaderBytes) {
        throw new ArchiveLimitError('Browser session state exceeds the maximum allowed size')
    }
    const iv = raw.subarray(0, 12)
    const tag = raw.subarray(12, 28)
    const ciphertext = raw.subarray(28)
    const decipher = createDecipheriv('aes-256-gcm', key, iv)
    decipher.setAAD(Buffer.from(id, 'utf8'))
    decipher.setAuthTag(tag)
    const plaintext = Buffer.concat([decipher.update(ciphertext), decipher.final()])
    return JSON.parse(plaintext.toString('utf8'))
}

async function launchSharedBrowserProcess({ allowUnsandboxed, executable, runRoot }) {
    const directory = await mkdtemp(`${runRoot}/shared-`)
    let child
    let browser
    try {
        await mkdir(`${directory}/data`, { mode: 0o700 })
        const env = { HOME: directory, PATH: '/usr/bin:/bin' }
        const args = buildHeadlessShellArgs(directory, {
            allowUnsandboxed,
            useFullChromium: executable.useFullChromium,
        })
        child = spawn(executable.path, args, {
            env,
            detached: true,
            stdio: ['ignore', 'ignore', 'pipe'],
        })
        let startupStderr = ''
        let capturing = true
        child.stderr?.on('data', chunk => {
            if (!capturing || startupStderr.length >= maxStartupStderrBytes) return
            startupStderr += chunk
                .toString('utf8')
                .slice(0, maxStartupStderrBytes - startupStderr.length)
        })
        const exit = once(child, 'exit')
        exit.catch(() => {})

        let port
        for (let attempt = 0; attempt < 100; attempt++) {
            if (child.exitCode !== null || !child.pid) {
                const detail = startupStderr.trim()
                if (!allowUnsandboxed && isSandboxFailureMessage(detail)) {
                    throw new ChromiumSandboxError(
                        `Chromium's user-namespace sandbox failed to start (${detail}).`
                    )
                }
                throw new Error(
                    detail
                        ? `Chromium exited with code ${child.exitCode}: ${detail}`
                        : `Chromium exited with code ${child.exitCode}`
                )
            }
            const endpoint = await readFile(`${directory}/data/DevToolsActivePort`, 'utf8').catch(
                () => ''
            )
            port = endpoint.split('\n')[0]
            if (port) break
            await delay(50)
        }
        capturing = false
        if (!port) {
            throw new Error(
                startupStderr.trim()
                    ? `Chromium did not start: ${startupStderr.trim()}`
                    : 'Chromium did not start'
            )
        }
        const { chromium } = await import('playwright-core')
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
        let browserCdp = null
        let browserProduct = null
        try {
            browserCdp = await browser.newBrowserCDPSession()
            await browserCdp
                .send('Browser.setDownloadBehavior', { behavior: 'deny' })
                .catch(() => {})
            browserProduct =
                (await browserCdp.send('Browser.getVersion').catch(() => null))?.product ?? null
        } catch {
            // Continue if Browser domain is unavailable.
        }
        return {
            child,
            browser,
            browserCdp,
            browserProduct,
            directory,
            async kill() {
                await browser.close().catch(() => {})
                try {
                    if (child.pid) process.kill(-child.pid, 'SIGTERM')
                } catch {}
                await Promise.race([exit, delay(2000)])
                try {
                    if (child.pid && child.exitCode === null) process.kill(-child.pid, 'SIGKILL')
                } catch {}
                await rm(directory, { recursive: true, force: true }).catch(() => {})
            },
        }
    } catch (error) {
        await browser?.close().catch(() => {})
        try {
            if (child?.pid) process.kill(-child.pid, 'SIGKILL')
        } catch {}
        await rm(directory, { recursive: true, force: true }).catch(() => {})
        throw error
    }
}

/**
 * Manages one shared `chromium-headless-shell` process with an isolated
 * `BrowserContext` per profile, encrypted `storageState` checkpoints, and
 * automatic crash recovery.
 */
export function createSharedBrowserHost(options = {}) {
    const profilesDir = options.profilesDir ?? '/profiles'
    const runRoot = options.runRoot ?? '/run/chromium'
    const maxStateBytes = options.maxStateBytes ?? defaultMaxStorageStateBytes
    const now = options.now ?? Date.now
    const signInCheckpointDebounceMs = options.signInCheckpointDebounceMs ?? 1_500
    const launch =
        options.launch ??
        (() =>
            launchSharedBrowserProcess({
                allowUnsandboxed: isUnsandboxedAllowed(),
                executable: resolveHeadlessShellExecutable(),
                runRoot,
            }))

    let instance = null
    let launching = null
    let stopping = false
    const contexts = new Map()

    async function ensureBrowser() {
        if (instance && !instance.dead) return instance
        if (launching) return launching
        launching = (async () => {
            const started = await launch()
            const holder = {
                ...started,
                dead: false,
            }
            const onUnexpectedExit = () => {
                if (holder.dead) return
                holder.dead = true
                if (instance === holder) instance = null
                if (stopping) return

                // Snapshot every active context's last known tabs before clearing.
                const crashed = []
                for (const [id, entry] of contexts.entries()) {
                    entry.markDead()
                    crashed.push({ id, snapshot: entry.lastSnapshot })
                }
                contexts.clear()
                logError('browser.shared.crashed', { affectedProfiles: crashed.length })
                void rm(holder.directory, { recursive: true, force: true }).catch(() => {})
                options.onCrash?.(crashed)
            }
            started.child?.once?.('exit', onUnexpectedExit)
            started.browser?.on?.('disconnected', onUnexpectedExit)
            instance = holder
            logInfo('browser.shared.started', { product: holder.browserProduct ?? 'unknown' })
            return holder
        })().finally(() => {
            launching = null
        })
        return launching
    }

    async function openProfile(id, key, slot, { onExit } = {}) {
        const host = await ensureBrowser()
        const statePath = storageStatePath(profilesDir, id)
        const restoredState = await restoreEncryptedStorageState({
            id,
            key,
            statePath,
            maxBytes: maxStateBytes,
        })
        const context = await host.browser.newContext({
            ...browserContextOptions,
            acceptDownloads: false,
            ...(restoredState ? { storageState: restoredState } : {}),
        })
        context.setDefaultTimeout(7500)

        const presentationHolder = {
            current: {
                ...buildBrowserPresentation({
                    product: host.browserProduct,
                    ...browserPresentationFromEnv(),
                }),
            },
        }
        const tracker = await createPageTracker(context, {
            presentation: () => presentationHolder.current,
        })

        let alive = true
        let closed = false
        let lastSnapshot = { tabs: [], activeIndex: 0 }
        let lastCookieCount = restoredState?.cookies?.length ?? 0
        let checkpointTimer = null
        let saving = null

        function refreshSnapshot() {
            try {
                const pages = tracker.listPages().filter(p => !p.isClosed())
                const current = tracker.current
                const tabs = pages
                    .map(p => ({ url: typeof p.url === 'function' ? p.url() : 'about:blank' }))
                    .filter(t => t.url && t.url !== 'about:blank')
                const activeIndex = Math.max(
                    0,
                    pages.findIndex(p => p === current)
                )
                if (tabs.length > 0) {
                    lastSnapshot = { tabs, activeIndex: Math.min(activeIndex, tabs.length - 1) }
                }
            } catch {}
        }

        async function saveState() {
            if (!alive || closed) return
            if (saving) return saving
            saving = (async () => {
                const state = await context.storageState()
                lastCookieCount = state?.cookies?.length ?? 0
                await saveEncryptedStorageState({
                    id,
                    key,
                    state,
                    statePath,
                    maxBytes: maxStateBytes,
                })
                refreshSnapshot()
            })().finally(() => {
                saving = null
            })
            return saving
        }

        function schedulePostNavigationCheckpoint() {
            if (!alive || closed) return
            if (checkpointTimer) clearTimeout(checkpointTimer)
            checkpointTimer = setTimeout(() => {
                checkpointTimer = null
                if (!alive || closed) return
                void (async () => {
                    try {
                        const state = await context.storageState()
                        const cookieCount = state?.cookies?.length ?? 0
                        // Save immediately when cookies/origins appear or change (e.g. after sign-in).
                        if (cookieCount !== lastCookieCount || cookieCount > 0) {
                            lastCookieCount = cookieCount
                            await saveEncryptedStorageState({
                                id,
                                key,
                                state,
                                statePath,
                                maxBytes: maxStateBytes,
                            })
                        }
                    } catch {
                        // Best-effort background checkpoint; periodic 60s checkpoint will retry.
                    }
                })()
            }, signInCheckpointDebounceMs)
            checkpointTimer.unref?.()
        }

        const watchPage = page => {
            if (!page || typeof page.on !== 'function') return
            const onNav = () => {
                refreshSnapshot()
                schedulePostNavigationCheckpoint()
            }
            page.on('load', onNav)
            page.on('framenavigated', frame => {
                if (frame === page.mainFrame?.()) {
                    refreshSnapshot()
                }
            })
        }
        for (const p of tracker.listPages()) watchPage(p)
        tracker.onPopupOpened?.(watchPage)
        tracker.onCurrentChanged?.(() => refreshSnapshot())

        const entry = {
            get lastSnapshot() {
                return lastSnapshot
            },
            markDead() {
                alive = false
                if (checkpointTimer) {
                    clearTimeout(checkpointTimer)
                    checkpointTimer = null
                }
            },
        }
        contexts.set(id, entry)

        context.on?.('close', () => {
            if (!alive) return
            alive = false
            contexts.delete(id)
            if (checkpointTimer) {
                clearTimeout(checkpointTimer)
                checkpointTimer = null
            }
            if (!closed) onExit?.()
        })

        return {
            slot,
            get page() {
                return tracker.current
            },
            pageTracker: tracker,
            get presentation() {
                return presentationHolder.current
            },
            async setPresentation(patch) {
                const next = { ...presentationHolder.current, ...patch }
                presentationHolder.current = next
                for (const page of tracker.listPages()) {
                    if (page.isClosed()) continue
                    try {
                        const cdp = await context.newCDPSession(page)
                        await applyBrowserPresentation(cdp, next)
                        await cdp.detach().catch(() => {})
                    } catch {}
                }
            },
            async getPage() {
                const current = tracker.current
                if (current && !current.isClosed()) return current
                const fresh = await context.newPage()
                watchPage(fresh)
                return fresh
            },
            isAlive: () => alive && !host.dead,
            async save() {
                await saveState()
            },
            async close({ save = true } = {}) {
                if (closed) return
                closed = true
                if (checkpointTimer) {
                    clearTimeout(checkpointTimer)
                    checkpointTimer = null
                }
                try {
                    if (save && alive && !host.dead) {
                        await saveState().catch(error => {
                            if (error instanceof ArchiveLimitError) throw error
                            logError('browser.shared.save_failed', { session: sessionRef(id) })
                        })
                    }
                } finally {
                    alive = false
                    contexts.delete(id)
                    await context.close().catch(() => {})
                }
            },
            lastSaved: now(),
            openedAt: now(),
            lastUsed: now(),
            lastActivityAt: now(),
            dirty: false,
        }
    }

    async function stop() {
        stopping = true
        const current = instance
        instance = null
        contexts.clear()
        if (current) {
            await current.kill().catch(() => {})
        }
    }

    return {
        openProfile,
        stop,
        /** For tests and diagnostics. */
        get activeCount() {
            return contexts.size
        },
        get processAlive() {
            return instance !== null && !instance.dead
        },
    }
}
