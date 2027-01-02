// cspell:ignore domcontentloaded
import { timingSafeEqual } from 'node:crypto'
import { mkdtemp, open as openFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { WebSocketServer } from 'ws'

import { ControlConflictError, createProfileControl, describePageOrigin } from './control.mjs'
import { logError, logInfo, errorReasonForLog, sessionRef } from './log.mjs'
import {
    acceptLanguageForLocale,
    applyBrowserPresentation,
    ArchiveLimitError,
    BrowserLimitError,
    CommandCancelledError,
    CommandTimeoutError,
    createProfiles,
    normalizeBrowserLocale,
    normalizeBrowserTimeZone,
} from './profiles.mjs'
import { startProxy } from './proxy.mjs'
import { createStreamHub, navigateHistoryDirection, StreamInputError } from './screencast.mjs'
import { createSharedBrowserHost, resolveBrowserMode } from './shared-browser.mjs'

const maxCommandTimeoutMs = 60_000
const maxUploadBytes = 10 * 1024 * 1024
const maxUploadMetaBytes = 8192
const mutatingActions = new Set([
    'open',
    'navigate',
    'back',
    'forward',
    'reload',
    'click',
    'submit',
    'type',
    'press',
    'upload',
    'take',
    'release',
])
const identifierPattern = /^[A-Za-z0-9_:-]{1,128}$/
const leaseTokenPattern = /^[a-f0-9]{16,128}$/

export function resolveBindHost(options = {}) {
    const controlInterface =
        options.controlInterface ?? process.env.POSTDOT_BROWSER_CONTROL_INTERFACE ?? ''
    if (controlInterface) {
        const interfaces = options.interfaces ?? networkInterfaces()
        const entries = interfaces[controlInterface]
        if (!entries || entries.length === 0) {
            throw new Error(`Control interface ${controlInterface} is unavailable`)
        }
        const ipv4 = entries.find(entry => entry.family === 'IPv4' && !entry.internal)
        const address = ipv4 ?? entries.find(entry => !entry.internal)
        if (!address?.address) {
            throw new Error(`Control interface ${controlInterface} has no usable address`)
        }
        return address.address
    }
    const bindHost = options.bindHost ?? process.env.POSTDOT_BROWSER_BIND_HOST ?? '127.0.0.1'
    if (bindHost === '0.0.0.0' || bindHost === '::') {
        throw new Error('Control server cannot bind to all interfaces')
    }
    return bindHost
}

function text(value, limit = 4000) {
    if (typeof value !== 'string' || value.length > limit) throw new Error('Invalid text')
    return value
}

function boundedTimeout(remainingMs, fallbackMs) {
    const remaining = remainingMs?.()
    if (remaining === undefined) return fallbackMs
    return Math.max(1, Math.min(remaining, fallbackMs))
}

// A click whose handler closes its own page (window.close() buttons are the
// common case) can land and still be reported as a target-closed error by the
// driver, because the page disappears underneath the click. When the page was
// open before the click, is gone afterwards, the profile is still alive, and
// the command was not aborted, the click that closed it has done its job, so
// the error is tolerated and logged once. Every other target-closed error
// (page still open, page already closed before the click, profile crashed,
// command aborted) propagates: a crash must still surface as unavailable and
// evict the profile, never as a completed click. The popup verify step in
// browser-container-verify failed twice on the generic 422 this produced
// (runs 48582604888 and 48596619993).
function isTargetClosedError(error) {
    return (
        error instanceof Error &&
        /target closed|target page, context or browser has been closed/i.test(error.message)
    )
}

async function tolerateClickClosingPage(page, click, { isAlive, signal } = {}) {
    const wasOpen = typeof page?.isClosed === 'function' && !page.isClosed()
    try {
        await click()
        return false
    } catch (error) {
        const tolerable =
            wasOpen &&
            isTargetClosedError(error) &&
            page.isClosed() &&
            isAlive?.() === true &&
            !signal?.aborted
        if (!tolerable) throw error
        logInfo('browser.click.pageClosed', {
            reason: errorReasonForLog(error.message),
        })
        return true
    }
}

function hostMatchesAllowedDomains(urlString, allowedDomains) {
    if (!Array.isArray(allowedDomains) || allowedDomains.length === 0) return true
    let parsed
    try {
        parsed = new URL(urlString)
    } catch {
        return false
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false
    const host = parsed.hostname.toLowerCase().replace(/\.+$/, '')
    if (!host) return false
    for (const raw of allowedDomains) {
        if (typeof raw !== 'string') continue
        const allowed = raw.trim().toLowerCase().replace(/\.+$/, '')
        if (!allowed) continue
        if (host === allowed || host.endsWith(`.${allowed}`)) return true
    }
    return false
}

function normalizeAllowedDomainsInput(value) {
    if (value === undefined) return undefined
    if (!Array.isArray(value) || value.length > 20) {
        throw new RequestError(400, 'Invalid allowed domains')
    }
    const domains = []
    for (const item of value) {
        if (typeof item !== 'string' || item.length === 0 || item.length > 253) {
            throw new RequestError(400, 'Invalid allowed domains')
        }
        domains.push(item.trim().toLowerCase().replace(/\.+$/, ''))
    }
    return domains
}

function validatedOpenTarget(input) {
    const url = new URL(text(input.url))
    if (!['http:', 'https:'].includes(url.protocol) || url.username || url.password) {
        throw new Error('Use an HTTP or HTTPS address without credentials')
    }
    if (
        input.allowedDomains?.length > 0 &&
        !hostMatchesAllowedDomains(url.href, input.allowedDomains)
    ) {
        throw new RequestError(
            403,
            'This site is outside the allowed domains for this channel.',
            'DOMAIN_NOT_ALLOWED'
        )
    }
    return url.href
}

async function withPageCdp(page, action) {
    const cdp = await page.context().newCDPSession(page)
    try {
        return await action(cdp)
    } finally {
        const detached = cdp.detach?.()
        detached?.catch?.(() => {})
    }
}

function sanitizeUploadFileName(value) {
    const raw = text(value, 255)
    const clean = raw
        .replace(/[/\\]/g, '_')
        .replace(/\.\./g, '_')
        .replace(/[^\p{L}\p{N}_. -]/gu, '_')
        .trim()
        .slice(0, 120)
    return clean && clean !== '.' && clean !== '..' ? clean : 'media'
}

/**
 * Runs inside the page (or the target's frame, via a locator) to classify
 * whether a click or key press would submit a form. It must stay
 * self-contained: Playwright serializes this function alone into the page.
 *
 * A click counts only for a submit-type control associated with a form: a
 * button whose effective type is submit, or a submit/image input. Filling a
 * form never counts: text fields, multi-line fields, selects, checkboxes, radios,
 * contenteditable areas and plain links all pass. Enter counts in a
 * single-line form field, on a focused submit control, and (with Ctrl or
 * Cmd) in a textarea or contenteditable area, the common post shortcut.
 * Space counts only on a focused submit control.
 */
function probeWouldSubmitDetail(target, arg) {
    const options = arg && typeof arg === 'object' ? arg : target && target.mode ? target : {}
    const labelOf = el => {
        const aria = el.getAttribute?.('aria-label')
        if (aria && aria.trim()) return aria.trim().slice(0, 120)
        if (el.tagName === 'INPUT') {
            const value = el.getAttribute('value') || el.getAttribute('placeholder')
            if (value && value.trim()) return value.trim().slice(0, 120)
        }
        const text = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim()
        if (text) return text.slice(0, 120)
        const title = el.getAttribute?.('title')
        return title && title.trim() ? title.trim().slice(0, 120) : undefined
    }
    const submitKindOf = el => {
        if (!el || el.nodeType !== 1) return null
        if (el.tagName === 'BUTTON') {
            const type = (el.getAttribute('type') ?? 'submit').toLowerCase()
            return type === 'submit' && el.form ? 'submit-button' : null
        }
        if (el.tagName === 'INPUT') {
            const type = (el.getAttribute('type') ?? '').toLowerCase()
            return (type === 'submit' || type === 'image') && el.form ? 'submit-input' : null
        }
        return null
    }
    const classifyElement = el => {
        if (!el || el.nodeType !== 1) return { wouldSubmit: false }
        const control =
            typeof el.closest === 'function'
                ? el.closest(
                      'button, input, select, textarea, a[href], [role="button"], [contenteditable]'
                  )
                : null
        const node = control ?? el
        const kind = submitKindOf(node)
        if (!kind) return { wouldSubmit: false }
        const targetLabel = labelOf(node)
        return {
            wouldSubmit: true,
            targetKind: kind,
            ...(targetLabel ? { targetLabel } : {}),
        }
    }
    const deepActiveElement = () => {
        let el = document.activeElement
        while (el && el.shadowRoot && el.shadowRoot.activeElement) {
            el = el.shadowRoot.activeElement
        }
        return el
    }
    const classifyKey = rawKey => {
        const parts = String(rawKey ?? '').split('+')
        const mainRaw = parts[parts.length - 1] ?? ''
        const main = mainRaw.trim()
        const modifiers = parts.slice(0, -1).map(part => part.trim().toLowerCase())
        const hasModifier = (...names) => modifiers.some(modifier => names.includes(modifier))
        const isEnter = mainRaw === '\r' || main.toLowerCase().endsWith('enter')
        const isSpace = mainRaw === ' ' || /^space$/i.test(main)
        if (!isEnter && !isSpace) return { wouldSubmit: false }
        const el = deepActiveElement()
        if (!el || el === document.body) return { wouldSubmit: false }
        const submitKind = submitKindOf(el)
        if (submitKind) {
            const targetLabel = labelOf(el)
            return {
                wouldSubmit: true,
                targetKind: submitKind,
                ...(targetLabel ? { targetLabel } : {}),
            }
        }
        if (isSpace) return { wouldSubmit: false }
        const editable = el.isContentEditable === true || el.tagName === 'TEXTAREA'
        if (editable) {
            if (!hasModifier('control', 'ctrl', 'meta', 'cmd', 'command')) {
                return { wouldSubmit: false }
            }
            const targetLabel = labelOf(el)
            return {
                wouldSubmit: true,
                targetKind: 'post-shortcut',
                ...(targetLabel ? { targetLabel } : {}),
            }
        }
        if (el.tagName === 'INPUT') {
            const type = (el.getAttribute('type') ?? 'text').toLowerCase()
            const singleLine = ![
                'checkbox',
                'radio',
                'file',
                'hidden',
                'submit',
                'image',
                'button',
                'reset',
            ].includes(type)
            if (!singleLine || !el.form) return { wouldSubmit: false }
            const targetLabel = labelOf(el)
            return {
                wouldSubmit: true,
                targetKind: 'enter-in-form',
                ...(targetLabel ? { targetLabel } : {}),
            }
        }
        return { wouldSubmit: false }
    }
    if (options.mode === 'click') return classifyElement(target)
    if (options.mode === 'clickAll') {
        // The click itself resolves to the first match, but probe and click
        // are separate commands: a reordered list between them could land
        // the click on a later submit control. Classify every match and
        // report ambiguity when only a later match would submit.
        const list = Array.isArray(target) ? target : []
        const classified = list.map(element => classifyElement(element))
        const submitIndex = classified.findIndex(result => result.wouldSubmit)
        if (submitIndex === -1)
            return {
                ...(classified[0] ?? {}),
                wouldSubmit: false,
                // Nothing to press: a card about it would only wait to fail.
                ...(list.length === 0 ? { missing: true } : {}),
            }
        return {
            ...classified[submitIndex],
            wouldSubmit: true,
            ...(submitIndex > 0 ? { ambiguous: true } : {}),
        }
    }
    if (options.mode === 'key') return classifyKey(options.key)
    if (options.mode === 'point') {
        let el = document.elementFromPoint(options.x, options.y)
        while (el && el.shadowRoot) {
            const inner = el.shadowRoot.elementFromPoint(options.x, options.y)
            if (!inner) break
            el = inner
        }
        if (el && el.tagName === 'IFRAME') return { wouldSubmit: false, frameHint: 'iframe' }
        return classifyElement(el)
    }
    return { wouldSubmit: false }
}

const operations = {
    async open(page, input, { remainingMs } = {}) {
        const href = validatedOpenTarget(input)
        await page.goto(href, {
            waitUntil: 'domcontentloaded',
            timeout: boundedTimeout(remainingMs, 20_000),
        })
        return { url: page.url() }
    },
    async navigate(page, input) {
        const href = validatedOpenTarget(input)
        await withPageCdp(page, async cdp => {
            const result = await cdp.send('Page.navigate', { url: href })
            if (result?.errorText) {
                throw new RequestError(422, 'The page could not be loaded', 'NAVIGATION_FAILED')
            }
        })
        return { url: href }
    },
    async back(page) {
        try {
            await withPageCdp(page, cdp => navigateHistoryDirection(cdp, 'back'))
        } catch (error) {
            if (error instanceof StreamInputError && error.code === 'NO_HISTORY') {
                throw new RequestError(409, error.message, 'NO_HISTORY')
            }
            throw error
        }
    },
    async forward(page) {
        try {
            await withPageCdp(page, cdp => navigateHistoryDirection(cdp, 'forward'))
        } catch (error) {
            if (error instanceof StreamInputError && error.code === 'NO_HISTORY') {
                throw new RequestError(409, error.message, 'NO_HISTORY')
            }
            throw error
        }
    },
    async reload(page) {
        await withPageCdp(page, cdp => cdp.send('Page.reload', { ignoreCache: false }))
    },
    async stop(page) {
        await withPageCdp(page, cdp => cdp.send('Page.stopLoading'))
    },
    async read(page, _input, { remainingMs } = {}) {
        const timeout = boundedTimeout(remainingMs, 7500)
        const body = page.locator('body')
        const [accessibility, visibleText] = await Promise.all([
            body.ariaSnapshot({ timeout }),
            body.innerText({ timeout }),
        ])
        return {
            url: page.url(),
            accessibility: accessibility.slice(0, 20_000),
            text: visibleText.slice(0, 10_000),
        }
    },
    async screenshot(page, _input, { remainingMs } = {}) {
        // Measure before capturing: the reported viewport must describe
        // the frame being sent, even if the page resizes mid-capture.
        // The still-frame panel letterboxes by the emulated viewport and
        // maps clicks against it, so report the CSS size the shot shows.
        // On failure send no viewport rather than the context size:
        // under device emulation the context viewport differs from the
        // emulated one, and a wrong size breaks click mapping worse
        // than none (the panel then defaults to the image size).
        let viewport
        try {
            viewport = await page.evaluate(() => ({
                width: window.innerWidth,
                height: window.innerHeight,
            }))
        } catch {
            viewport = undefined
        }
        const frame = await page.screenshot({
            type: 'jpeg',
            quality: 65,
            timeout: boundedTimeout(remainingMs, 5000),
        })
        const size =
            viewport && viewport.width > 0 && viewport.height > 0
                ? { width: Math.round(viewport.width), height: Math.round(viewport.height) }
                : undefined
        return { image: frame.toString('base64'), ...(size ? { viewport: size } : {}) }
    },
    async click(page, input, { remainingMs, isAlive, signal } = {}) {
        if (input.selector !== undefined) {
            const selector = text(input.selector, 500)
            await tolerateClickClosingPage(
                page,
                () =>
                    page
                        .locator(selector)
                        .first()
                        .click({
                            timeout: boundedTimeout(remainingMs, 7500),
                        }),
                { isAlive, signal }
            )
        } else {
            if (![input.x, input.y].every(n => Number.isFinite(n) && n >= 0 && n <= 2000)) {
                throw new Error('Invalid coordinates')
            }
            await tolerateClickClosingPage(page, () => page.mouse.click(input.x, input.y), {
                isAlive,
                signal,
            })
        }
    },
    async submit(page, input, { remainingMs, isAlive, signal } = {}) {
        const currentUrl = page?.url?.() ?? ''
        if (
            input.allowedDomains?.length > 0 &&
            !hostMatchesAllowedDomains(currentUrl, input.allowedDomains)
        ) {
            throw new RequestError(
                403,
                'This site is outside the allowed domains for this channel.',
                'DOMAIN_NOT_ALLOWED'
            )
        }
        // Submit must never report success when the page is gone: if the click
        // closed its own page, the submission cannot be counted as landed, so
        // surface a distinct outcome instead of tolerating it like a plain click.
        let pageClosed
        if (input.selector !== undefined) {
            const selector = text(input.selector, 500)
            pageClosed = await tolerateClickClosingPage(
                page,
                () =>
                    page
                        .locator(selector)
                        .first()
                        .click({
                            timeout: boundedTimeout(remainingMs, 7500),
                        }),
                { isAlive, signal }
            )
        } else {
            if (![input.x, input.y].every(n => Number.isFinite(n) && n >= 0 && n <= 2000)) {
                throw new Error('Invalid coordinates')
            }
            pageClosed = await tolerateClickClosingPage(
                page,
                () => page.mouse.click(input.x, input.y),
                { isAlive, signal }
            )
        }
        return pageClosed ? { submitted: false, pageClosed: true } : { submitted: true }
    },
    async type(page, input) {
        await page.keyboard.insertText(text(input.text, 20_000))
    },
    async press(page, input) {
        await page.keyboard.press(text(input.key, 80))
    },
    // Read-only check for the confirm-mode approval gate: would this click
    // or key press submit a form or post? The runtime asks before acting, so
    // a publishing click or Enter parks for approval like browser_submit.
    // Selectors resolve through a Playwright locator (text and role
    // selectors work, shadow roots and frames are entered); coordinates
    // resolve at the point, descending into shadow roots and child frames.
    async probeSubmit(page, input) {
        if (input.selector !== undefined) {
            // Evaluate every match: Playwright locators are strict, and
            // common selectors (result links) match several elements, so a
            // single-element evaluate would throw and park every such click
            // as unchecked. The click still targets the first match; the
            // probe parks if any match would submit (see clickAll above).
            const result = await page
                .locator(text(input.selector, 500))
                .evaluateAll(probeWouldSubmitDetail, { mode: 'clickAll' })
            return { ...result, wouldSubmit: result?.wouldSubmit === true }
        }
        if (input.key !== undefined) {
            const result = await page.evaluate(probeWouldSubmitDetail, {
                mode: 'key',
                key: String(input.key),
            })
            return { ...result, wouldSubmit: result?.wouldSubmit === true }
        }
        if (![input.x, input.y].every(n => Number.isFinite(n) && n >= 0 && n <= 2000)) {
            throw new Error('Invalid coordinates')
        }
        const main = await page.evaluate(probeWouldSubmitDetail, {
            mode: 'point',
            x: input.x,
            y: input.y,
        })
        if (
            main?.wouldSubmit ||
            main?.frameHint !== 'iframe' ||
            typeof page.frames !== 'function'
        ) {
            return { ...main, wouldSubmit: main?.wouldSubmit === true }
        }
        for (const frame of page.frames()) {
            if (frame === page.mainFrame()) continue
            try {
                const handle = await frame.frameElement()
                const box = await handle.boundingBox()
                if (
                    !box ||
                    input.x < box.x ||
                    input.x > box.x + box.width ||
                    input.y < box.y ||
                    input.y > box.y + box.height
                ) {
                    continue
                }
                const nested = await frame.evaluate(probeWouldSubmitDetail, {
                    mode: 'point',
                    x: input.x - box.x,
                    y: input.y - box.y,
                })
                if (nested?.wouldSubmit) {
                    return { ...nested, wouldSubmit: true }
                }
            } catch {
                // Frame went away or has no box; try the next one.
            }
        }
        return { ...main, wouldSubmit: main?.wouldSubmit === true }
    },
    async scroll(page, input) {
        if (!Number.isFinite(input.delta) || Math.abs(input.delta) > 2000) {
            throw new Error('Invalid scroll distance')
        }
        await page.mouse.wheel(0, input.delta)
    },
    async wait(page, input, { remainingMs } = {}) {
        await page
            .locator(text(input.selector, 500))
            .first()
            .waitFor({
                timeout: boundedTimeout(remainingMs, 7500),
            })
    },
}

class RequestError extends Error {
    constructor(status, message, code) {
        super(message)
        this.status = status
        this.code = code
    }
}

async function readInput(request) {
    let length = 0
    const chunks = []
    for await (const chunk of request) {
        length += chunk.length
        if (length > 256 * 1024) throw new RequestError(413, 'Request is too large')
        chunks.push(chunk)
    }
    try {
        return JSON.parse(Buffer.concat(chunks).toString())
    } catch {
        throw new RequestError(400, 'Invalid request')
    }
}

function readUploadMeta(request) {
    const rawHeader = request.headers['x-postdot-browser-meta']
    if (
        typeof rawHeader !== 'string' ||
        rawHeader.length === 0 ||
        rawHeader.length > maxUploadMetaBytes
    ) {
        throw new RequestError(400, 'Missing upload metadata')
    }
    try {
        const parsed = JSON.parse(decodeURIComponent(rawHeader))
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) {
            throw new RequestError(400, 'Invalid upload metadata')
        }
        return parsed
    } catch (error) {
        if (error instanceof RequestError) throw error
        throw new RequestError(400, 'Invalid upload metadata')
    }
}

async function createUploadDirectory(uploadTempRoot) {
    if (uploadTempRoot) {
        try {
            return await mkdtemp(join(uploadTempRoot, 'upload-'))
        } catch {
            // Fall back to OS temp directory when the container root is absent in unit tests.
        }
    }
    return mkdtemp(join(tmpdir(), 'postdot-browser-upload-'))
}

async function streamRequestToFile(request, filePath, limitBytes) {
    let handle
    let totalBytes = 0
    try {
        handle = await openFile(filePath, 'w', 0o600)
        for await (const chunk of request) {
            const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)
            totalBytes += buffer.length
            if (totalBytes > limitBytes) {
                throw new RequestError(413, 'File is too large')
            }
            if (buffer.length > 0) {
                await handle.write(buffer, 0, buffer.length, totalBytes - buffer.length)
            }
        }
        await handle.close()
        handle = undefined
        return totalBytes
    } finally {
        if (handle) await handle.close().catch(() => {})
    }
}

function isExposedError(error) {
    return (
        error instanceof RequestError ||
        error instanceof ControlConflictError ||
        error instanceof BrowserLimitError ||
        error instanceof ArchiveLimitError ||
        error instanceof CommandTimeoutError ||
        error instanceof CommandCancelledError
    )
}

export function createBrowserServer({
    secret,
    profiles,
    now = Date.now,
    control = createProfileControl({ now }),
    uploadTempRoot = '/run/chromium',
    stream: streamOptions = {},
    wsPingIntervalMs = 30_000,
}) {
    if (!secret || secret.length < 32) {
        throw new Error('Set a browser token of at least 32 characters')
    }
    const expected = Buffer.from(`Bearer ${secret}`)

    // One outcome per idempotency key per profile: a retried request (lost
    // response, duplicate delivery) returns the first result instead of
    // acting twice. Keys come from the caller's stable tool call id, so a
    // retry of the same call reuses the same outcome.
    const idempotencyTtlMs = 10 * 60_000
    const idempotencyMaxEntriesPerProfile = 128
    const idempotentByProfile = new Map()
    function runOnce(profileId, cacheKey, execute) {
        let entries = idempotentByProfile.get(profileId)
        if (!entries) {
            entries = new Map()
            idempotentByProfile.set(profileId, entries)
        }
        const cached = entries.get(cacheKey)
        if (cached && cached.expiresAt > now()) return cached.promise
        if (cached) entries.delete(cacheKey)
        const promise = execute()
        promise.catch(() => {})
        entries.set(cacheKey, { promise, expiresAt: now() + idempotencyTtlMs })
        while (entries.size > idempotencyMaxEntriesPerProfile) {
            const oldest = entries.keys().next().value
            if (oldest === cacheKey) break
            entries.delete(oldest)
        }
        return promise
    }

    // One abort controller per profile session generation. A takeover
    // aborts the current generation so an in-flight agent command stops
    // right away instead of finishing behind the human's back.
    const sessionControllers = new Map()
    function currentSessionSignal(id) {
        let sessionController = sessionControllers.get(id)
        if (!sessionController) {
            sessionController = new AbortController()
            sessionControllers.set(id, sessionController)
        }
        return sessionController.signal
    }
    function abortSessionCommands(id) {
        const sessionController = sessionControllers.get(id)
        if (!sessionController) return
        sessionControllers.set(id, new AbortController())
        sessionController.abort(new CommandCancelledError())
    }

    const hub = createStreamHub({
        profiles,
        control,
        now,
        onTake: abortSessionCommands,
        ...(streamOptions ?? {}),
    })
    // Per-profile bookkeeping dies whenever the profile manager closes
    // the profile (idle sweep, restart recycle, delete, crash), not
    // only on an explicit delete command.
    profiles.addCloseListener?.(id => {
        // Forget, do not abort: an in-flight command that crashed the
        // profile must still surface its own error, not a cancellation.
        idempotentByProfile.delete(id)
        sessionControllers.delete(id)
    })
    const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 1024 * 1024 })

    // Watching people see what the Assistant is about to do (SPEC-022): a
    // pointer target and a one-line caption, derived from the tool call and
    // the target element kind only. Page text, typed text and field values
    // never ride along. The pointer travels before the click lands, so a
    // watched click waits briefly for the travel when someone is watching.
    const actionDelayMs = 220
    const clickKinds = new Set(['click', 'submit', 'type', 'press', 'upload'])
    async function describeTarget(page, input, kind) {
        try {
            if (kind === 'type') {
                const focused = await page.evaluate(() => {
                    const element = document.activeElement
                    if (!element || element === document.body) return null
                    const rect = element.getBoundingClientRect()
                    const type = typeof element.type === 'string' ? element.type : ''
                    const target =
                        element.tagName === 'TEXTAREA' || element.tagName === 'SELECT'
                            ? 'field'
                            : type === 'search'
                              ? 'search'
                              : element.tagName === 'INPUT'
                                ? 'field'
                                : 'element'
                    return {
                        rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                        target,
                    }
                })
                return focused ?? {}
            }
            if (typeof input?.selector === 'string' && input.selector) {
                const box = await page
                    .locator(input.selector)
                    .first()
                    .boundingBox()
                    .catch(() => null)
                let target
                try {
                    target = await page
                        .locator(input.selector)
                        .first()
                        .evaluate(element => {
                            if (element.tagName === 'BUTTON') return 'button'
                            if (element.tagName === 'A') return 'link'
                            if (element.tagName === 'TEXTAREA' || element.tagName === 'SELECT') {
                                return 'field'
                            }
                            if (element.tagName === 'INPUT') {
                                return element.type === 'search' ? 'search' : 'field'
                            }
                            return 'element'
                        })
                } catch {}
                return {
                    ...(box
                        ? { rect: { x: box.x, y: box.y, width: box.width, height: box.height } }
                        : {}),
                    ...(typeof target === 'string' ? { target } : {}),
                }
            }
            if (Number.isFinite(input?.x) && Number.isFinite(input?.y)) {
                const at = await page.evaluate(
                    ({ x, y }) => {
                        const element = document.elementFromPoint(x, y)
                        if (!element) return null
                        const rect = element.getBoundingClientRect()
                        const type = typeof element.type === 'string' ? element.type : ''
                        const target =
                            element.tagName === 'BUTTON' ||
                            element.getAttribute?.('role') === 'button'
                                ? 'button'
                                : element.tagName === 'A'
                                  ? 'link'
                                  : element.tagName === 'TEXTAREA' ||
                                      element.tagName === 'SELECT' ||
                                      element.tagName === 'INPUT'
                                    ? type === 'search'
                                        ? 'search'
                                        : 'field'
                                    : 'element'
                        return {
                            rect: { x: rect.x, y: rect.y, width: rect.width, height: rect.height },
                            target,
                        }
                    },
                    { x: input.x, y: input.y }
                )
                return at ?? {}
            }
        } catch {}
        return {}
    }

    async function notifyAssistantAction(id, page, action, input, conversationId) {
        const kindByAction = {
            click: 'click',
            submit: 'submit',
            type: 'type',
            press: 'press',
            scroll: 'scroll',
            open: 'open',
            navigate: 'open',
            back: 'back',
            forward: 'forward',
            reload: 'reload',
            wait: 'wait',
            upload: 'upload',
        }
        const kind = kindByAction[action]
        if (!kind) return
        const pageInfo = describePageOrigin(page?.url?.() ?? '')
        let host = ''
        try {
            host = new URL(pageInfo.url).host
        } catch {}
        const targetInfo =
            kind === 'click' || kind === 'submit' || kind === 'type' || kind === 'upload'
                ? await describeTarget(page, input, kind)
                : {}
        const watching = hub.notifyAction(id, {
            action: kind,
            ...(Number.isFinite(input?.x) && Number.isFinite(input?.y)
                ? { point: { x: input.x, y: input.y } }
                : targetInfo.rect
                  ? {
                        point: {
                            x: Math.round(targetInfo.rect.x + targetInfo.rect.width / 2),
                            y: Math.round(targetInfo.rect.y + targetInfo.rect.height / 2),
                        },
                    }
                  : {}),
            ...(targetInfo.rect ? { rect: targetInfo.rect } : {}),
            ...(targetInfo.target ? { target: targetInfo.target } : {}),
            ...(action === 'press' && typeof input?.key === 'string'
                ? { key: input.key.slice(0, 20) }
                : {}),
            ...(pageInfo.origin ? { origin: pageInfo.origin } : {}),
            ...(host ? { host } : {}),
            ...(typeof conversationId === 'string' ? { conversationId } : {}),
            loading: kind === 'open' || kind === 'back' || kind === 'forward' || kind === 'reload',
        })
        if (watching && clickKinds.has(kind)) {
            await new Promise(resolve => setTimeout(resolve, actionDelayMs))
        }
    }

    const server = createServer(async (request, response) => {
        response.setHeader('content-type', 'application/json')
        response.setHeader('cache-control', 'no-store')
        const supplied = Buffer.from(request.headers.authorization ?? '')
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
            response.writeHead(401).end()
            return
        }
        const isUpload = request.method === 'POST' && request.url === '/upload'
        const isFrame = request.method === 'POST' && request.url === '/frame'
        const isCommand = request.method === 'POST' && request.url === '/command'
        if (!isUpload && !isCommand && !isFrame) {
            response.writeHead(404).end()
            return
        }

        const controller = new AbortController()
        const startedAt = now()
        let logAction
        let logActor
        let logSession = 'unknown'
        let timeoutHandle
        let uploadDir
        const onClientClose = () => {
            if (!response.writableEnded) {
                controller.abort(new CommandCancelledError())
            }
        }
        response.once('close', onClientClose)
        // The temp upload must be gone before the response completes: the
        // caller can observe the path as soon as the body arrives, so cleanup
        // after response.end races the client and loses under load.
        const removeUploadDir = async () => {
            if (!uploadDir) return
            const dir = uploadDir
            uploadDir = undefined
            await rm(dir, { recursive: true, force: true }).catch(() => {})
        }

        try {
            const payload = isUpload ? readUploadMeta(request) : await readInput(request)
            const {
                id,
                profileKey,
                ownerId,
                timeoutMs,
                action: rawAction,
                actor,
                clientId,
                leaseToken,
                conversationId,
                expectedOrigin,
                expectedEpoch,
                idempotencyKey,
                allowedDomains: rawAllowedDomains,
                locale: rawLocale,
                timeZone: rawTimeZone,
                ...input
            } = payload
            const action = isUpload ? 'upload' : isFrame ? 'screenshot' : rawAction
            logAction = typeof action === 'string' ? action : 'unknown'
            logActor = typeof actor === 'string' ? actor : 'unknown'
            logSession = sessionRef(id)
            const commandSignal = AbortSignal.any([controller.signal, currentSessionSignal(id)])
            if (!/^[a-f0-9]{64}$/.test(id) || !/^[a-f0-9]{64}$/.test(profileKey)) {
                throw new RequestError(400, 'Invalid browser session')
            }
            if (ownerId !== undefined && !/^[a-f0-9]{64}$/.test(ownerId)) {
                throw new RequestError(400, 'Invalid browser session owner')
            }
            if (!['studio', 'assistant'].includes(actor)) {
                throw new RequestError(400, 'Invalid browser actor')
            }
            if (isUpload && actor !== 'assistant') {
                throw new RequestError(400, 'Invalid browser actor')
            }
            if (
                clientId !== undefined &&
                (typeof clientId !== 'string' || !identifierPattern.test(clientId))
            ) {
                throw new RequestError(400, 'Invalid Studio tab session')
            }
            if (
                leaseToken !== undefined &&
                (typeof leaseToken !== 'string' || !leaseTokenPattern.test(leaseToken))
            ) {
                throw new RequestError(400, 'Invalid takeover lease token')
            }
            if (
                conversationId !== undefined &&
                (typeof conversationId !== 'string' || !identifierPattern.test(conversationId))
            ) {
                throw new RequestError(400, 'Invalid conversation identifier')
            }
            if (
                expectedOrigin !== undefined &&
                (typeof expectedOrigin !== 'string' || expectedOrigin.length > 500)
            ) {
                throw new RequestError(400, 'Invalid expected origin')
            }
            if (
                idempotencyKey !== undefined &&
                (typeof idempotencyKey !== 'string' || !identifierPattern.test(idempotencyKey))
            ) {
                throw new RequestError(400, 'Invalid idempotency key')
            }
            if (
                expectedEpoch !== undefined &&
                (!Number.isInteger(expectedEpoch) || expectedEpoch < 0)
            ) {
                throw new RequestError(400, 'Invalid control epoch')
            }
            const idempotencyCacheKey =
                idempotencyKey !== undefined && (isUpload || mutatingActions.has(action))
                    ? idempotencyKey
                    : undefined
            const allowedDomains = normalizeAllowedDomainsInput(rawAllowedDomains)
            if (allowedDomains !== undefined) {
                input.allowedDomains = allowedDomains
            }

            let deadlineMs
            if (timeoutMs !== undefined) {
                if (typeof timeoutMs !== 'number' || !Number.isFinite(timeoutMs) || timeoutMs < 0) {
                    throw new RequestError(400, 'Invalid command timeout')
                }
                const effectiveTimeoutMs = Math.min(timeoutMs, maxCommandTimeoutMs)
                deadlineMs = now() + effectiveTimeoutMs
                if (effectiveTimeoutMs === 0) {
                    controller.abort(new CommandTimeoutError())
                } else {
                    timeoutHandle = setTimeout(() => {
                        controller.abort(new CommandTimeoutError())
                    }, effectiveTimeoutMs)
                    timeoutHandle.unref?.()
                }
            }

            if (isUpload) {
                const selector = text(input.selector, 500)
                const safeFileName = sanitizeUploadFileName(input.fileName)
                control.assertAssistantAction(id, { conversationId, expectedEpoch })
                uploadDir = await createUploadDirectory(uploadTempRoot)
                const tempFilePath = join(uploadDir, safeFileName)
                const bytes = await streamRequestToFile(request, tempFilePath, maxUploadBytes)

                const executeUpload = () =>
                    profiles.run(
                        id,
                        Buffer.from(profileKey, 'hex'),
                        async (profile, context) => {
                            control.assertAssistantAction(id, { conversationId, expectedEpoch })
                            try {
                                const page = await profile.getPage()
                                const currentUrl = page?.url?.() ?? ''
                                if (
                                    allowedDomains?.length > 0 &&
                                    !hostMatchesAllowedDomains(currentUrl, allowedDomains)
                                ) {
                                    throw new RequestError(
                                        403,
                                        'This site is outside the allowed domains for this channel.',
                                        'DOMAIN_NOT_ALLOWED'
                                    )
                                }
                                await notifyAssistantAction(
                                    id,
                                    page,
                                    'upload',
                                    input,
                                    conversationId
                                ).catch(() => {})
                                await page
                                    .locator(selector)
                                    .first()
                                    .setInputFiles(tempFilePath, {
                                        timeout: boundedTimeout(context.remainingMs, 7500),
                                    })
                                hub.refreshSession(id)
                                const pageInfo = describePageOrigin(page?.url?.())
                                const state = control.describe(id, {
                                    clientId,
                                    leaseToken,
                                    conversationId,
                                })
                                return {
                                    uploaded: true,
                                    fileName: safeFileName,
                                    bytes,
                                    ...pageInfo,
                                    taken: state.state === 'taken' && state.ownedByCaller,
                                    control: state,
                                }
                            } catch (error) {
                                if (
                                    error instanceof RequestError ||
                                    error instanceof ControlConflictError
                                ) {
                                    throw error
                                }
                                if (commandSignal.aborted) {
                                    throw commandSignal.reason instanceof Error
                                        ? commandSignal.reason
                                        : new CommandCancelledError()
                                }
                                if (!profile.isAlive()) throw error
                                logError('browser.upload.failed', {
                                    code: error?.code ?? error?.name ?? 'Error',
                                    name: error?.name ?? 'Error',
                                    reason: errorReasonForLog(
                                        error?.message ?? error?.name ?? 'Error'
                                    ),
                                })
                                throw new RequestError(
                                    422,
                                    'The browser could not complete this action'
                                )
                            }
                        },
                        {
                            ownerId,
                            signal: commandSignal,
                            deadlineMs,
                            mutates: true,
                            checkpoint: false,
                        }
                    )
                const result = await (idempotencyCacheKey
                    ? runOnce(id, idempotencyCacheKey, executeUpload)
                    : executeUpload())
                await removeUploadDir()
                if (!response.writableEnded) {
                    response.end(JSON.stringify(result))
                }
                return
            }

            if (actor === 'studio' && action === 'archiveStatus') {
                if (!response.writableEnded)
                    response.end(JSON.stringify({ exists: await profiles.exists(id) }))
                return
            }

            if (actor === 'studio' && action === 'delete') {
                control.delete(id)
                // Per-profile server-side bookkeeping dies with the
                // profile instead of accumulating one entry per deleted
                // session for the life of the process (issue #394).
                idempotentByProfile.delete(id)
                const sessionController = sessionControllers.get(id)
                if (sessionController) {
                    sessionControllers.delete(id)
                    sessionController.abort(new CommandCancelledError())
                }
                await profiles.delete(id)
                if (!response.writableEnded) response.end(JSON.stringify({ deleted: true }))
                return
            }

            if (actor === 'assistant' && action === 'unlock') {
                const unlocked = control.unlockConversation(id, { conversationId })
                if (!response.writableEnded) response.end(JSON.stringify(unlocked))
                return
            }

            // Fail fast before consuming a profile queue slot when another owner holds control or the conversation lock.
            if (actor === 'assistant') {
                control.assertAssistantAction(id, { conversationId, expectedEpoch })
            } else if (
                actor === 'studio' &&
                action !== 'screenshot' &&
                action !== 'take' &&
                action !== 'resume'
            ) {
                control.assertStudioAction(id, { clientId, leaseToken })
            }

            const executeCommand = () =>
                profiles.run(
                    id,
                    Buffer.from(profileKey, 'hex'),
                    async (profile, context) => {
                        if (actor === 'studio' && action === 'take') {
                            const taken = control.take(id, { clientId, leaseToken })
                            const page = await profile.getPage()
                            const pageInfo = describePageOrigin(page?.url?.())
                            return {
                                ...pageInfo,
                                leaseToken: taken.leaseToken,
                                taken: true,
                                control: taken.control,
                            }
                        }
                        if (actor === 'studio' && action === 'heartbeat') {
                            const beat = control.heartbeat(id, { clientId, leaseToken })
                            const page = await profile.getPage()
                            const pageInfo = describePageOrigin(page?.url?.())
                            return {
                                ...pageInfo,
                                taken: true,
                                control: beat.control,
                            }
                        }
                        if (actor === 'studio' && action === 'release') {
                            const released = control.release(id, { clientId, leaseToken })
                            const page = await profile.getPage()
                            const pageInfo = describePageOrigin(page?.url?.())
                            return {
                                ...pageInfo,
                                taken: false,
                                control: released.control,
                            }
                        }
                        if (actor === 'studio' && action === 'resume') {
                            const resumed = control.resume(id, { clientId })
                            const page = await profile.getPage()
                            const pageInfo = describePageOrigin(page?.url?.())
                            return {
                                ...pageInfo,
                                taken: false,
                                control: resumed.control,
                            }
                        }
                        if (action === 'activatePage') {
                            // Tab activation (SPEC-022): switch to the live
                            // page for the tab URL when one exists (a popup
                            // keeps its state and its opener link that way),
                            // or open its sleeping tab again; otherwise
                            // navigate the current page as before.
                            if (actor === 'assistant') {
                                control.assertAssistantAction(id, { conversationId, expectedEpoch })
                            }
                            // Lookup first, with the tab address exactly as
                            // recorded: popups start at about:blank, blob:
                            // or data: before navigating, and activating an
                            // owned tab must never run the navigation
                            // validator on its current address. Only the
                            // fallback validates, and a validation failure
                            // is a 400 for this command, never a
                            // whole-browser outage.
                            const rawUrl = typeof input?.url === 'string' ? input.url.trim() : ''
                            const showTab = async address =>
                                (await profile.pageTracker?.showByUrl?.(
                                    address,
                                    boundedTimeout(context.remainingMs, 15_000)
                                )) ?? null
                            let switched = rawUrl ? await showTab(rawUrl) : null
                            let url = rawUrl
                            if (!switched) {
                                try {
                                    url = validatedOpenTarget(input)
                                } catch (error) {
                                    if (error instanceof RequestError) throw error
                                    throw new RequestError(
                                        400,
                                        'Use an HTTP or HTTPS address without credentials',
                                        'INVALID_TARGET_URL'
                                    )
                                }
                                if (url !== rawUrl) {
                                    switched = await showTab(url)
                                }
                            }
                            const stateNow = control.describe(id, {
                                clientId,
                                leaseToken,
                                conversationId,
                            })
                            if (switched) {
                                hub.refreshSession(id)
                                return {
                                    ...describePageOrigin(switched.url()),
                                    activated: true,
                                    switched: true,
                                    taken: stateNow.state === 'taken' && stateNow.ownedByCaller,
                                    control: stateNow,
                                }
                            }
                            const page = await profile.getPage()
                            await page.goto(url, {
                                waitUntil: 'domcontentloaded',
                                timeout: boundedTimeout(context.remainingMs, 20_000),
                            })
                            hub.refreshSession(id)
                            return {
                                ...describePageOrigin(page?.url?.()),
                                activated: true,
                                switched: false,
                                taken: stateNow.state === 'taken' && stateNow.ownedByCaller,
                                control: stateNow,
                            }
                        }

                        const operation = Object.hasOwn(operations, action) && operations[action]
                        if (!operation) throw new RequestError(400, 'Unknown browser action')

                        if (actor === 'assistant') {
                            control.assertAssistantAction(id, { conversationId, expectedEpoch })
                        } else if (actor === 'studio' && action !== 'screenshot') {
                            control.assertStudioAction(id, { clientId, leaseToken })
                        }

                        try {
                            const page = await profile.getPage()
                            const commandLocale = normalizeBrowserLocale(rawLocale)
                            const commandTimeZone = normalizeBrowserTimeZone(rawTimeZone)
                            if (commandLocale || commandTimeZone) {
                                // Mutate the one shared presentation object
                                // in place: the tracker and any attached
                                // stream session hold this same reference.
                                const presentation = profile.presentation ?? {}
                                const mergedLocale = commandLocale ?? presentation.locale ?? null
                                presentation.locale = mergedLocale
                                presentation.timeZone =
                                    commandTimeZone ?? presentation.timeZone ?? null
                                presentation.acceptLanguage = acceptLanguageForLocale(mergedLocale)
                                profile.presentation = presentation
                                await withPageCdp(page, cdp =>
                                    applyBrowserPresentation(cdp, profile.presentation)
                                ).catch(() => {})
                            }
                            if (
                                expectedOrigin !== undefined &&
                                ((actor === 'studio' && action === 'click') ||
                                    (actor === 'assistant' &&
                                        (action === 'submit' ||
                                            action === 'click' ||
                                            action === 'press')))
                            ) {
                                const currentOrigin = describePageOrigin(page?.url?.()).origin
                                if (currentOrigin !== expectedOrigin) {
                                    throw new ControlConflictError(
                                        409,
                                        action === 'submit'
                                            ? 'The page moved to another site after approval.'
                                            : 'The page changed site before your click landed.',
                                        action === 'submit' ? 'ORIGIN_CHANGED' : 'STALE_CLICK'
                                    )
                                }
                            }
                            if (actor === 'assistant') {
                                await notifyAssistantAction(
                                    id,
                                    page,
                                    action,
                                    input,
                                    conversationId
                                ).catch(() => {})
                            }
                            const openedEventsBefore =
                                action === 'click' || action === 'submit'
                                    ? (profile.pageTracker?.openedEventCount ?? 0)
                                    : null
                            const output = await operation(page, input, {
                                ...context,
                                isAlive: () => profile.isAlive(),
                            })
                            if (actor === 'assistant') hub.refreshSession(id)
                            // A popup target can be reported just after the
                            // click returns; give it a brief chance to land
                            // so its tab record joins this command (SPEC-022).
                            if (openedEventsBefore !== null) {
                                await profile.pageTracker?.waitForOpenedEventAfter?.(
                                    openedEventsBefore
                                )
                            }
                            const pageInfo = describePageOrigin(page?.url?.())
                            // Pages the site opened during this command become
                            // tab records in the API (SPEC-022 PR 3), reported
                            // once and then drained.
                            const openedTabs =
                                (await profile.drainOpenedTabs?.().catch(() => [])) ?? []
                            const state = control.describe(id, {
                                clientId,
                                leaseToken,
                                conversationId,
                            })
                            return {
                                ...output,
                                ...(openedTabs.length > 0 ? { openedTabs } : {}),
                                // The profile restarted at a quiet gap
                                // since the previous command: the caller
                                // must re-read the page instead of
                                // trusting pre-restart state.
                                ...(profiles.consumeRestarted?.(id) ? { restarted: true } : {}),
                                ...pageInfo,
                                taken: state.state === 'taken' && state.ownedByCaller,
                                control: state,
                            }
                        } catch (error) {
                            if (
                                error instanceof RequestError ||
                                error instanceof ControlConflictError
                            ) {
                                throw error
                            }
                            if (commandSignal.aborted) {
                                throw commandSignal.reason instanceof Error
                                    ? commandSignal.reason
                                    : new CommandCancelledError()
                            }
                            if (!profile.isAlive()) throw error
                            // Keep the underlying failure visible in container logs:
                            // the generic 422 alone left a popup-close flake
                            // (run 48582604888) with no diagnosable cause. The outer
                            // handler skips exposed errors, so log here exactly once.
                            logError('browser.command.failed', {
                                action,
                                actor,
                                session: sessionRef(id),
                                durationMs: Math.max(0, Math.round(now() - startedAt)),
                                code: error?.code ?? error?.name ?? 'Error',
                                name: error?.name ?? 'Error',
                                reason: errorReasonForLog(error?.message ?? error?.name ?? 'Error'),
                            })
                            throw new RequestError(
                                422,
                                'The browser could not complete this action'
                            )
                        }
                    },
                    {
                        ownerId,
                        signal: commandSignal,
                        deadlineMs,
                        mutates: mutatingActions.has(action),
                        checkpoint: actor === 'studio' && action === 'release',
                    }
                )
            const result = await (idempotencyCacheKey
                ? runOnce(id, idempotencyCacheKey, executeCommand)
                : executeCommand())
            if (action === 'take') abortSessionCommands(id)
            // Screenshots stream continuously; a success line per frame
            // would drown every other diagnostic.
            if (action !== 'screenshot') {
                logInfo('browser.command', {
                    action,
                    actor,
                    session: sessionRef(id),
                    durationMs: Math.max(0, Math.round(now() - startedAt)),
                    outcome: 'ok',
                })
            }
            if (!response.writableEnded) {
                response.end(JSON.stringify(result))
            }
        } catch (error) {
            if (!isExposedError(error)) {
                logError('browser.command.failed', {
                    action: logAction ?? 'unknown',
                    actor: logActor ?? 'unknown',
                    session: logSession,
                    durationMs: Math.max(0, Math.round(now() - startedAt)),
                    code: error?.code ?? error?.name ?? 'Error',
                    name: error?.name ?? 'Error',
                    reason: errorReasonForLog(error?.message ?? error?.name ?? 'Error'),
                })
            }
            if (response.writableEnded || response.destroyed) return
            await removeUploadDir()
            const message = isExposedError(error)
                ? error.message
                : error?.code === 'SANDBOX_UNAVAILABLE'
                  ? 'Browser sandbox could not start; check postdot-browser logs'
                  : 'Browser is unavailable'
            const payload = { error: message }
            if (isExposedError(error) && error.code) {
                payload.code = error.code
            }
            response.writeHead(error.status ?? 503).end(JSON.stringify(payload))
        } finally {
            if (timeoutHandle !== undefined) clearTimeout(timeoutHandle)
            response.off('close', onClientClose)
            await removeUploadDir()
        }
    })

    server.on('upgrade', (request, socket, head) => {
        let pathname
        try {
            pathname = new URL(request.url ?? '/', 'http://127.0.0.1').pathname
        } catch {
            socket.destroy()
            return
        }
        if (pathname !== '/stream') {
            socket.destroy()
            return
        }
        const supplied = Buffer.from(request.headers.authorization ?? '')
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
            socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
            socket.destroy()
            return
        }
        webSocketServer.handleUpgrade(request, socket, head, webSocket => {
            webSocket.isPostdotAlive = true
            webSocket.on('pong', () => {
                webSocket.isPostdotAlive = true
            })
            webSocket.on('message', data => {
                void hub.handleMessage(webSocket, data)
            })
            const detach = () => hub.detachSocket(webSocket)
            webSocket.once('close', detach)
            webSocket.once('error', detach)
        })
    })
    // A half-open socket (dead panel, dropped network) must not keep
    // its profile protected forever: ping every interval and drop
    // sockets that miss a pong, which detaches their stream session.
    const pingTimer = setInterval(() => {
        for (const client of webSocketServer.clients) {
            if (client.isPostdotAlive === false) {
                client.terminate()
                continue
            }
            client.isPostdotAlive = false
            client.ping()
        }
    }, wsPingIntervalMs)
    pingTimer.unref?.()
    server.on('close', () => {
        clearInterval(pingTimer)
        hub.closeAll()
        for (const client of webSocketServer.clients) client.close(1001, 'server closing')
        webSocketServer.close()
    })

    return server
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const secret = process.env.POSTDOT_BROWSER_TOKEN
    delete process.env.POSTDOT_BROWSER_TOKEN
    const bindHost = resolveBindHost()
    const control = createProfileControl()
    const parsedMaxAgeMs = Number(process.env.POSTDOT_BROWSER_MAX_PROFILE_AGE_MS)
    const parsedQuietMs = Number(process.env.POSTDOT_BROWSER_RECYCLE_QUIET_MS)
    const mode = resolveBrowserMode()
    let profiles
    const sharedHost =
        mode === 'shared'
            ? createSharedBrowserHost({
                  onCrash: crashed => {
                      void profiles?.recoverFromCrash?.(crashed).catch(() => {})
                  },
              })
            : null
    profiles = createProfiles({
        ...(sharedHost ? { openProfile: sharedHost.openProfile, sharedHost } : {}),
        // Leased and paused profiles are protected from recycling and
        // idle close; a merely watched profile is governed by the
        // activity quiet window instead.
        isProtected: id =>
            control.hasActiveLease(id) || control.describe(id, {}).state === 'paused',
        ...(Number.isFinite(parsedMaxAgeMs) && parsedMaxAgeMs > 0
            ? { maxAgeMs: Math.floor(parsedMaxAgeMs) }
            : {}),
        ...(Number.isFinite(parsedQuietMs) && parsedQuietMs > 0
            ? { recycleQuietMs: Math.floor(parsedQuietMs) }
            : {}),
    })
    logInfo('browser.server.mode', { mode })
    const proxy = process.env.POSTDOT_BROWSER_EXTERNAL_PROXY === '1' ? undefined : startProxy()
    const server = createBrowserServer({ secret, profiles, control })
    server.listen(8080, bindHost, () => {
        logInfo('browser.server.listening', { host: bindHost, port: 8080 })
    })
    process.once('SIGTERM', () => {
        server.close()
        proxy?.close()
        void profiles.stop().then(saved => process.exit(saved ? 0 : 1))
    })
}
