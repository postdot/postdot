// cspell:ignore domcontentloaded
import { timingSafeEqual } from 'node:crypto'
import { mkdtemp, open as openFile, rm } from 'node:fs/promises'
import { createServer } from 'node:http'
import { networkInterfaces, tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'

import { ControlConflictError, createProfileControl, describePageOrigin } from './control.mjs'
import {
    ArchiveLimitError,
    BrowserLimitError,
    CommandCancelledError,
    CommandTimeoutError,
    createProfiles,
} from './profiles.mjs'
import { startProxy } from './proxy.mjs'

const maxCommandTimeoutMs = 60_000
const maxUploadBytes = 10 * 1024 * 1024
const maxUploadMetaBytes = 8192
const mutatingActions = new Set([
    'open',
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

const operations = {
    async open(page, input, { remainingMs } = {}) {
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
        await page.goto(url.href, {
            waitUntil: 'domcontentloaded',
            timeout: boundedTimeout(remainingMs, 20_000),
        })
        return { url: page.url() }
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
        const frame = await page.screenshot({
            type: 'jpeg',
            quality: 65,
            timeout: boundedTimeout(remainingMs, 5000),
        })
        return { image: frame.toString('base64') }
    },
    async click(page, input, { remainingMs } = {}) {
        if (input.selector !== undefined) {
            await page.locator(text(input.selector, 500)).click({
                timeout: boundedTimeout(remainingMs, 7500),
            })
        } else {
            if (![input.x, input.y].every(n => Number.isFinite(n) && n >= 0 && n <= 2000)) {
                throw new Error('Invalid coordinates')
            }
            await page.mouse.click(input.x, input.y)
        }
    },
    async submit(page, input, { remainingMs } = {}) {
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
        if (input.selector !== undefined) {
            await page.locator(text(input.selector, 500)).click({
                timeout: boundedTimeout(remainingMs, 7500),
            })
        } else {
            if (![input.x, input.y].every(n => Number.isFinite(n) && n >= 0 && n <= 2000)) {
                throw new Error('Invalid coordinates')
            }
            await page.mouse.click(input.x, input.y)
        }
        return { submitted: true }
    },
    async type(page, input) {
        await page.keyboard.insertText(text(input.text, 20_000))
    },
    async press(page, input) {
        await page.keyboard.press(text(input.key, 80))
    },
    // Read-only check for the confirm-mode approval gate: would this click or
    // Enter press submit the surrounding form? The runtime asks before acting,
    // so a submitting click or Enter parks for approval like browser_submit.
    async probeSubmit(page, input) {
        const wouldSubmit = await page.evaluate(args => {
            const isSubmitControl = el => {
                if (!el || !(el instanceof Element)) return false
                if (el.tagName === 'BUTTON') {
                    return (
                        (el.getAttribute('type') ?? 'submit').toLowerCase() === 'submit' &&
                        !!el.form
                    )
                }
                if (el.tagName === 'INPUT') {
                    const type = (el.getAttribute('type') ?? '').toLowerCase()
                    return (type === 'submit' || type === 'image') && !!el.form
                }
                return false
            }
            const insideForm = el => !!(el instanceof Element && el.form)
            if (args.selector !== undefined) {
                const el = document.querySelector(args.selector)
                return isSubmitControl(el) || insideForm(el)
            }
            if (args.key !== undefined) {
                const key = String(args.key).toLowerCase()
                if (key !== 'enter') return false
                const el = document.activeElement
                if (!el || el === document.body || el.tagName === 'TEXTAREA') return false
                return insideForm(el)
            }
            const el = document.elementFromPoint(args.x, args.y)
            return isSubmitControl(el) || insideForm(el)
        }, input)
        return { wouldSubmit: wouldSubmit === true }
    },
    async scroll(page, input) {
        if (!Number.isFinite(input.delta) || Math.abs(input.delta) > 2000) {
            throw new Error('Invalid scroll distance')
        }
        await page.mouse.wheel(0, input.delta)
    },
    async wait(page, input, { remainingMs } = {}) {
        await page.locator(text(input.selector, 500)).waitFor({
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
}) {
    if (!secret || secret.length < 32) {
        throw new Error('Set a browser token of at least 32 characters')
    }
    const expected = Buffer.from(`Bearer ${secret}`)

    // One outcome per idempotency key: a retried request (lost response,
    // duplicate delivery) returns the first result instead of acting twice.
    const idempotencyTtlMs = 10 * 60_000
    const idempotencyMaxEntries = 512
    const idempotentResults = new Map()
    function runOnce(cacheKey, execute) {
        const cached = idempotentResults.get(cacheKey)
        if (cached && cached.expiresAt > now()) return cached.promise
        if (cached) idempotentResults.delete(cacheKey)
        const promise = execute()
        promise.catch(() => {})
        idempotentResults.set(cacheKey, { promise, expiresAt: now() + idempotencyTtlMs })
        while (idempotentResults.size > idempotencyMaxEntries) {
            const oldest = idempotentResults.keys().next().value
            if (oldest === cacheKey) break
            idempotentResults.delete(oldest)
        }
        return promise
    }

    return createServer(async (request, response) => {
        response.setHeader('content-type', 'application/json')
        response.setHeader('cache-control', 'no-store')
        const supplied = Buffer.from(request.headers.authorization ?? '')
        if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
            response.writeHead(401).end()
            return
        }
        const isUpload = request.method === 'POST' && request.url === '/upload'
        const isCommand = request.method === 'POST' && request.url === '/command'
        if (!isUpload && !isCommand) {
            response.writeHead(404).end()
            return
        }

        const controller = new AbortController()
        let timeoutHandle
        let uploadDir
        const onClientClose = () => {
            if (!response.writableEnded) {
                controller.abort(new CommandCancelledError())
            }
        }
        response.once('close', onClientClose)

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
                idempotencyKey,
                allowedDomains: rawAllowedDomains,
                ...input
            } = payload
            const action = isUpload ? 'upload' : rawAction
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
            const idempotencyCacheKey =
                idempotencyKey !== undefined && (isUpload || mutatingActions.has(action))
                    ? `${id}:${idempotencyKey}`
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
                control.assertAssistantAction(id, { conversationId })
                uploadDir = await createUploadDirectory(uploadTempRoot)
                const tempFilePath = join(uploadDir, safeFileName)
                const bytes = await streamRequestToFile(request, tempFilePath, maxUploadBytes)

                const executeUpload = () =>
                    profiles.run(
                        id,
                        Buffer.from(profileKey, 'hex'),
                        async (profile, context) => {
                            control.assertAssistantAction(id, { conversationId })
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
                                await page.locator(selector).setInputFiles(tempFilePath, {
                                    timeout: boundedTimeout(context.remainingMs, 7500),
                                })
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
                                if (controller.signal.aborted) {
                                    throw controller.signal.reason instanceof Error
                                        ? controller.signal.reason
                                        : new CommandCancelledError()
                                }
                                if (!profile.isAlive()) throw error
                                throw new RequestError(
                                    422,
                                    'The browser could not complete this action'
                                )
                            }
                        },
                        {
                            ownerId,
                            signal: controller.signal,
                            deadlineMs,
                            mutates: true,
                            checkpoint: false,
                        }
                    )
                const result = await (idempotencyCacheKey
                    ? runOnce(idempotencyCacheKey, executeUpload)
                    : executeUpload())
                if (!response.writableEnded) {
                    response.end(JSON.stringify(result))
                }
                return
            }

            if (actor === 'studio' && action === 'delete') {
                control.delete(id)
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
                control.assertAssistantAction(id, { conversationId })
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

                        const operation = Object.hasOwn(operations, action) && operations[action]
                        if (!operation) throw new RequestError(400, 'Unknown browser action')

                        if (actor === 'assistant') {
                            control.assertAssistantAction(id, { conversationId })
                        } else if (actor === 'studio' && action !== 'screenshot') {
                            control.assertStudioAction(id, { clientId, leaseToken })
                        }

                        try {
                            const page = await profile.getPage()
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
                            const output = await operation(page, input, context)
                            const pageInfo = describePageOrigin(page?.url?.())
                            const state = control.describe(id, {
                                clientId,
                                leaseToken,
                                conversationId,
                            })
                            return {
                                ...output,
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
                            if (controller.signal.aborted) {
                                throw controller.signal.reason instanceof Error
                                    ? controller.signal.reason
                                    : new CommandCancelledError()
                            }
                            if (!profile.isAlive()) throw error
                            throw new RequestError(
                                422,
                                'The browser could not complete this action'
                            )
                        }
                    },
                    {
                        ownerId,
                        signal: controller.signal,
                        deadlineMs,
                        mutates: mutatingActions.has(action),
                        checkpoint: actor === 'studio' && action === 'release',
                    }
                )
            const result = await (idempotencyCacheKey
                ? runOnce(idempotencyCacheKey, executeCommand)
                : executeCommand())
            if (!response.writableEnded) {
                response.end(JSON.stringify(result))
            }
        } catch (error) {
            if (!isExposedError(error)) {
                console.error('Browser command failed:', error.message || error.name)
            }
            if (response.writableEnded || response.destroyed) return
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
            if (uploadDir) {
                await rm(uploadDir, { recursive: true, force: true }).catch(() => {})
            }
        }
    })
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
    const secret = process.env.POSTDOT_BROWSER_TOKEN
    delete process.env.POSTDOT_BROWSER_TOKEN
    const bindHost = resolveBindHost()
    const control = createProfileControl()
    const profiles = createProfiles({ isProtected: id => control.hasActiveLease(id) })
    const proxy = process.env.POSTDOT_BROWSER_EXTERNAL_PROXY === '1' ? undefined : startProxy()
    const server = createBrowserServer({ secret, profiles, control })
    server.listen(8080, bindHost)
    process.once('SIGTERM', () => {
        server.close()
        proxy?.close()
        void profiles.stop().then(saved => process.exit(saved ? 0 : 1))
    })
}
