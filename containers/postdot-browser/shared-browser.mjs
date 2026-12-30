// cspell:ignore NEWUSER infobars framenavigated indexeddb leveldb
import { spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, open as openFile, readdir, readFile, rename, rm } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'

import { errorReasonForLog, logError, logInfo, sessionRef } from './log.mjs'
import {
    applyBrowserPresentation,
    ArchiveLimitError,
    browserContextOptions,
    browserPresentationFromEnv,
    buildBrowserPresentation,
    buildChromiumArgs,
    ChromiumSandboxError,
    createPageTracker,
    defaultMaxArchiveBytes,
    isSandboxFailureMessage,
    isUnsandboxedAllowed,
    restoreProfileArchive,
} from './profiles.mjs'

/**
 * Shared `chromium-headless-shell` host for postdot-browser.
 *
 * Runs ONE browser process for all active people, giving each person an
 * isolated `BrowserContext` (separate cookies, localStorage, IndexedDB, and
 * HTTP cache). Each context's `storageState` (including IndexedDB) is
 * encrypted with AES-256-GCM under its per-profile key and saved every 60s,
 * on takeover release, on close, and after sign-in/navigation changes. If the
 * shared browser process crashes, the host restarts it automatically and
 * reopens each active profile with its encrypted `storageState` and tracked
 * tab URLs. When no contexts remain open, the shared process stops after a
 * short idle period (default 60s) and restarts on demand.
 *
 * Isolation trade-off: one shared browser process for everybody means a flaw
 * in the browser itself reaches all people on the installation. Set
 * `POSTDOT_BROWSER_MODE=isolated` (one Chromium process per person) when
 * people on the same installation do not trust each other.
 */

export const defaultMaxStorageStateBytes = 16 * 1024 * 1024
export const defaultIdleShutdownMs = 60_000
export const defaultLegacyImportMaxOrigins = 300
export const defaultLegacyImportTimeoutMs = 25_000
export const defaultLegacyImportConcurrency = 4
const maxLocalStorageScanFileBytes = 4 * 1024 * 1024
const maxLocalStorageScanTotalBytes = 32 * 1024 * 1024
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
    // Prefer the direct binary over Debian's /usr/bin/chromium-headless-shell
    // sh wrapper (which forks without exec), so process-group signals reach
    // Chromium and all helper processes cleanly.
    if (existsSync('/usr/lib/chromium/chromium-headless-shell')) {
        return { path: '/usr/lib/chromium/chromium-headless-shell', useFullChromium: false }
    }
    if (existsSync('/usr/bin/chromium-headless-shell')) {
        return { path: '/usr/bin/chromium-headless-shell', useFullChromium: false }
    }
    return { path: '/usr/bin/chromium', useFullChromium: true }
}

export function buildHeadlessShellArgs(
    directory,
    {
        allowUnsandboxed = false,
        useFullChromium = false,
        proxyServer = 'http://127.0.0.1:3128',
    } = {}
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
        ...(proxyServer
            ? [`--proxy-server=${proxyServer}`, '--proxy-bypass-list=<-loopback>']
            : []),
        '--remote-debugging-port=0',
        '--window-size=1280,800',
        `--user-data-dir=${directory}/data`,
        'about:blank',
    ]
}

export function storageStatePath(profilesDir, id) {
    return `${profilesDir}/${id}.state.aes`
}

export function legacyArchivePath(profilesDir, id) {
    return `${profilesDir}/${id}.aes`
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

/**
 * Captures Playwright `storageState({ indexedDB: true })` and saves it
 * encrypted under `key`. If the serialized state exceeds `maxBytes`, retries
 * without IndexedDB so cookies and localStorage are still preserved, and logs
 * the omission.
 */
export async function captureAndSaveStorageState({
    id,
    key,
    context,
    statePath,
    maxBytes = defaultMaxStorageStateBytes,
}) {
    let state
    try {
        state = await context.storageState({ indexedDB: true })
    } catch {
        state = await context.storageState()
    }
    const fullBytes = Buffer.byteLength(JSON.stringify(state), 'utf8')
    if (fullBytes > maxBytes) {
        logError('browser.shared.state_indexeddb_omitted', {
            session: sessionRef(id),
            bytes: fullBytes,
            maxBytes,
        })
        state = await context.storageState()
    }
    await saveEncryptedStorageState({ id, key, state, statePath, maxBytes })
    return state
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

/**
 * One-time migration from a legacy `<id>.aes` full Chromium profile archive to
 * `<id>.state.aes`. Opens the archive once with Chromium, exports its storage
 * state (including IndexedDB, falling back to cookies/localStorage if over the
 * size cap), writes `<id>.state.aes`, and leaves `<id>.aes` untouched so
 * operators can switch back to `POSTDOT_BROWSER_MODE=isolated` without losing
 * sessions.
 */
async function loadPlaywrightChromium() {
    for (const pkg of ['playwright-core', 'playwright', '@playwright/test']) {
        try {
            const mod = await import(pkg)
            if (mod?.chromium) return mod.chromium
        } catch {}
    }
    throw new Error('Playwright chromium driver is not installed')
}

function normalizeHttpOrigin(raw) {
    if (typeof raw !== 'string' || !raw) return null
    try {
        const parsed = new URL(raw)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
        if (!parsed.hostname) return null
        return parsed.origin
    } catch {
        return null
    }
}

function parseIndexedDbDirOrigin(dirName) {
    const match = /^(https?)_(.+)_(\d+)\.indexeddb\.leveldb$/i.exec(dirName)
    if (!match) return null
    const scheme = match[1].toLowerCase()
    const host = match[2]
    const port = match[3]
    const isDefaultPort =
        port === '0' ||
        (scheme === 'http' && port === '80') ||
        (scheme === 'https' && port === '443')
    return normalizeHttpOrigin(
        isDefaultPort ? `${scheme}://${host}` : `${scheme}://${host}:${port}`
    )
}

/**
 * Discovers distinct http/https origins stored in a restored Chromium profile
 * directory by inspecting IndexedDB directory names, Local Storage LevelDB
 * files, and cookie domains (as a complement). Bounded and deduplicated.
 */
export async function discoverLegacyProfileOrigins(
    dataDir,
    cookies = [],
    { maxOrigins = defaultLegacyImportMaxOrigins } = {}
) {
    const origins = new Set()
    let truncatedByCap = false
    const addOrigin = candidate => {
        const normalized = normalizeHttpOrigin(candidate)
        if (!normalized || origins.has(normalized)) return
        if (origins.size >= maxOrigins) {
            truncatedByCap = true
            return
        }
        origins.add(normalized)
    }

    const profileRoots = [`${dataDir}/Default`, dataDir].filter(
        (root, index, list) => list.indexOf(root) === index && existsSync(root)
    )

    // 1. IndexedDB directories: <scheme>_<host>_<port>.indexeddb.leveldb
    for (const root of profileRoots) {
        const idbDir = `${root}/IndexedDB`
        const entries = (await readdir(idbDir).catch(() => [])).sort()
        for (const name of entries) {
            const origin = parseIndexedDbDirOrigin(name)
            if (origin) addOrigin(origin)
        }
    }

    // 2. Local Storage LevelDB files (*.ldb, *.log)
    let scannedBytes = 0
    const originPattern = /https?:\/\/(?:\[[0-9a-fA-F:]+\]|[a-zA-Z0-9.-]+)(?::\d{1,5})?/g
    for (const root of profileRoots) {
        const lsDir = `${root}/Local Storage/leveldb`
        const entries = (await readdir(lsDir).catch(() => [])).sort()
        for (const name of entries) {
            if (!name.endsWith('.ldb') && !name.endsWith('.log')) continue
            if (scannedBytes >= maxLocalStorageScanTotalBytes) break
            const filePath = `${lsDir}/${name}`
            let handle
            try {
                handle = await openFile(filePath, 'r')
                const stat = await handle.stat()
                const toRead = Math.min(
                    stat.size,
                    maxLocalStorageScanFileBytes,
                    maxLocalStorageScanTotalBytes - scannedBytes
                )
                if (toRead <= 0) continue
                const buf = Buffer.allocUnsafe(toRead)
                const { bytesRead } = await handle.read(buf, 0, toRead, 0)
                scannedBytes += bytesRead
                const text = buf.subarray(0, bytesRead).toString('latin1')
                originPattern.lastIndex = 0
                let match
                while ((match = originPattern.exec(text)) !== null) {
                    addOrigin(match[0])
                }
            } catch {
                // Skip unreadable LevelDB file.
            } finally {
                await handle?.close().catch(() => {})
            }
        }
    }

    // 3. Cookies complement: https://<host> for each cookie domain
    for (const cookie of cookies) {
        const rawDomain = typeof cookie?.domain === 'string' ? cookie.domain.trim() : ''
        const host = rawDomain.replace(/^\.+/, '')
        if (!host) continue
        addOrigin(`https://${host}`)
    }

    return {
        origins: [...origins],
        truncatedByCap,
    }
}

export async function importLegacyArchiveToStorageState({
    id,
    key,
    archivePath,
    statePath,
    runRoot = '/run/chromium',
    maxStateBytes = defaultMaxStorageStateBytes,
    maxArchiveBytes = defaultMaxArchiveBytes,
    maxOrigins = defaultLegacyImportMaxOrigins,
    importTimeoutMs = defaultLegacyImportTimeoutMs,
    concurrency = defaultLegacyImportConcurrency,
    executablePath = process.env.POSTDOT_BROWSER_LEGACY_EXECUTABLE || '/usr/bin/chromium',
    allowUnsandboxed = isUnsandboxedAllowed(),
    proxyServer = 'http://127.0.0.1:3128',
}) {
    const startedAt = Date.now()
    const directory = await mkdtemp(`${runRoot}/import-`)
    let child
    let browser
    let browserCdp
    try {
        await mkdir(`${directory}/data`, { mode: 0o700 })
        await restoreProfileArchive({
            id,
            key,
            dataDir: `${directory}/data`,
            archivePath,
            tempDir: directory,
            maxArchiveBytes,
        })
        const isHeadlessShell = executablePath.includes('headless-shell')
        const args = isHeadlessShell
            ? buildHeadlessShellArgs(directory, {
                  allowUnsandboxed,
                  useFullChromium: false,
                  proxyServer,
              })
            : [
                  ...buildChromiumArgs(directory, { allowUnsandboxed }).filter(
                      arg =>
                          proxyServer !== null ||
                          (!arg.startsWith('--proxy-server=') &&
                              !arg.startsWith('--proxy-bypass-list='))
                  ),
                  '--headless=new',
              ]
        const env = { HOME: directory, PATH: '/usr/bin:/bin' }
        child = spawn(executablePath, args, {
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
                        ? `Legacy Chromium archive import exited with code ${child.exitCode}: ${detail}`
                        : `Legacy Chromium archive import exited with code ${child.exitCode}`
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
                    ? `Legacy Chromium archive import did not start: ${startupStderr.trim()}`
                    : 'Legacy Chromium archive import did not start'
            )
        }

        const chromium = await loadPlaywrightChromium()
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
        browserCdp = await browser.newBrowserCDPSession().catch(() => null)
        const context = browser.contexts()[0]
        if (!context) {
            throw new Error('Legacy Chromium archive import found no default context')
        }

        // Discover origins from IndexedDB dirs, Local Storage LevelDB, and cookies.
        const existingCookies = await context.cookies().catch(() => [])
        const { origins: discoveredOrigins, truncatedByCap } = await discoverLegacyProfileOrigins(
            `${directory}/data`,
            existingCookies,
            { maxOrigins }
        )

        // Fulfill every request locally with an empty HTML document so nothing
        // leaves for the network, no site scripts run, and Service Workers are
        // bypassed.
        await context.route('**/*', route =>
            route.fulfill({
                status: 200,
                contentType: 'text/html; charset=utf-8',
                body: '<!doctype html><html><body></body></html>',
            })
        )

        const deadline = Date.now() + importTimeoutMs
        let cursor = 0
        let visitedOrigins = 0
        let skippedOrigins = 0
        const workerCount = Math.min(Math.max(1, concurrency), discoveredOrigins.length)
        const workers = Array.from({ length: workerCount }, async () => {
            const page = await context.newPage()
            let pageCdp
            try {
                pageCdp = await context.newCDPSession(page)
                await pageCdp
                    .send('Network.setBypassServiceWorker', { bypass: true })
                    .catch(() => {})
            } catch {}
            try {
                while (cursor < discoveredOrigins.length) {
                    const remainingMs = deadline - Date.now()
                    if (remainingMs <= 0) break
                    const origin = discoveredOrigins[cursor++]
                    try {
                        await page.goto(`${origin}/`, {
                            waitUntil: 'domcontentloaded',
                            timeout: Math.min(3_000, remainingMs),
                        })
                        visitedOrigins += 1
                    } catch {
                        skippedOrigins += 1
                    }
                }
            } finally {
                await pageCdp?.detach().catch(() => {})
                await page.close().catch(() => {})
            }
        })
        await Promise.all(workers)

        const missingOrigins = discoveredOrigins.length - (visitedOrigins + skippedOrigins)
        const state = await captureAndSaveStorageState({
            id,
            key,
            context,
            statePath,
            maxBytes: maxStateBytes,
        })
        logInfo('browser.shared.archive_imported', {
            session: sessionRef(id),
            cookies: state?.cookies?.length ?? 0,
            origins: state?.origins?.length ?? 0,
            discoveredOrigins: discoveredOrigins.length,
            visitedOrigins,
            skippedOrigins,
            missingOrigins,
            truncatedByCap,
            durationMs: Date.now() - startedAt,
        })
        await browserCdp?.send('Browser.close').catch(() => {})
        await browser.close().catch(() => {})
        try {
            if (child.pid) process.kill(-child.pid, 'SIGTERM')
        } catch {}
        await Promise.race([exit, delay(2000)])
        try {
            if (child.pid) process.kill(-child.pid, 'SIGKILL')
        } catch {}
        return state
    } catch (error) {
        await browserCdp?.send('Browser.close').catch(() => {})
        await browser?.close().catch(() => {})
        try {
            if (child?.pid) process.kill(-child.pid, 'SIGKILL')
        } catch {}
        logError('browser.shared.archive_import_failed', {
            session: sessionRef(id),
            reason: errorReasonForLog(error instanceof Error ? error.message : String(error)),
        })
        throw error
    } finally {
        await rm(directory, { recursive: true, force: true }).catch(() => {})
    }
}

async function launchSharedBrowserProcess({ allowUnsandboxed, executable, runRoot, proxyServer }) {
    const directory = await mkdtemp(`${runRoot}/shared-`)
    let child
    let browser
    try {
        await mkdir(`${directory}/data`, { mode: 0o700 })
        const env = { HOME: directory, PATH: '/usr/bin:/bin' }
        const args = buildHeadlessShellArgs(directory, {
            allowUnsandboxed,
            useFullChromium: executable.useFullChromium,
            proxyServer,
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
        const chromium = await loadPlaywrightChromium()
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
                await browserCdp?.send('Browser.close').catch(() => {})
                await browser.close().catch(() => {})
                try {
                    if (child.pid) process.kill(-child.pid, 'SIGTERM')
                } catch {}
                await Promise.race([exit, delay(2000)])
                // Always SIGKILL the entire process group even if the leader already exited,
                // so no orphaned Chromium helper/zygote processes remain at rest.
                try {
                    if (child.pid) process.kill(-child.pid, 'SIGKILL')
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
 * `BrowserContext` per profile, encrypted `storageState` checkpoints, legacy
 * `.aes` archive migration, idle shutdown at rest, and automatic crash
 * recovery.
 */
export function createSharedBrowserHost(options = {}) {
    const profilesDir = options.profilesDir ?? '/profiles'
    const runRoot = options.runRoot ?? '/run/chromium'
    const maxStateBytes = options.maxStateBytes ?? defaultMaxStorageStateBytes
    const maxArchiveBytes = options.maxArchiveBytes ?? defaultMaxArchiveBytes
    const now = options.now ?? Date.now
    const signInCheckpointDebounceMs = options.signInCheckpointDebounceMs ?? 1_500
    const idleShutdownMs = options.idleShutdownMs ?? defaultIdleShutdownMs
    const proxyServer =
        options.proxyServer !== undefined ? options.proxyServer : 'http://127.0.0.1:3128'
    const launch =
        options.launch ??
        (() =>
            launchSharedBrowserProcess({
                allowUnsandboxed:
                    options.allowUnsandboxed !== undefined
                        ? options.allowUnsandboxed
                        : isUnsandboxedAllowed(),
                executable: options.executable ?? resolveHeadlessShellExecutable(),
                runRoot,
                proxyServer,
            }))
    const importLegacyArchive =
        options.importLegacyArchive ??
        (({ id, key, archivePath, statePath }) =>
            importLegacyArchiveToStorageState({
                id,
                key,
                archivePath,
                statePath,
                runRoot,
                maxStateBytes,
                maxArchiveBytes,
                ...(options.legacyExecutablePath
                    ? { executablePath: options.legacyExecutablePath }
                    : {}),
                ...(options.allowUnsandboxed !== undefined
                    ? { allowUnsandboxed: options.allowUnsandboxed }
                    : {}),
                proxyServer,
            }))

    let instance = null
    let launching = null
    let shuttingDown = null
    let idleTimer = null
    let openingCount = 0
    let stopping = false
    const contexts = new Map()
    // When the shared browser dies (e.g. SIGKILL), Playwright can emit
    // `context.on('close')` a few milliseconds before `browser.on('disconnected')`
    // or `child.once('exit')`. Keep unexpected closes briefly so
    // `onUnexpectedExit` always recovers every affected profile.
    const recentlyClosed = new Map()

    function cancelIdleShutdown() {
        if (idleTimer) {
            clearTimeout(idleTimer)
            idleTimer = null
        }
    }

    function scheduleIdleShutdownIfEmpty() {
        if (
            stopping ||
            !instance ||
            instance.dead ||
            contexts.size > 0 ||
            openingCount > 0 ||
            idleShutdownMs <= 0
        ) {
            return
        }
        cancelIdleShutdown()
        idleTimer = setTimeout(() => {
            idleTimer = null
            void shutdownIdleBrowser()
        }, idleShutdownMs)
        idleTimer.unref?.()
    }

    async function shutdownIdleBrowser() {
        cancelIdleShutdown()
        if (
            stopping ||
            !instance ||
            instance.dead ||
            contexts.size > 0 ||
            openingCount > 0 ||
            launching ||
            shuttingDown
        ) {
            return
        }
        const victim = instance
        instance = null
        victim.intentionalStop = true
        victim.dead = true
        shuttingDown = (async () => {
            await victim.kill().catch(() => {})
            logInfo('browser.shared.idle_stopped', {})
        })().finally(() => {
            shuttingDown = null
        })
        await shuttingDown
    }

    async function ensureBrowser() {
        cancelIdleShutdown()
        while (shuttingDown) {
            await shuttingDown
        }
        if (instance && !instance.dead) return instance
        if (launching) return launching
        launching = (async () => {
            const started = await launch()
            const holder = {
                ...started,
                dead: false,
                intentionalStop: false,
            }
            const onUnexpectedExit = () => {
                if (holder.dead || holder.intentionalStop) return
                holder.dead = true
                if (instance === holder) instance = null
                cancelIdleShutdown()
                if (stopping) return

                // Snapshot every active context's last known tabs before clearing,
                // plus any context whose unexpected `close` fired just ahead of
                // the browser disconnect during a crash.
                const crashedById = new Map()
                const cutoff = Date.now() - 1_000
                for (const [id, recent] of recentlyClosed.entries()) {
                    if (recent.closedAt >= cutoff) {
                        crashedById.set(id, { id, snapshot: recent.snapshot })
                    }
                }
                recentlyClosed.clear()
                for (const [id, entry] of contexts.entries()) {
                    entry.markDead()
                    crashedById.set(id, { id, snapshot: entry.lastSnapshot })
                }
                const crashed = [...crashedById.values()]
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
        cancelIdleShutdown()
        openingCount += 1
        let registered = false
        try {
            const statePath = storageStatePath(profilesDir, id)
            const archivePath = legacyArchivePath(profilesDir, id)
            let restoredState = await restoreEncryptedStorageState({
                id,
                key,
                statePath,
                maxBytes: maxStateBytes,
            })
            if (restoredState === undefined && existsSync(archivePath)) {
                restoredState = await importLegacyArchive({
                    id,
                    key,
                    archivePath,
                    statePath,
                })
            }

            const host = await ensureBrowser()
            const initialPresentation = {
                ...buildBrowserPresentation({
                    product: host.browserProduct,
                    ...browserPresentationFromEnv(),
                }),
            }
            if (!initialPresentation.acceptLanguage) {
                initialPresentation.acceptLanguage = 'en-US,en;q=0.9'
            }
            const presentationHolder = { current: initialPresentation }
            const context = await host.browser.newContext({
                ...browserContextOptions,
                acceptDownloads: false,
                ...(initialPresentation.userAgent
                    ? { userAgent: initialPresentation.userAgent }
                    : {}),
                ...(initialPresentation.locale ? { locale: initialPresentation.locale } : {}),
                ...(initialPresentation.timeZone
                    ? { timezoneId: initialPresentation.timeZone }
                    : {}),
                ...(restoredState ? { storageState: restoredState } : {}),
            })
            context.setDefaultTimeout(7500)

            const presentationSessions = new WeakMap()
            async function ensurePagePresentation(page) {
                if (!page || page.isClosed?.() || typeof context.newCDPSession !== 'function') {
                    return
                }
                try {
                    let cdp = presentationSessions.get(page)
                    if (!cdp) {
                        cdp = await context.newCDPSession(page)
                        presentationSessions.set(page, cdp)
                        page.once?.('close', () => {
                            presentationSessions.delete(page)
                            void cdp.detach?.().catch(() => {})
                        })
                    }
                    await applyBrowserPresentation(cdp, presentationHolder.current)
                } catch {}
            }

            const tracker = await createPageTracker(context, {
                presentation: () => presentationHolder.current,
            })
            if (tracker.current && !tracker.current.isClosed()) {
                await ensurePagePresentation(tracker.current)
            }

            let alive = true
            let closing = false
            let closed = false
            let lastSnapshot = { tabs: [], activeIndex: 0 }
            let lastCookieCount = restoredState?.cookies?.length ?? 0
            let lastOriginCount = restoredState?.origins?.length ?? 0
            let checkpointTimer = null
            // All state writes (periodic, post-navigation, explicit save, close)
            // go through this single queue so an older capture can never overwrite
            // a newer one.
            let saveQueue = Promise.resolve()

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
                        lastSnapshot = {
                            tabs,
                            activeIndex: Math.min(activeIndex, tabs.length - 1),
                        }
                    }
                } catch {}
            }

            function saveState({ allowClosing = false, onlyIfChanged = false } = {}) {
                const task = saveQueue
                    .catch(() => {})
                    .then(async () => {
                        if (!alive || closed || (closing && !allowClosing)) return
                        if (onlyIfChanged) {
                            let probe
                            try {
                                probe = await context.storageState({ indexedDB: true })
                            } catch {
                                probe = await context.storageState()
                            }
                            const cookieCount = probe?.cookies?.length ?? 0
                            const originCount = probe?.origins?.length ?? 0
                            if (
                                cookieCount === lastCookieCount &&
                                originCount === lastOriginCount &&
                                cookieCount === 0 &&
                                originCount === 0
                            ) {
                                return
                            }
                        }
                        const saved = await captureAndSaveStorageState({
                            id,
                            key,
                            context,
                            statePath,
                            maxBytes: maxStateBytes,
                        })
                        lastCookieCount = saved?.cookies?.length ?? 0
                        lastOriginCount = saved?.origins?.length ?? 0
                        refreshSnapshot()
                    })
                saveQueue = task
                return task
            }

            function schedulePostNavigationCheckpoint() {
                if (!alive || closing || closed) return
                if (checkpointTimer) clearTimeout(checkpointTimer)
                checkpointTimer = setTimeout(() => {
                    checkpointTimer = null
                    if (!alive || closing || closed) return
                    void saveState({ onlyIfChanged: true }).catch(() => {
                        // Best-effort background checkpoint; periodic 60s checkpoint and close() will retry.
                    })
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
            registered = true

            context.on?.('close', () => {
                if (!alive) return
                // If the shared browser itself disconnected/crashed, keep this
                // entry in `contexts` so `onUnexpectedExit` recovers it.
                if (host.dead || host.browser?.isConnected?.() === false) return
                alive = false
                contexts.delete(id)
                if (checkpointTimer) {
                    clearTimeout(checkpointTimer)
                    checkpointTimer = null
                }
                if (!closing && !closed) {
                    recentlyClosed.set(id, { snapshot: lastSnapshot, closedAt: Date.now() })
                    // Defer onExit briefly so a browser-wide crash (where
                    // context 'close' fires a few ms before 'disconnected')
                    // hands recovery to onUnexpectedExit instead of evicting
                    // the profile key first.
                    const timer = setTimeout(() => {
                        if (!host.dead && !stopping) onExit?.()
                    }, 30)
                    timer.unref?.()
                }
                scheduleIdleShutdownIfEmpty()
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
                        await ensurePagePresentation(page)
                    }
                },
                async getPage() {
                    const current = tracker.current
                    if (current && !current.isClosed()) {
                        await ensurePagePresentation(current)
                        return current
                    }
                    const fresh = await context.newPage()
                    watchPage(fresh)
                    await ensurePagePresentation(fresh)
                    return fresh
                },
                drainOpenedTabs: () => tracker.drainOpenedTabs(),
                isAlive: () => alive && !host.dead,
                async save() {
                    await saveState()
                },
                async close({ save = true } = {}) {
                    if (closing || closed) return
                    closing = true
                    if (checkpointTimer) {
                        clearTimeout(checkpointTimer)
                        checkpointTimer = null
                    }
                    try {
                        if (save && alive && !host.dead) {
                            await saveState({ allowClosing: true }).catch(error => {
                                if (error instanceof ArchiveLimitError) throw error
                                logError('browser.shared.save_failed', { session: sessionRef(id) })
                            })
                        }
                    } finally {
                        closed = true
                        alive = false
                        contexts.delete(id)
                        await context.close().catch(() => {})
                        scheduleIdleShutdownIfEmpty()
                    }
                },
                lastSaved: now(),
                openedAt: now(),
                lastUsed: now(),
                lastActivityAt: now(),
                dirty: false,
            }
        } finally {
            openingCount -= 1
            if (!registered) {
                scheduleIdleShutdownIfEmpty()
            }
        }
    }

    async function stop() {
        stopping = true
        cancelIdleShutdown()
        while (shuttingDown) {
            await shuttingDown
        }
        const current = instance
        instance = null
        contexts.clear()
        if (current) {
            current.intentionalStop = true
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
        get processPid() {
            return instance?.child?.pid ?? null
        },
    }
}
