// cspell:ignore nolisten NEWUSER
import { execFile, spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, open as openFile, readFile, rename, rm, stat } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

import { logError, sessionRef } from './log.mjs'

const runExecFile = promisify(execFile)
export const defaultMaxArchiveBytes = 200 * 1024 * 1024
export const browserContextOptions = Object.freeze({ acceptDownloads: false })
const archiveHeaderBytes = 28
const defaultIdleMs = 5 * 60_000
const defaultCheckpointIntervalMs = 60_000
const defaultMaxSlots = 4
const defaultMaxSlotsPerUser = 2
const defaultMaxQueueDepth = 16
const defaultMaxTotalQueued = 32
// Bounds a running action whose caller sent no deadline. Matches the
// control server's maxCommandTimeoutMs, so a wedged action without an
// explicit deadline still cannot hold the profile queue past one minute.
const defaultActionTimeoutMs = 60_000
const defaultTimeoutSaveMs = 10_000
const maxStartupStderrBytes = 8192

export class ChromiumSandboxError extends Error {
    constructor(message) {
        super(message)
        this.name = 'ChromiumSandboxError'
        this.code = 'SANDBOX_UNAVAILABLE'
    }
}

export class ArchiveLimitError extends Error {
    constructor(message) {
        super(message)
        this.name = 'ArchiveLimitError'
        this.code = 'ARCHIVE_TOO_LARGE'
        this.status = 413
    }
}

export class BrowserLimitError extends Error {
    constructor(status, message, code) {
        super(message)
        this.name = 'BrowserLimitError'
        this.status = status
        this.code = code
    }
}

export class CommandTimeoutError extends Error {
    constructor(message = 'Browser command timed out') {
        super(message)
        this.name = 'CommandTimeoutError'
        this.code = 'COMMAND_TIMEOUT'
        this.status = 408
    }
}

export class CommandCancelledError extends Error {
    constructor(message = 'Browser command was cancelled') {
        super(message)
        this.name = 'CommandCancelledError'
        this.code = 'COMMAND_CANCELLED'
        this.status = 499
    }
}

export function isUnsandboxedAllowed(env = process.env) {
    return env.POSTDOT_BROWSER_ALLOW_UNSANDBOXED === 'true'
}

export function isSandboxFailureMessage(stderr) {
    if (!stderr) return false
    return /Failed to move to new namespace|No usable sandbox|SUID sandbox helper|CLONE_NEWUSER|Operation not permitted/i.test(
        stderr
    )
}

export function buildChromiumArgs(directory, slot, { allowUnsandboxed = false } = {}) {
    return [
        '-a',
        '-n',
        String(100 + slot),
        '-s',
        '-screen 0 1366x900x24 -nolisten tcp',
        '/usr/bin/chromium',
        ...(allowUnsandboxed ? ['--no-sandbox'] : []),
        '--no-first-run',
        '--disable-quic',
        '--disable-background-networking',
        '--proxy-server=http://127.0.0.1:3128',
        '--proxy-bypass-list=<-loopback>',
        '--remote-debugging-port=0',
        '--window-size=1280,800',
        `--user-data-dir=${directory}/data`,
        'about:blank',
    ]
}

/**
 * Streams a gzipped tar of `dataDir` directly through AES-256-GCM into a temporary
 * file, flushes it to disk, writes the GCM auth tag into the 28-byte header, and atomically
 * renames it over `archivePath`. Never buffers the archive in RAM.
 */
export async function saveProfileArchive({
    id,
    key,
    dataDir,
    archivePath,
    maxArchiveBytes = defaultMaxArchiveBytes,
    allowFileChanged = false,
    atomicRename = rename,
}) {
    const tmpPath = `${archivePath}.${randomBytes(6).toString('hex')}.tmp`
    const associatedData = Buffer.from(id)
    const nonce = randomBytes(12)
    const cipher = createCipheriv('aes-256-gcm', key, nonce)
    cipher.setAAD(associatedData)

    let fh
    let tar
    try {
        fh = await openFile(tmpPath, 'w', 0o600)
        const header = Buffer.alloc(archiveHeaderBytes)
        nonce.copy(header, 0)
        await fh.write(header, 0, archiveHeaderBytes, 0)

        tar = spawn(
            'tar',
            [
                '-czf',
                '-',
                '--exclude=Singleton*',
                '--exclude=DevToolsActivePort',
                '--exclude=Cache',
                '--exclude=Code Cache',
                '--exclude=GPUCache',
                '-C',
                dataDir,
                '.',
            ],
            { stdio: ['ignore', 'pipe', 'pipe'] }
        )

        let tarStderr = ''
        tar.stderr?.on('data', chunk => {
            if (tarStderr.length >= 4096) return
            tarStderr += chunk.toString('utf8').slice(0, 4096 - tarStderr.length)
        })
        const tarExit = once(tar, 'exit')
        tarExit.catch(() => {})

        let writtenBytes = 0
        let fileOffset = archiveHeaderBytes
        for await (const chunk of tar.stdout) {
            writtenBytes += chunk.length
            if (writtenBytes > maxArchiveBytes) {
                throw new ArchiveLimitError(
                    `Browser profile archive exceeds the ${maxArchiveBytes} byte limit`
                )
            }
            const encrypted = cipher.update(chunk)
            if (encrypted.length > 0) {
                await fh.write(encrypted, 0, encrypted.length, fileOffset)
                fileOffset += encrypted.length
            }
        }

        const [code, signal] = await tarExit
        const okExit = code === 0 || (allowFileChanged && code === 1)
        if (!okExit) {
            const detail = tarStderr.trim()
            throw new Error(
                detail
                    ? `tar exited with code ${code ?? signal}: ${detail}`
                    : `tar exited with code ${code ?? signal}`
            )
        }

        const finalChunk = cipher.final()
        if (finalChunk.length > 0) {
            await fh.write(finalChunk, 0, finalChunk.length, fileOffset)
            fileOffset += finalChunk.length
        }

        const authTag = cipher.getAuthTag()
        await fh.write(authTag, 0, 16, 12)
        await fh.sync()
        await fh.close()
        fh = undefined

        await atomicRename(tmpPath, archivePath)
        return { bytes: fileOffset }
    } catch (error) {
        if (tar && tar.exitCode === null && tar.signalCode === null) {
            try {
                tar.kill('SIGKILL')
            } catch {
                // Already exited.
            }
        }
        if (fh) {
            await fh.close().catch(() => {})
        }
        await rm(tmpPath, { force: true }).catch(() => {})
        throw error
    }
}

/**
 * Streams an AES-256-GCM encrypted `.aes` archive to a temporary tar.gz file,
 * verifies the GCM auth tag before extracting, and unpacks into `dataDir`.
 */
export async function restoreProfileArchive({
    id,
    key,
    dataDir,
    archivePath,
    tempDir,
    maxArchiveBytes = defaultMaxArchiveBytes,
}) {
    let info
    try {
        info = await stat(archivePath)
    } catch (error) {
        if (error.code === 'ENOENT') return false
        throw error
    }
    if (info.size < archiveHeaderBytes) {
        throw new Error('Browser profile archive is corrupted')
    }
    if (info.size - archiveHeaderBytes > maxArchiveBytes) {
        throw new ArchiveLimitError(
            `Browser profile archive exceeds the ${maxArchiveBytes} byte limit`
        )
    }

    const restorePath = `${tempDir}/restore.tar.gz`
    let inHandle
    let outHandle
    try {
        inHandle = await openFile(archivePath, 'r')
        const header = Buffer.alloc(archiveHeaderBytes)
        const { bytesRead } = await inHandle.read(header, 0, archiveHeaderBytes, 0)
        await inHandle.close()
        inHandle = undefined
        if (bytesRead < archiveHeaderBytes) {
            throw new Error('Browser profile archive is corrupted')
        }

        const nonce = header.subarray(0, 12)
        const authTag = header.subarray(12, 28)
        const decipher = createDecipheriv('aes-256-gcm', key, nonce)
        decipher.setAAD(Buffer.from(id))
        decipher.setAuthTag(authTag)

        outHandle = await openFile(restorePath, 'w', 0o600)
        let decryptedBytes = 0
        let outOffset = 0
        const reader = createReadStream(archivePath, { start: archiveHeaderBytes })
        for await (const chunk of reader) {
            const plain = decipher.update(chunk)
            decryptedBytes += plain.length
            if (decryptedBytes > maxArchiveBytes) {
                throw new ArchiveLimitError(
                    `Browser profile archive exceeds the ${maxArchiveBytes} byte limit`
                )
            }
            if (plain.length > 0) {
                await outHandle.write(plain, 0, plain.length, outOffset)
                outOffset += plain.length
            }
        }
        const finalPlain = decipher.final()
        if (finalPlain.length > 0) {
            decryptedBytes += finalPlain.length
            if (decryptedBytes > maxArchiveBytes) {
                throw new ArchiveLimitError(
                    `Browser profile archive exceeds the ${maxArchiveBytes} byte limit`
                )
            }
            await outHandle.write(finalPlain, 0, finalPlain.length, outOffset)
        }
        await outHandle.close()
        outHandle = undefined

        await runExecFile('tar', ['-xzf', restorePath, '--no-same-owner', '-C', dataDir])
        return true
    } finally {
        if (inHandle) await inHandle.close().catch(() => {})
        if (outHandle) await outHandle.close().catch(() => {})
        await rm(restorePath, { force: true }).catch(() => {})
    }
}

/** Site-opened pages reported per command at most; the API applies the same cap. */
export const maxOpenedTabsPerCommand = 3

export async function createPageTracker(context) {
    const pages = []
    // Pages opened by the site itself (window.open, target=_blank, OAuth
    // popups). They stay usable exactly as before, but each one is also
    // reported once so the API can give it a tab record instead of leaving
    // an orphan page behind (SPEC-022 PR 3). The URL is captured at open
    // time and refreshed at drain time, because a popup often starts blank
    // and navigates after the page event fires.
    const openedTabs = []
    let current

    function pageUrl(page) {
        try {
            return typeof page.url === 'function' ? page.url() : ''
        } catch {
            return ''
        }
    }

    function attach(page, opened = false) {
        if (opened) {
            openedTabs.push({ page, url: pageUrl(page) })
        }
        if (!pages.includes(page)) {
            pages.push(page)
            page.on?.('download', download => {
                void download.cancel?.().catch(() => {})
            })
            page.once('close', () => {
                const index = pages.indexOf(page)
                if (index !== -1) pages.splice(index, 1)
                if (current === page) {
                    current = undefined
                    for (let i = pages.length - 1; i >= 0; i--) {
                        if (!pages[i].isClosed()) {
                            current = pages[i]
                            void current.bringToFront?.().catch(() => {})
                            break
                        }
                    }
                }
            })
        }
        if (!page.isClosed()) {
            current = page
            void page.bringToFront?.().catch(() => {})
        }
    }

    for (const existing of context.pages()) {
        attach(existing)
    }
    if (!current) {
        attach(await context.newPage())
    }

    context.on('page', newPage => {
        attach(newPage, true)
    })

    return {
        get current() {
            return current
        },
        async drainOpenedTabs(titleTimeoutMs = 500) {
            const pending = openedTabs.splice(0, openedTabs.length)
            const drained = []
            const seenUrls = new Set()
            for (const entry of pending) {
                if (drained.length >= maxOpenedTabsPerCommand) break
                // Only pages a site opened count as popups. Pages this
                // process created itself (the start page, newPage fallbacks)
                // have no opener and are never reported as tabs.
                if (typeof entry.page.opener === 'function') {
                    let opener = null
                    try {
                        opener = await entry.page.opener()
                    } catch {
                        opener = null
                    }
                    if (opener === null || opener === undefined) continue
                }
                const closed = typeof entry.page.isClosed === 'function' && entry.page.isClosed()
                const url = closed ? entry.url : pageUrl(entry.page) || entry.url
                if (!url || url === 'about:blank') continue
                if (seenUrls.has(url)) continue
                seenUrls.add(url)
                let title = ''
                if (!closed && typeof entry.page.title === 'function') {
                    let timer
                    try {
                        title =
                            (await Promise.race([
                                entry.page.title(),
                                new Promise(resolve => {
                                    timer = setTimeout(() => resolve(''), titleTimeoutMs)
                                }),
                            ])) ?? ''
                    } catch {
                        title = ''
                    } finally {
                        clearTimeout(timer)
                    }
                }
                drained.push({ url: url.slice(0, 2048), title: String(title).slice(0, 500) })
            }
            return drained
        },
        async getPage() {
            if (current && !current.isClosed()) return current
            for (let i = pages.length - 1; i >= 0; i--) {
                if (!pages[i].isClosed()) {
                    current = pages[i]
                    void current.bringToFront?.().catch(() => {})
                    return current
                }
            }
            const openPages = context.pages().filter(page => !page.isClosed())
            if (openPages.length > 0) {
                attach(openPages.at(-1))
                return current
            }
            const created = await context.newPage()
            attach(created)
            return created
        },
    }
}

export async function openProfile(
    id,
    key,
    slot,
    { onExit, profilesDir = '/profiles', maxArchiveBytes = defaultMaxArchiveBytes } = {}
) {
    const directory = await mkdtemp('/run/chromium/profile-')
    const archive = `${profilesDir}/${id}.aes`
    let child
    let exit
    let browser
    try {
        await mkdir(`${directory}/data`, { mode: 0o700 })
        await restoreProfileArchive({
            id,
            key,
            dataDir: `${directory}/data`,
            archivePath: archive,
            tempDir: directory,
            maxArchiveBytes,
        })
        const allowUnsandboxed = isUnsandboxedAllowed()
        const env = {
            HOME: directory,
            PATH: '/usr/bin:/bin',
        }
        child = spawn(
            '/usr/bin/xvfb-run',
            buildChromiumArgs(directory, slot, { allowUnsandboxed }),
            {
                env,
                detached: true,
                stdio: ['ignore', 'ignore', 'pipe'],
            }
        )
        let startupStderr = ''
        let capturingStderr = true
        child.stderr?.on('data', chunk => {
            if (!capturingStderr || startupStderr.length >= maxStartupStderrBytes) return
            startupStderr += chunk
                .toString('utf8')
                .slice(0, maxStartupStderrBytes - startupStderr.length)
        })
        exit = once(child, 'exit')
        // Prevent a spawn error from becoming an unhandled rejection during startup.
        exit.catch(() => {})
        let port
        for (let attempt = 0; attempt < 100; attempt++) {
            if (child.exitCode !== null || !child.pid) {
                const detail = startupStderr.trim()
                if (!allowUnsandboxed && isSandboxFailureMessage(detail)) {
                    throw new ChromiumSandboxError(
                        `Chromium's user-namespace sandbox failed to start (${detail}). Install containers/postdot-browser/apparmor-profile on Ubuntu 24.04+ or explicitly opt out with POSTDOT_BROWSER_ALLOW_UNSANDBOXED=true.`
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
        capturingStderr = false
        if (!port) {
            const detail = startupStderr.trim()
            if (!allowUnsandboxed && isSandboxFailureMessage(detail)) {
                throw new ChromiumSandboxError(
                    `Chromium's user-namespace sandbox failed to start (${detail}). Install containers/postdot-browser/apparmor-profile on Ubuntu 24.04+ or explicitly opt out with POSTDOT_BROWSER_ALLOW_UNSANDBOXED=true.`
                )
            }
            throw new Error(detail ? `Chromium did not start: ${detail}` : 'Chromium did not start')
        }
        const { chromium } = await import('playwright-core')
        browser = await chromium.connectOverCDP(`http://127.0.0.1:${port}`)
        try {
            const cdp = await browser.newBrowserCDPSession()
            await cdp.send('Browser.setDownloadBehavior', { behavior: 'deny' }).catch(() => {})
            await cdp.detach().catch(() => {})
        } catch {
            // Continue if the browser does not expose Browser.setDownloadBehavior.
        }
        const context = browser.contexts()[0] ?? (await browser.newContext(browserContextOptions))
        context.setDefaultTimeout(7500)
        const tracker = await createPageTracker(context)

        let closed = false
        let alive = true
        const markDead = () => {
            if (!alive) return
            alive = false
            if (!closed) onExit?.()
        }
        child.once('exit', markDead)
        browser.on('disconnected', markDead)

        const profile = {
            get page() {
                return tracker.current
            },
            getPage: () => tracker.getPage(),
            drainOpenedTabs: () => tracker.drainOpenedTabs(),
            slot,
            takenUntil: 0,
            lastUsed: Date.now(),
            lastSaved: Date.now(),
            dirty: false,
            isAlive() {
                return (
                    alive &&
                    !closed &&
                    child.exitCode === null &&
                    child.signalCode === null &&
                    browser.isConnected()
                )
            },
            async save() {
                if (closed || !alive) return
                await saveProfileArchive({
                    id,
                    key,
                    dataDir: `${directory}/data`,
                    archivePath: archive,
                    maxArchiveBytes,
                    allowFileChanged: true,
                })
                profile.lastSaved = Date.now()
                profile.dirty = false
            },
            async close({ save = true } = {}) {
                if (closed) return
                const shouldSave = save && alive
                closed = true
                try {
                    if (
                        browser.isConnected() &&
                        child.exitCode === null &&
                        child.signalCode === null
                    ) {
                        try {
                            const session = await browser.newBrowserCDPSession()
                            await session.send('Browser.close').catch(() => {})
                        } catch {
                            // Browser disconnected before CDP close completed.
                        }
                        await Promise.race([exit, delay(5000, undefined, { ref: false })])
                    }
                    if (child.pid && child.exitCode === null && child.signalCode === null) {
                        try {
                            globalThis.process.kill(-child.pid, 'SIGKILL')
                        } catch {
                            // Process group already exited.
                        }
                        await exit.catch(() => {})
                    }
                    if (shouldSave) {
                        await saveProfileArchive({
                            id,
                            key,
                            dataDir: `${directory}/data`,
                            archivePath: archive,
                            maxArchiveBytes,
                            allowFileChanged: false,
                        })
                        profile.lastSaved = Date.now()
                        profile.dirty = false
                    }
                } finally {
                    await rm(directory, { recursive: true, force: true }).catch(() => {})
                }
            },
        }
        return profile
    } catch (error) {
        if (child?.pid && child.exitCode === null && child.signalCode === null) {
            try {
                globalThis.process.kill(-child.pid, 'SIGKILL')
            } catch {
                // Process group already exited.
            }
            await exit.catch(() => {})
        }
        await rm(directory, { recursive: true, force: true }).catch(() => {})
        throw error
    }
}

export function createProfiles(options = {}) {
    const open = options.openProfile ?? openProfile
    const now = options.now ?? Date.now
    const idleMs = options.idleMs ?? defaultIdleMs
    const checkpointIntervalMs = options.checkpointIntervalMs ?? defaultCheckpointIntervalMs
    const maxSlots = options.maxSlots ?? defaultMaxSlots
    const maxSlotsPerUser = options.maxSlotsPerUser ?? defaultMaxSlotsPerUser
    const maxQueueDepth = options.maxQueueDepth ?? defaultMaxQueueDepth
    const maxTotalQueued = options.maxTotalQueued ?? defaultMaxTotalQueued
    const actionTimeoutMs = options.actionTimeoutMs ?? defaultActionTimeoutMs
    const timeoutSaveMs = options.timeoutSaveMs ?? defaultTimeoutSaveMs
    const profilesDir = options.profilesDir ?? '/profiles'
    const isProtected = options.isProtected ?? (() => false)

    const active = new Map()
    const operations = new Map()
    const owners = new Map()
    const queueCounts = new Map()
    const allocated = new Set()
    let totalQueued = 0

    function checkActiveOrQueuedCancellation(signal, deadlineMs) {
        if (signal?.aborted) {
            throw signal.reason instanceof Error ? signal.reason : new CommandCancelledError()
        }
        if (deadlineMs !== undefined && now() >= deadlineMs) {
            throw new CommandTimeoutError()
        }
    }

    function enqueue(id, action) {
        const pending = operations.get(id) ?? Promise.resolve()
        const next = pending.catch(() => {}).then(action)
        operations.set(id, next)
        return next.finally(() => {
            if (operations.get(id) === next) {
                operations.delete(id)
                if (!active.has(id)) owners.delete(id)
            }
        })
    }

    async function close(id, closeOptions = { save: true }) {
        const profile = active.get(id)
        if (!profile) return
        active.delete(id)
        if (!operations.has(id)) owners.delete(id)
        try {
            await profile.close(closeOptions)
        } finally {
            allocated.delete(profile.slot)
        }
    }

    function sweepOnce() {
        for (const [id, profile] of active) {
            if (operations.has(id)) continue
            const dead = !profile.isAlive()
            if (dead || (!isProtected(id) && now() - profile.lastUsed >= idleMs)) {
                void enqueue(id, () => close(id, { save: !dead })).catch(() => {
                    logError('browser.profile.save_failed', { session: sessionRef(id) })
                })
                continue
            }
            const lastSaved = profile.lastSaved ?? 0
            if (profile.dirty && now() - lastSaved >= checkpointIntervalMs) {
                void enqueue(id, async () => {
                    const current = active.get(id)
                    if (!current || !current.isAlive() || !current.dirty) return
                    await current.save?.()
                    current.lastSaved = now()
                    current.dirty = false
                }).catch(() => {
                    logError('browser.profile.checkpoint_failed', { session: sessionRef(id) })
                })
            }
        }
    }

    const sweep = setInterval(sweepOnce, 15_000).unref()

    let stopping = false
    return {
        sweepNow: sweepOnce,
        run(id, key, action, runOptions = {}) {
            if (stopping) throw new Error('Browser worker is stopping')
            const { ownerId, signal, deadlineMs, mutates = false, checkpoint = false } = runOptions

            checkActiveOrQueuedCancellation(signal, deadlineMs)

            const profileQueued = queueCounts.get(id) ?? 0
            if (profileQueued >= maxQueueDepth) {
                throw new BrowserLimitError(
                    429,
                    'Too many queued commands for this browser session',
                    'QUEUE_FULL'
                )
            }
            if (totalQueued >= maxTotalQueued) {
                throw new BrowserLimitError(
                    429,
                    'Too many queued browser commands',
                    'WORKER_QUEUE_FULL'
                )
            }

            const occupiedIds = new Set([...operations.keys(), ...active.keys()])
            if (!occupiedIds.has(id)) {
                if (occupiedIds.size >= maxSlots) {
                    throw new BrowserLimitError(
                        429,
                        'Browser worker is at capacity; try again shortly',
                        'WORKER_FULL'
                    )
                }
                if (ownerId !== undefined) {
                    let userSlots = 0
                    for (const occupiedId of occupiedIds) {
                        if (owners.get(occupiedId) === ownerId) userSlots++
                    }
                    if (userSlots >= maxSlotsPerUser) {
                        throw new BrowserLimitError(
                            429,
                            'Too many active browser sessions for this user',
                            'USER_SLOT_LIMIT'
                        )
                    }
                }
            }

            queueCounts.set(id, profileQueued + 1)
            totalQueued++
            if (ownerId !== undefined) owners.set(id, ownerId)

            let slotReleased = false
            // Set when the caller aborts before the action starts: the queued
            // task then settles without touching the browser at all.
            let cancelled = false
            let started = false
            const releaseQueueSlot = () => {
                if (slotReleased) return
                slotReleased = true
                totalQueued = Math.max(0, totalQueued - 1)
                const remaining = (queueCounts.get(id) ?? 1) - 1
                if (remaining <= 0) queueCounts.delete(id)
                else queueCounts.set(id, remaining)
            }

            const remainingMs = () =>
                deadlineMs === undefined ? undefined : Math.max(0, deadlineMs - now())

            const task = enqueue(id, async () => {
                try {
                    if (cancelled) return
                    checkActiveOrQueuedCancellation(signal, deadlineMs)

                    let profile = active.get(id)
                    if (profile && !profile.isAlive()) {
                        await close(id, { save: false }).catch(() => {})
                        profile = undefined
                    }
                    if (!profile) {
                        const slot = Array.from({ length: maxSlots }, (_, index) => index).find(
                            candidate => !allocated.has(candidate)
                        )
                        if (slot === undefined) {
                            throw new BrowserLimitError(
                                429,
                                'Browser worker is at capacity; try again shortly',
                                'WORKER_FULL'
                            )
                        }
                        allocated.add(slot)
                        try {
                            let opened
                            opened = await open(id, key, slot, {
                                profilesDir,
                                onExit() {
                                    if (active.get(id) !== opened || operations.has(id)) return
                                    void enqueue(id, () => {
                                        if (active.get(id) !== opened) return
                                        return close(id, { save: false })
                                    }).catch(() => {})
                                },
                            })
                            profile = opened
                            if (profile.lastSaved === undefined) profile.lastSaved = now()
                            if (profile.dirty === undefined) profile.dirty = false
                        } catch (error) {
                            allocated.delete(slot)
                            throw error
                        }
                        active.set(id, profile)
                    }

                    checkActiveOrQueuedCancellation(signal, deadlineMs)
                    if (cancelled) return

                    let actionTimer
                    try {
                        started = true
                        // A wedged page operation must not hold the profile
                        // queue forever: bound the action by the command
                        // deadline (or the default), then close the profile
                        // so the next command reopens a fresh Chromium.
                        const boundMs = deadlineMs !== undefined ? remainingMs() : actionTimeoutMs
                        const result = await Promise.race([
                            action(profile, { signal, remainingMs }),
                            new Promise((_resolve, reject) => {
                                actionTimer = setTimeout(
                                    () => reject(new CommandTimeoutError()),
                                    boundMs
                                )
                            }),
                        ])
                        profile.lastUsed = now()
                        if (mutates) profile.dirty = true
                        const shouldCheckpoint =
                            profile.isAlive() &&
                            (checkpoint ||
                                (profile.dirty &&
                                    now() - (profile.lastSaved ?? 0) >= checkpointIntervalMs))
                        if (shouldCheckpoint && typeof profile.save === 'function') {
                            try {
                                await profile.save()
                                profile.lastSaved = now()
                                profile.dirty = false
                            } catch (saveError) {
                                if (saveError instanceof ArchiveLimitError) throw saveError
                                logError('browser.profile.checkpoint_failed', {
                                    session: sessionRef(id),
                                })
                            }
                        }
                        return result
                    } catch (error) {
                        if (error instanceof CommandTimeoutError && profile.isAlive()) {
                            // The profile is live but the action wedged or
                            // merely ran long. A routine timeout must not
                            // discard a fresh sign-in, so try to save under
                            // a short bound first; a dead profile cannot be
                            // saved and closes without one.
                            if (typeof profile.save === 'function') {
                                let saveTimer
                                try {
                                    await Promise.race([
                                        profile.save(),
                                        new Promise(resolve => {
                                            saveTimer = setTimeout(resolve, timeoutSaveMs)
                                        }),
                                    ])
                                    profile.dirty = false
                                } catch {
                                    // Closing below still discards cleanly.
                                } finally {
                                    clearTimeout(saveTimer)
                                }
                            }
                            await close(id, { save: false }).catch(() => {})
                        } else if (!profile.isAlive()) {
                            await close(id, { save: false }).catch(() => {})
                        }
                        throw error
                    } finally {
                        clearTimeout(actionTimer)
                    }
                } finally {
                    releaseQueueSlot()
                }
            })

            if (!signal) return task

            return new Promise((resolve, reject) => {
                const onAbort = () => {
                    // A queued action is cancelled outright. A running action
                    // cannot be interrupted safely mid-click, so it finishes
                    // while the caller is released with the cancellation.
                    if (!started) {
                        cancelled = true
                        releaseQueueSlot()
                    }
                    reject(
                        signal.reason instanceof Error ? signal.reason : new CommandCancelledError()
                    )
                }
                if (signal.aborted) {
                    onAbort()
                    task.catch(() => {})
                    return
                }
                signal.addEventListener('abort', onAbort, { once: true })
                task.then(
                    value => {
                        signal.removeEventListener('abort', onAbort)
                        resolve(value)
                    },
                    error => {
                        signal.removeEventListener('abort', onAbort)
                        reject(error)
                    }
                )
            })
        },
        async delete(id) {
            if (stopping) throw new Error('Browser worker is stopping')
            await enqueue(id, async () => {
                await close(id, { save: false }).catch(() => {})
                await rm(`${profilesDir}/${id}.aes`, { force: true }).catch(() => {})
            })
        },
        async exists(id) {
            try {
                await stat(`${profilesDir}/${id}.aes`)
                return true
            } catch {
                return false
            }
        },
        async stop() {
            stopping = true
            clearInterval(sweep)
            const ids = new Set([...operations.keys(), ...active.keys()])
            const results = await Promise.allSettled(
                [...ids].map(id => enqueue(id, () => close(id, { save: true })))
            )
            return results.every(result => result.status === 'fulfilled')
        },
    }
}
