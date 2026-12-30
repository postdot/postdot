// cspell:ignore NEWUSER infobars omnibox
import { execFile, spawn } from 'node:child_process'
import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'
import { once } from 'node:events'
import { createReadStream } from 'node:fs'
import { mkdir, mkdtemp, open as openFile, readFile, rename, rm, stat } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { promisify } from 'node:util'

import { logError, sessionRef } from './log.mjs'
import { readMemoryRatio, tightMemoryRatio } from './memory.mjs'

const runExecFile = promisify(execFile)
export const defaultMaxArchiveBytes = 200 * 1024 * 1024
export const browserContextOptions = Object.freeze({ acceptDownloads: false })
const archiveHeaderBytes = 28
const defaultIdleMs = 5 * 60_000
/**
 * A profile Chromium instance is recycled (saved, closed, reopened
 * with its tabs restored) once it has been open this long, but only
 * at a quiet gap: no command, panel input, or delivered frame for
 * `defaultRecycleQuietMs`, so a restart never lands between two
 * commands of an active task. Long-lived renderers accumulate heap
 * and cache without bound on real pages; recycling caps that growth
 * window (issue #394) and also covers a panel left open all day.
 * Leased and paused profiles are protected.
 */
export const defaultMaxProfileAgeMs = 60 * 60_000
export const defaultRecycleQuietMs = 2 * 60_000
const defaultCheckpointIntervalMs = 60_000
/** How long a tab stays out of sight before its page is closed. */
export const defaultTabSleepMs = 5 * 60_000
/** The same two waits when the container is short of memory. */
const tightTabSleepMs = 15_000
const tightIdleMs = 60_000
const defaultMaxSlots = 6
/** Closed browsers whose tabs are remembered for their next opening. */
const maxPendingRestores = 32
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

export function buildChromiumArgs(directory, { allowUnsandboxed = false } = {}) {
    return [
        ...(allowUnsandboxed ? ['--no-sandbox'] : []),
        // The full browser with its own window, drawn in memory instead of
        // on an X server. This is not --headless: the user agent, client
        // hints and `window.chrome` stay Chromium's own (SPEC-022).
        '--ozone-platform=headless',
        '--ozone-override-screen-size=1366,900',
        // No X server means no mouse to detect: say there is one, or sites
        // hide what they show on hover.
        '--blink-settings=primaryHoverType=2,availableHoverTypes=2,primaryPointerType=4,availablePointerTypes=4',
        // Pages Chromium keeps ready for a person at its own window: address
        // bar suggestions (about 40 MB per browser) and a spare renderer.
        '--disable-features=WebUIOmniboxPopup,WebUIOmniboxAimPopup,WebUIOmniboxFullPopup,SpareRendererForSitePerProcess',
        '--no-first-run',
        '--no-default-browser-check',
        // The AutomationControlled blink feature
        // must stay disabled: the container fingerprint check observed
        // navigator.webdriver=true on this CDP-connected launch path
        // without it, so it is load-bearing here, not redundant.
        '--disable-blink-features=AutomationControlled',
        '--disable-infobars',
        '--disable-quic',
        '--disable-background-networking',
        // Bound the on-disk caches: cached pages count toward the
        // container memory limit, and /run/chromium is a shared 512MiB
        // tmpfs in the shipped manifests, so 32MiB per profile keeps
        // every profile inside it (issue #394 measurements).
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

const browserLocaleRegions = {
    en: 'US',
    fr: 'FR',
    es: 'ES',
    de: 'DE',
    it: 'IT',
    pt: 'BR',
    nl: 'NL',
    pl: 'PL',
    ja: 'JP',
    zh: 'CN',
    ko: 'KR',
    id: 'ID',
    ru: 'RU',
    tr: 'TR',
    vi: 'VN',
    th: 'TH',
    hi: 'IN',
    'pt-pt': 'PT',
    ar: 'SA',
    fa: 'IR',
    ur: 'PK',
}

/**
 * Normalizes a Studio locale code (`fr`) or a BCP 47 tag (`fr-FR`) to a
 * BCP 47 locale for the browser. Returns null for anything unrecognized,
 * so callers keep the browser default instead of failing.
 */
export function normalizeBrowserLocale(value) {
    if (typeof value !== 'string') return null
    const trimmed = value.trim().slice(0, 35)
    const match = /^([a-zA-Z]{2,3})(?:-([a-zA-Z]{2}))?$/.exec(trimmed)
    if (!match) return null
    const language = match[1].toLowerCase()
    const region = match[2]?.toUpperCase() ?? browserLocaleRegions[language]
    if (!region) return null
    return `${language}-${region}`
}

export function acceptLanguageForLocale(locale) {
    const normalized = normalizeBrowserLocale(locale)
    if (!normalized) return undefined
    const language = normalized.split('-')[0]
    const parts = [`${normalized},${language};q=0.9`]
    if (language !== 'en') parts.push('en;q=0.8')
    return parts.join(',')
}

export function normalizeBrowserTimeZone(value) {
    if (typeof value !== 'string' || value.length === 0 || value.length > 64) return null
    try {
        // Throws RangeError for an unknown zone.
        new Intl.DateTimeFormat('en-US', { timeZone: value })
        return value
    } catch {
        return null
    }
}

function parseChromiumVersion(product) {
    if (typeof product !== 'string') return null
    const match = /(\d+)\.(\d+)\.(\d+)\.(\d+)/.exec(product)
    if (!match) return null
    return { major: match[1], full: match[0] }
}

/**
 * Builds the desktop presentation for one profile. Chromium already
 * reports its real user agent and client hints, so those stay untouched
 * (userAgent null). Only a product that itself reports Headless gets a
 * derived Chrome UA and UA-CH brands from the actual Chromium version, so
 * the UA, the client hints and the binary agree. Locale and timezone always
 * apply when known, with Accept-Language carried on every path.
 *
 * @param {{product?: string | null, arch?: string, locale?: string | null, timeZone?: string | null}} [input]
 */
export function buildBrowserPresentation({ product, arch = process.arch, locale, timeZone } = {}) {
    const version =
        typeof product === 'string' && product.includes('Headless')
            ? parseChromiumVersion(product)
            : null
    const normalizedLocale = normalizeBrowserLocale(locale)
    const normalizedTimeZone = normalizeBrowserTimeZone(timeZone)
    const platformArch = arch === 'arm64' ? 'aarch64' : 'x86_64'
    return {
        userAgent: version
            ? `Mozilla/5.0 (X11; Linux ${platformArch}) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${version.full} Safari/537.36`
            : null,
        userAgentMetadata: version
            ? {
                  brands: [
                      { brand: 'Chromium', version: version.major },
                      { brand: 'Google Chrome', version: version.major },
                      { brand: 'Not=A?Brand', version: '24' },
                  ],
                  fullVersionList: [
                      { brand: 'Chromium', version: version.full },
                      { brand: 'Google Chrome', version: version.full },
                      { brand: 'Not=A?Brand', version: '24.0.0.0' },
                  ],
                  platform: 'Linux',
                  platformVersion: '',
                  architecture: arch === 'arm64' ? 'arm' : 'x86',
                  model: '',
                  mobile: false,
              }
            : null,
        locale: normalizedLocale,
        acceptLanguage: acceptLanguageForLocale(normalizedLocale),
        timeZone: normalizedTimeZone,
    }
}

/**
 * Applies one presentation to a CDP session. Every step is best effort: an
 * older Chromium may lack a domain, and a missing override must never fail
 * the command that opened the session.
 */
export async function applyBrowserPresentation(cdp, presentation) {
    if (!cdp || !presentation) return
    if (presentation.userAgent) {
        await cdp
            .send('Emulation.setUserAgentOverride', {
                userAgent: presentation.userAgent,
                ...(presentation.acceptLanguage
                    ? { acceptLanguage: presentation.acceptLanguage }
                    : {}),
                ...(presentation.userAgentMetadata
                    ? { userAgentMetadata: presentation.userAgentMetadata }
                    : {}),
            })
            .catch(() => {})
    } else if (presentation.acceptLanguage) {
        // No derived UA (version unreadable): keep the browser UA and carry
        // the language in the header alone.
        await cdp.send('Network.enable').catch(() => {})
        await cdp
            .send('Network.setExtraHTTPHeaders', {
                headers: { 'Accept-Language': presentation.acceptLanguage },
            })
            .catch(() => {})
    }
    if (presentation.locale) {
        await cdp
            .send('Emulation.setLocaleOverride', { locale: presentation.locale })
            .catch(() => {})
    }
    if (presentation.timeZone) {
        await cdp
            .send('Emulation.setTimezoneOverride', { timezoneId: presentation.timeZone })
            .catch(() => {})
    }
}

export function browserPresentationFromEnv(env = process.env) {
    return {
        locale: normalizeBrowserLocale(env.POSTDOT_BROWSER_LOCALE),
        timeZone: normalizeBrowserTimeZone(env.POSTDOT_BROWSER_TIME_ZONE),
    }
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

/** Live pages per profile at most, opener included (SPEC-022 tabs bound). */
export const maxLivePages = 8

/**
 * Pending site-opened records kept per profile at most. Commands drain
 * the list, but a panel-only session never sends commands, so without a
 * bound every popup ever opened stays retained (issue #394). Dropping
 * the oldest loses only stale tab records the API would not report
 * after the first drained batch anyway.
 */
export const maxTrackedOpenedTabs = 64

/** Tabs remembered while asleep, per profile. Matches the API's tabs per set, doubled. */
const maxSleepingTabs = 24
/** Largest page session storage kept for a sleeping tab, in characters. */
const maxSleepingStorage = 256 * 1024

/**
 * Runs inside a page. Says whether closing it would lose something a person
 * or a sign-in needs, and what to give back when the tab is opened again.
 */
function describePageForSleep(maxStorage) {
    const sendable = form =>
        Boolean(form?.querySelector('button:not([type="button"]), input[type="submit"]'))
    const fields = [...document.querySelectorAll('input, textarea')]
    const typed = fields.some(
        field =>
            !['hidden', 'submit', 'button', 'reset', 'image'].includes(field.type) &&
            (['checkbox', 'radio'].includes(field.type)
                ? // Display settings are also boxes set by the page itself:
                  // only a form that can be sent holds a person's choice.
                  field.checked !== field.defaultChecked && sendable(field.form)
                : field.value !== '')
    )
    const written = [...document.querySelectorAll('[contenteditable]')].some(
        element => element.isContentEditable && element.textContent.trim() !== ''
    )
    const signingIn =
        document.querySelector('input[type="password"], input[autocomplete="one-time-code"]') !==
        null
    const playing = [...document.querySelectorAll('video, audio')].some(
        media => !media.paused && !media.muted
    )
    let storage = null
    try {
        if (sessionStorage.length > 0) storage = JSON.stringify({ ...sessionStorage })
    } catch {}
    return {
        linked: window.opener !== null,
        busy:
            typed ||
            written ||
            signingIn ||
            playing ||
            (storage !== null && storage.length > maxStorage),
        storage,
        scroll: [window.scrollX, window.scrollY],
    }
}

async function withTimeout(promise, timeoutMs) {
    let timer
    try {
        return await Promise.race([
            promise,
            new Promise((_resolve, reject) => {
                timer = setTimeout(() => reject(new Error('Page did not answer')), timeoutMs)
            }),
        ])
    } finally {
        clearTimeout(timer)
    }
}

/**
 * @param {any} context Playwright browser context (or a test fake with the same shape).
 * @param {{maxLivePages?: number, onCurrentChange?: (page: any, previous: any, reason: string) => void, onPopupBlocked?: (page: any) => void, presentation?: () => any, shouldAutoActivate?: (page: any) => boolean}} [options]
 */
export async function createPageTracker(context, options = {}) {
    const pages = []
    // Pages opened by the site itself (window.open, target=_blank, OAuth
    // popups). They stay usable exactly as before, but each one is also
    // reported once so the API can give it a tab record instead of leaving
    // an orphan page behind (SPEC-022 PR 3). The URL is captured at open
    // time and refreshed at drain time, because a popup often starts blank
    // and navigates after the page event fires.
    const openedTabs = []
    // Every tracked page with its site opener when known. Entries survive
    // close so a closed popup still reports as site-opened while the
    // caller holds the page, but a WeakMap lets closed pages be
    // collected once nobody references them: a strong Map retained
    // every page ever opened for the life of the profile (issue #394,
    // measured ~15KB of Node heap per closed popup, unbounded).
    const entries = new WeakMap()
    const currentListeners = new Set()
    const blockedListeners = new Set()
    // Tabs whose page was closed to give its memory back. They are still
    // tabs: showing one opens its address again (SPEC-022, sleeping tabs).
    const sleeping = []
    const outOfSightSince = new WeakMap()
    const maxLive = options.maxLivePages ?? maxLivePages
    let current
    // Popup auto-activation consent, installed by the stream hub while a
    // person watches: a popup may take over the current page only when it
    // follows recent input from whoever holds control (review). Without a
    // policy (no viewer), popups activate as before.
    let autoActivatePolicy =
        typeof options.shouldAutoActivate === 'function' ? options.shouldAutoActivate : null
    const openedListeners = new Set()
    // Page-event clock for the drain settle below: a click can return
    // before the browser has reported the popup target it just opened.
    let lastOpenedAt = 0
    let openedEventCount = 0

    function notifyCurrent(page, previous, reason) {
        for (const listener of currentListeners) {
            try {
                listener(page, previous, reason)
            } catch {}
        }
        try {
            options.onCurrentChange?.(page, previous, reason)
        } catch {}
    }

    function notifyOpened(page) {
        for (const listener of openedListeners) {
            try {
                listener(page)
            } catch {}
        }
    }

    function notifyBlocked(page) {
        for (const listener of blockedListeners) {
            try {
                listener(page)
            } catch {}
        }
        try {
            options.onPopupBlocked?.(page)
        } catch {}
    }

    function applyPresentationToPage(page) {
        const presentation = options.presentation?.()
        if (!presentation || typeof context.newCDPSession !== 'function') return
        void (async () => {
            let cdp
            try {
                cdp = await context.newCDPSession(page)
                await applyBrowserPresentation(cdp, presentation)
            } catch {
            } finally {
                const detached = cdp?.detach?.()
                detached?.catch?.(() => {})
            }
        })()
    }

    function pageUrl(page) {
        try {
            return typeof page.url === 'function' ? page.url() : ''
        } catch {
            return ''
        }
    }

    function attach(page, opened = false) {
        const alreadyTracked = pages.includes(page)
        if (!alreadyTracked && opened) {
            const liveCount = pages.filter(candidate => !candidate.isClosed()).length
            if (liveCount >= maxLive) {
                // Beyond the live bound the popup cannot be shown. Close it
                // and say so through the blocked listeners instead of
                // leaving an invisible orphan (SPEC-022).
                notifyBlocked(page)
                void page.close?.().catch(() => {})
                return false
            }
        }
        if (opened) {
            openedTabs.push({ page, url: pageUrl(page) })
            if (openedTabs.length > maxTrackedOpenedTabs) {
                openedTabs.splice(0, openedTabs.length - maxTrackedOpenedTabs)
            }
            lastOpenedAt = Date.now()
            openedEventCount++
        }
        if (!alreadyTracked) {
            pages.push(page)
            const entry = { siteOpened: opened === true, openerPage: undefined, openerError: false }
            // A background popup never becomes the current page, so the
            // stream hub needs its own opened notification to announce it
            // as a background tab (review).
            if (opened) notifyOpened(page)
            entries.set(page, entry)
            if (typeof page.opener === 'function') {
                Promise.resolve()
                    .then(() => page.opener())
                    .then(opener => {
                        entry.openerPage = opener ?? null
                    })
                    .catch(() => {
                        entry.openerPage = null
                        entry.openerError = true
                    })
            }
            applyPresentationToPage(page)
            page.on?.('download', download => {
                void download.cancel?.().catch(() => {})
            })
            page.once('close', () => {
                const index = pages.indexOf(page)
                if (index !== -1) pages.splice(index, 1)
                // Replace pending popup records for this page with a
                // plain {url, title} snapshot: the drain only reports
                // addresses, and holding the page object would retain
                // every closed popup until the next command drains.
                for (const record of openedTabs) {
                    if (record.page === page) {
                        record.url = pageUrl(page) || record.url
                        record.title = ''
                        // The opener link resolves on a microtask that
                        // may land after this close: keep the promise
                        // (it releases the page as soon as it settles)
                        // and let the drain decide site-opened there.
                        record.openerAbsent = typeof page.opener !== 'function'
                        record.openerPromise = Promise.resolve()
                            .then(() => (typeof page.opener === 'function' ? page.opener() : null))
                            .then(opener => opener ?? null)
                            .catch(() => null)
                        record.page = null
                    }
                }
                if (current === page) {
                    const previous = current
                    current = undefined
                    // A popup that closes itself (the OAuth pattern) returns
                    // to its opener tab, not to whatever page happens to be
                    // last. The opener link is resolved by now in practice;
                    // the last live page remains the fallback.
                    const opener = entry.openerPage
                    if (opener && !opener.isClosed()) {
                        current = opener
                    } else {
                        for (let i = pages.length - 1; i >= 0; i--) {
                            if (!pages[i].isClosed()) {
                                current = pages[i]
                                break
                            }
                        }
                    }
                    if (current) {
                        void current.bringToFront?.().catch(() => {})
                        notifyCurrent(current, previous, 'closed')
                    }
                }
            })
        } else {
            const entry = entries.get(page)
            if (entry && opened) entry.siteOpened = true
        }
        if (!page.isClosed()) {
            let shouldActivate = true
            if (opened && autoActivatePolicy) {
                try {
                    shouldActivate = autoActivatePolicy(page) === true
                } catch {
                    shouldActivate = true
                }
            }
            if (shouldActivate) {
                const previous = current
                current = page
                void page.bringToFront?.().catch(() => {})
                if (previous !== page) {
                    notifyCurrent(page, previous, opened ? 'opened' : 'attached')
                }
            }
            // Otherwise the popup is a background tab: tracked, drained
            // and announced, but the current page (and anyone typing in
            // it) is never swapped underneath (review).
        }
        return true
    }

    function isSiteOpened(page) {
        const entry = entries.get(page)
        if (!entry?.siteOpened) return false
        // Pages without an opener() method are treated as site-opened, the
        // same rule drainOpenedTabs uses. With opener(), wait for the
        // resolved link: our own pages resolve to null.
        if (typeof page?.opener !== 'function') return true
        return entry.openerPage != null
    }

    async function openerOf(page) {
        const entry = entries.get(page)
        if (entry?.openerPage !== undefined) return entry.openerPage
        if (typeof page?.opener === 'function') {
            try {
                return (await page.opener()) ?? null
            } catch {
                return null
            }
        }
        return null
    }

    function setCurrent(page, reason = 'activated') {
        if (!page || page.isClosed?.()) return false
        if (!pages.includes(page)) {
            if (!attach(page)) return false
            return current === page
        }
        const previous = current
        current = page
        void page.bringToFront?.().catch(() => {})
        if (previous !== page) notifyCurrent(page, previous, reason)
        return true
    }

    function sameAddress(left, right) {
        try {
            const [a, b] = [new URL(left), new URL(right)]
            return a.origin === b.origin && a.pathname === b.pathname
        } catch {
            return false
        }
    }

    function findPageByUrl(url) {
        const alive = pages.filter(candidate => !candidate.isClosed())
        return (
            alive.find(candidate => pageUrl(candidate) === url) ??
            alive.find(candidate => sameAddress(pageUrl(candidate), url)) ??
            null
        )
    }

    function rememberSleeping(tab) {
        sleeping.push(tab)
        if (sleeping.length > maxSleepingTabs) sleeping.shift()
    }

    /**
     * Closes the pages nobody has looked at for `idleMs` and remembers their
     * tabs. A page stays open while it is current, holds typed text, asks for
     * a password or a code, plays sound, or is linked to another page through
     * `window.opener` (a sign-in popup and the page waiting for it). A page
     * that cannot answer stays open too. Returns how many were closed.
     */
    async function sleepIdlePages({ idleMs, now = Date.now(), answerTimeoutMs = 2000 }) {
        const live = pages.filter(page => !page.isClosed())
        const due = []
        for (const page of live) {
            if (page === current) {
                outOfSightSince.delete(page)
                continue
            }
            if (!outOfSightSince.has(page)) outOfSightSince.set(page, now)
            if (now - outOfSightSince.get(page) >= idleMs) due.push(page)
        }
        if (due.length === 0) return 0
        const states = new Map()
        await Promise.all(
            live.map(async page => {
                try {
                    const [main, ...frames] = await withTimeout(
                        Promise.all(
                            page
                                .frames()
                                .map(frame =>
                                    frame.evaluate(describePageForSleep, maxSleepingStorage)
                                )
                        ),
                        answerTimeoutMs
                    )
                    states.set(page, { ...main, busy: main.busy || frames.some(f => f.busy) })
                } catch {}
            })
        )
        const linked = new Set()
        for (const page of live) {
            if (states.get(page)?.linked === false) continue
            linked.add(page)
            linked.add(await openerOf(page))
        }
        let closedCount = 0
        for (const page of due) {
            const state = states.get(page)
            const url = pageUrl(page)
            if (!state || state.busy || linked.has(page) || !/^https?:/.test(url)) continue
            const title = await withTimeout(page.title(), answerTimeoutMs).catch(() => '')
            if (page === current || page.isClosed() || pageUrl(page) !== url) continue
            rememberSleeping({
                url,
                title: String(title).slice(0, 500),
                storage: state.storage,
                scroll: state.scroll,
            })
            await page.close().catch(() => {})
            closedCount++
        }
        return closedCount
    }

    async function wake(tab, timeoutMs) {
        const page = await context.newPage()
        if (!setCurrent(page)) return null
        let cdp
        let script
        if (tab.storage) {
            // Session storage goes back before the site's own code runs, on
            // its own origin only, then the script is taken out again.
            try {
                cdp = await context.newCDPSession(page)
                await cdp.send('Page.enable')
                const origin = JSON.stringify(new URL(tab.url).origin)
                script = await cdp.send('Page.addScriptToEvaluateOnNewDocument', {
                    source: `if (window === top && location.origin === ${origin}) for (const [key, value] of Object.entries(JSON.parse(${JSON.stringify(tab.storage)}))) sessionStorage.setItem(key, value)`,
                })
            } catch {}
        }
        try {
            await page.goto(tab.url, { waitUntil: 'domcontentloaded', timeout: timeoutMs })
            if (tab.scroll) {
                await page.evaluate(([x, y]) => window.scrollTo(x, y), tab.scroll)
            }
        } catch {
            // The tab shows whatever loaded, like any other slow page.
        } finally {
            if (script) {
                await cdp
                    .send('Page.removeScriptToEvaluateOnNewDocument', {
                        identifier: script.identifier,
                    })
                    .catch(() => {})
            }
            await cdp?.detach().catch(() => {})
        }
        return page.isClosed() ? null : page
    }

    /**
     * Shows the tab recorded at `url`: its live page when there is one, or
     * its sleeping tab opened again. An exact address wins over one that
     * differs only by its query. Null when no tab matches.
     */
    async function showByUrl(url, timeoutMs = 15_000) {
        const live = findPageByUrl(url)
        const exact = live && pageUrl(live) === url
        const asleep = exact
            ? undefined
            : (sleeping.find(tab => tab.url === url) ??
              (live ? undefined : sleeping.find(tab => sameAddress(tab.url, url))))
        if (!asleep) return live && setCurrent(live) ? live : null
        sleeping.splice(sleeping.indexOf(asleep), 1)
        return wake(asleep, timeoutMs)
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
            // Settle first: popup targets can land just after the click
            // that opened them returns. Wait for a short quiet window
            // after the latest page event (bounded), so a late target
            // still joins this drain instead of the next command. With
            // no recent event there is nothing to wait for.
            const settleStart = Date.now()
            while (
                lastOpenedAt > 0 &&
                Date.now() - lastOpenedAt < 250 &&
                Date.now() - settleStart < 1500
            ) {
                await new Promise(resolve => setTimeout(resolve, 25))
            }
            const pending = openedTabs.splice(0, openedTabs.length)
            const drained = []
            const seenUrls = new Set()
            for (const entry of pending) {
                if (drained.length >= maxOpenedTabsPerCommand) break
                // Closed-popup snapshot: address only, no page object.
                if (entry.page === null) {
                    if (!entry.openerAbsent) {
                        const opener = await entry.openerPromise?.catch(() => null)
                        if (opener === null || opener === undefined) continue
                    }
                    const url = entry.url
                    if (!url || url === 'about:blank') continue
                    if (seenUrls.has(url)) continue
                    seenUrls.add(url)
                    drained.push({
                        url: url.slice(0, 2048),
                        title: String(entry.title ?? '').slice(0, 500),
                    })
                    continue
                }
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
                let url = closed ? entry.url : pageUrl(entry.page) || entry.url
                // A popup starts blank and navigates right after opening.
                // Give that first navigation a brief chance to land so the
                // tab record carries the real address, not a blank skip.
                if (!closed && (!url || url === 'about:blank')) {
                    for (let attempt = 0; attempt < 10; attempt++) {
                        await new Promise(resolve => setTimeout(resolve, 50))
                        if (entry.page.isClosed?.()) break
                        url = pageUrl(entry.page) || url
                        if (url && url !== 'about:blank') break
                    }
                }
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
        /** Live tracked pages, oldest first. */
        listPages() {
            return pages.filter(page => !page.isClosed())
        },
        /**
         * Tab snapshot for a profile restart: live page addresses in
         * order plus which one is current, then the sleeping tabs. It
         * retains no page objects.
         */
        async snapshotPages() {
            const live = pages.filter(page => !page.isClosed())
            const tabs = []
            for (const page of live) {
                let title = ''
                try {
                    title = (await page.title?.()) ?? ''
                } catch {}
                tabs.push({ url: pageUrl(page), title: String(title).slice(0, 500) })
            }
            return {
                tabs: [...tabs, ...sleeping],
                activeIndex: current ? live.indexOf(current) : -1,
            }
        },
        /**
         * Opens the snapshot's current tab again and leaves the others
         * asleep until somebody shows them, so a restart costs one page
         * however many tabs there were.
         */
        async restorePages(snapshot) {
            const tabs = (Array.isArray(snapshot?.tabs) ? snapshot.tabs : []).map(tab =>
                /^https?:/.test(tab?.url) ? tab : null
            )
            const active = tabs[snapshot?.activeIndex] ?? tabs.find(Boolean)
            if (!active) return 0
            const blanks = pages.filter(page => !page.isClosed() && pageUrl(page) === 'about:blank')
            for (const tab of tabs) {
                if (tab && tab !== active) rememberSleeping(tab)
            }
            const woken = await wake(active, 15_000)
            if (woken) {
                for (const blank of blanks) {
                    if (blank !== woken && !blank.isClosed()) await blank.close?.().catch(() => {})
                }
            }
            return tabs.filter(Boolean).length
        },
        /** Site-opened page events seen so far (late-popup waits key on this). */
        get openedEventCount() {
            return openedEventCount
        },
        /**
         * Waits until a site-opened page event lands after `count`, or the
         * timeout passes. A click can return before the browser reports
         * the popup target it opened; the drain that follows must not
         * snapshot before that event arrives.
         */
        async waitForOpenedEventAfter(count, timeoutMs = 100) {
            const start = Date.now()
            while (openedEventCount <= count && Date.now() - start < timeoutMs) {
                await new Promise(resolve => setTimeout(resolve, 25))
            }
            return openedEventCount > count
        },
        isSiteOpened,
        openerOf,
        setCurrent,
        findPageByUrl,
        sleepIdlePages,
        showByUrl,
        get sleepingCount() {
            return sleeping.length
        },
        /** Tracks a page discovered outside the page event (CDP targets). */
        trackDiscovered(page) {
            return attach(page, true)
        },
        onCurrentChange(listener) {
            currentListeners.add(listener)
            return () => currentListeners.delete(listener)
        },
        setAutoActivatePolicy(policy) {
            autoActivatePolicy = typeof policy === 'function' ? policy : null
        },
        onPopupBlocked(listener) {
            blockedListeners.add(listener)
            return () => blockedListeners.delete(listener)
        },
        onPopupOpened(listener) {
            openedListeners.add(listener)
            return () => openedListeners.delete(listener)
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
        child = spawn('/usr/bin/chromium', buildChromiumArgs(directory, { allowUnsandboxed }), {
            env,
            detached: true,
            stdio: ['ignore', 'ignore', 'pipe'],
        })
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
        let browserCdp
        let browserProduct = null
        try {
            browserCdp = await browser.newBrowserCDPSession()
            await browserCdp
                .send('Browser.setDownloadBehavior', { behavior: 'deny' })
                .catch(() => {})
            browserProduct =
                (await browserCdp.send('Browser.getVersion').catch(() => null))?.product ?? null
        } catch {
            // Continue if the browser does not expose the Browser domain.
        }
        // One presentation object per profile (review): the tracker, the
        // stream hub and command merges all read and update this holder,
        // so no writer can strand another on a stale copy.
        const presentationHolder = {
            current: {
                ...buildBrowserPresentation({
                    product: browserProduct,
                    ...browserPresentationFromEnv(),
                }),
            },
        }
        const context = browser.contexts()[0] ?? (await browser.newContext(browserContextOptions))
        context.setDefaultTimeout(7500)
        const tracker = await createPageTracker(context, {
            presentation: () => presentationHolder.current,
        })
        // CDP target discovery as the second net under Playwright's page
        // event (SPEC-022): with flatten auto-attach every new page target
        // is announced here, and any page Playwright has not tracked yet is
        // attached as a site-opened page so it becomes a tab, never an
        // orphan. Non-page targets (workers, devtools) never become tabs.
        if (browserCdp && typeof browserCdp.on === 'function') {
            const reconcileDiscovered = targetInfo => {
                if (targetInfo?.type !== 'page') return
                const url = typeof targetInfo.url === 'string' ? targetInfo.url : ''
                setTimeout(() => {
                    try {
                        const tracked = new Set(tracker.listPages())
                        const discovered =
                            context
                                .pages()
                                .find(
                                    page =>
                                        !tracked.has(page) &&
                                        !page.isClosed() &&
                                        typeof page.url === 'function' &&
                                        page.url() === url
                                ) ??
                            context.pages().find(page => !tracked.has(page) && !page.isClosed())
                        if (discovered && !tracked.has(discovered)) {
                            tracker.trackDiscovered(discovered)
                        }
                    } catch {}
                }, 25).unref?.()
            }
            browserCdp.on('Target.targetCreated', event => reconcileDiscovered(event?.targetInfo))
            browserCdp.on('Target.attachedToTarget', event =>
                reconcileDiscovered(event?.targetInfo)
            )
            await browserCdp.send('Target.setDiscoverTargets', { discover: true }).catch(() => {})
            await browserCdp
                .send('Target.setAutoAttach', {
                    autoAttach: true,
                    waitForDebuggerOnStart: false,
                    flatten: true,
                })
                .catch(() => {})
        }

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
            pageTracker: tracker,
            get presentation() {
                return presentationHolder.current
            },
            set presentation(next) {
                presentationHolder.current = next
            },
            getPage: () => tracker.getPage(),
            drainOpenedTabs: () => tracker.drainOpenedTabs(),
            slot,
            takenUntil: 0,
            openedAt: Date.now(),
            lastActivityAt: Date.now(),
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
                            const detached = session.detach?.()
                            detached?.catch?.(() => {})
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
                    try {
                        const detached = browserCdp?.detach?.()
                        detached?.catch?.(() => {})
                    } catch {}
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
    const sharedHost = options.sharedHost ?? null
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
    const maxAgeMs = options.maxAgeMs ?? defaultMaxProfileAgeMs
    const recycleQuietMs = options.recycleQuietMs ?? defaultRecycleQuietMs
    const tabSleepMs = options.tabSleepMs ?? defaultTabSleepMs
    const memoryRatio = options.memoryRatio ?? readMemoryRatio
    const isProtected = options.isProtected ?? (() => false)
    const protectionChecks = []
    const closeListeners = []
    const restartListeners = []

    function protectedNow(id) {
        try {
            if (isProtected(id)) return true
        } catch {}
        for (const check of protectionChecks) {
            try {
                if (check(id) === true) return true
            } catch {}
        }
        return false
    }

    const active = new Map()
    const operations = new Map()
    const owners = new Map()
    const queueCounts = new Map()
    const allocated = new Set()
    // Keys are kept only while a profile is active, so the sweep can
    // reopen it for a restart without a command supplying the key.
    const keys = new Map()
    const pendingRestores = new Map()
    const restartedPending = new Set()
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

    function emitClose(id) {
        for (const listener of closeListeners) {
            try {
                listener(id)
            } catch {}
        }
    }

    async function close(id, closeOptions = { save: true }) {
        const profile = active.get(id)
        if (!profile) return
        const restarting = closeOptions?.restart === true
        active.delete(id)
        if (!operations.has(id)) owners.delete(id)
        try {
            await profile.close({ save: closeOptions?.save ?? true })
        } finally {
            allocated.delete(profile.slot)
            keys.delete(id)
            if (!restarting) {
                pendingRestores.delete(id)
                restartedPending.delete(id)
            }
            emitClose(id)
        }
    }

    async function applyPendingRestore(id, profile) {
        const snapshot = pendingRestores.get(id)
        if (!snapshot) return
        pendingRestores.delete(id)
        try {
            await profile.pageTracker?.restorePages?.(snapshot)
        } catch {}
    }

    async function openFresh(id, key) {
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
        let opened
        try {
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
        } catch (error) {
            allocated.delete(slot)
            throw error
        }
        if (opened.lastSaved === undefined) opened.lastSaved = now()
        if (opened.openedAt === undefined) opened.openedAt = now()
        if (opened.lastUsed === undefined) opened.lastUsed = now()
        if (opened.lastActivityAt === undefined) opened.lastActivityAt = now()
        if (opened.dirty === undefined) opened.dirty = false
        active.set(id, opened)
        keys.set(id, key)
        await applyPendingRestore(id, opened)
        return opened
    }

    async function emitRestart(id, phase, profile) {
        for (const listener of restartListeners) {
            try {
                await listener(id, phase, profile)
            } catch {}
        }
    }

    // Saves and closes one profile and remembers its tabs: the next open
    // gives them back and the next command reports `restarted`.
    async function putAway(id, profile) {
        let snapshot = { tabs: [], activeIndex: -1 }
        try {
            snapshot = (await profile.pageTracker?.snapshotPages?.()) ?? snapshot
        } catch {}
        pendingRestores.delete(id)
        pendingRestores.set(id, snapshot)
        for (const oldest of pendingRestores.keys()) {
            if (pendingRestores.size <= maxPendingRestores) break
            pendingRestores.delete(oldest)
            restartedPending.delete(oldest)
        }
        await emitRestart(id, 'closing', profile)
        await close(id, { save: true, restart: true })
        restartedPending.add(id)
    }

    // Saves, closes, and reopens one profile with its tabs restored. If the
    // reopen cannot happen now, the next open applies the snapshot.
    async function restartProfile(id) {
        const current = active.get(id)
        if (!current || !current.isAlive()) return false
        const key = keys.get(id)
        if (!key) return false
        await putAway(id, current)
        let reopened
        try {
            reopened = await openFresh(id, key)
        } catch {
            return false
        }
        await emitRestart(id, 'restarted', reopened)
        return true
    }

    async function memoryIsTight() {
        return ((await memoryRatio()) ?? 0) >= tightMemoryRatio
    }

    function sleepTabs(id, idleMs) {
        return enqueue(id, async () => {
            const profile = active.get(id)
            if (!profile?.isAlive() || protectedNow(id)) return
            await profile.pageTracker?.sleepIdlePages?.({ idleMs, now: now() })
        }).catch(() => {})
    }

    // Room for one more browser when memory is short: tabs out of sight go to
    // sleep, and browsers nobody has used for a minute are saved and closed.
    // Only profiles with nothing queued are touched, so two openings never
    // wait for each other.
    async function makeRoom() {
        if (active.size === 0 || !(await memoryIsTight())) return
        const resting = [...active].filter(([id]) => !operations.has(id) && !protectedNow(id))
        await Promise.all(
            resting.map(([id, profile]) =>
                now() - (profile.lastUsed ?? 0) >= tightIdleMs
                    ? enqueue(id, () => {
                          const current = active.get(id)
                          return current && putAway(id, current)
                      }).catch(() => {
                          logError('browser.profile.save_failed', { session: sessionRef(id) })
                      })
                    : sleepTabs(id, 0)
            )
        )
        if (await memoryIsTight()) {
            throw new BrowserLimitError(
                429,
                'Browser worker is short of memory; try again shortly',
                'WORKER_FULL'
            )
        }
    }

    function recycleEligible(id, profile) {
        if (protectedNow(id)) return false
        const openedAt = profile.openedAt ?? 0
        if (!(openedAt > 0 && now() - openedAt >= maxAgeMs)) return false
        const activityAt = profile.lastActivityAt ?? openedAt
        return now() - activityAt >= recycleQuietMs
    }

    async function sweepOnce() {
        const tight = await memoryIsTight()
        const idleLimitMs = tight ? Math.min(idleMs, tightIdleMs) : idleMs
        const sleepAfterMs = tight ? Math.min(tabSleepMs, tightTabSleepMs) : tabSleepMs
        for (const [id, profile] of active) {
            if (operations.has(id)) continue
            const dead = !profile.isAlive()
            if (!dead && recycleEligible(id, profile)) {
                void enqueue(id, async () => {
                    // Re-check inside the queued task: a lease taken or
                    // fresh activity after the sweep scanned must stop
                    // the restart from landing mid-work.
                    const current = active.get(id)
                    if (!current || !recycleEligible(id, current)) return
                    await restartProfile(id)
                }).catch(() => {
                    logError('browser.profile.save_failed', { session: sessionRef(id) })
                })
                continue
            }
            if (dead || (!protectedNow(id) && now() - (profile.lastUsed ?? 0) >= idleLimitMs)) {
                void enqueue(id, async () => {
                    const current = active.get(id)
                    if (!current) return
                    if (!current.isAlive()) {
                        await close(id, { save: false })
                        return
                    }
                    if (protectedNow(id) || now() - (current.lastUsed ?? 0) < idleLimitMs) return
                    if (now() - (current.lastUsed ?? 0) < idleMs) await putAway(id, current)
                    else await close(id, { save: true })
                }).catch(() => {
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
            if (!protectedNow(id) && profile.pageTracker?.listPages?.().length > 1) {
                void sleepTabs(id, sleepAfterMs)
            }
        }
    }

    const sweep = setInterval(sweepOnce, 15_000).unref()

    let stopping = false
    return {
        sweepNow: sweepOnce,
        addProtectionCheck(check) {
            if (typeof check === 'function') protectionChecks.push(check)
        },
        addCloseListener(listener) {
            if (typeof listener === 'function') closeListeners.push(listener)
        },
        addRestartListener(listener) {
            if (typeof listener === 'function') restartListeners.push(listener)
        },
        consumeRestarted(id) {
            const restarted = restartedPending.has(id)
            restartedPending.delete(id)
            return restarted
        },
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
                    keys.set(id, key)

                    let profile = active.get(id)
                    if (profile && !profile.isAlive()) {
                        await close(id, { save: false }).catch(() => {})
                        profile = undefined
                    }
                    if (!profile) {
                        await makeRoom()
                        profile = await openFresh(id, key)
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
                        profile.lastActivityAt = now()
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
        async recoverFromCrash(crashed) {
            if (stopping || !Array.isArray(crashed) || crashed.length === 0) return
            const toReopen = []
            for (const item of crashed) {
                const id = item?.id
                if (!id) continue
                const profile = active.get(id)
                const key = keys.get(id)
                if (!profile || !key) continue
                const snapshot = item.snapshot ?? { tabs: [], activeIndex: 0 }
                pendingRestores.delete(id)
                pendingRestores.set(id, snapshot)
                restartedPending.add(id)
                await emitRestart(id, 'closing', profile)
                active.delete(id)
                allocated.delete(profile.slot)
                toReopen.push({ id, key })
            }
            await Promise.allSettled(
                toReopen.map(({ id, key }) =>
                    enqueue(id, async () => {
                        if (stopping || active.has(id)) return
                        try {
                            const reopened = await openFresh(id, key)
                            await emitRestart(id, 'restarted', reopened)
                        } catch (error) {
                            logError('browser.shared.reopen_failed', {
                                session: sessionRef(id),
                                reason: error instanceof Error ? error.message : String(error),
                            })
                        }
                    })
                )
            )
        },
        async delete(id) {
            if (stopping) throw new Error('Browser worker is stopping')
            await enqueue(id, async () => {
                await close(id, { save: false }).catch(() => {})
                // Signing out forgets the tabs of a browser put away, too.
                pendingRestores.delete(id)
                restartedPending.delete(id)
                await rm(`${profilesDir}/${id}.aes`, { force: true }).catch(() => {})
                await rm(`${profilesDir}/${id}.state.aes`, { force: true }).catch(() => {})
            })
        },
        async exists(id) {
            for (const candidate of [`${profilesDir}/${id}.state.aes`, `${profilesDir}/${id}.aes`]) {
                try {
                    await stat(candidate)
                    return true
                } catch {}
            }
            return false
        },
        async stop() {
            stopping = true
            clearInterval(sweep)
            const ids = new Set([...operations.keys(), ...active.keys()])
            const results = await Promise.allSettled(
                [...ids].map(id => enqueue(id, () => close(id, { save: true })))
            )
            if (sharedHost && typeof sharedHost.stop === 'function') {
                await sharedHost.stop().catch(() => {})
            }
            return results.every(result => result.status === 'fulfilled')
        },
    }
}
