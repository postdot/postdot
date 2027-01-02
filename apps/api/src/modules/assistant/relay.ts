import { createHmac, timingSafeEqual } from 'node:crypto'
import { hostname, networkInterfaces } from 'node:os'

import type { PostdotAuth } from '@postdot/auth'

import { keepResponseAliveBeyondIdleTimeout } from '../../serving'
import type { createAgentTokenAuthenticator } from '../oauth/authentication'
import { mcpDispatchHeader, verifyMcpDispatchMarker } from '../oauth/crypto'
import {
    assistantHostErrors,
    type AssistantHostState,
    type AssistantUnavailableReason,
} from './leadership'
import { assistantUnauthorized, assistantUserId } from './session'

const relayHeader = 'x-postdot-assistant-relay'
const signatureWindowMs = 30_000
const requestHeaders = [
    mcpDispatchHeader,
    'accept',
    'authorization',
    'content-disposition',
    'content-encoding',
    'content-length',
    'content-type',
    'cookie',
    'last-event-id',
    'origin',
    'x-api-key',
] as const

const relayMessages = {
    handover: 'The Assistant is waiting for a server to take over conversations.',
    leader_unreachable: assistantHostErrors.relay,
    runtime_unavailable: 'The Assistant conversation runtime is unavailable.',
} satisfies Record<AssistantUnavailableReason, string>

export function assistantUnavailable(reason: AssistantUnavailableReason, statusRequest = false) {
    return Response.json(
        {
            ...(statusRequest ? { enabled: false, reason } : {}),
            error: { code: 'assistant_unavailable', message: relayMessages[reason] },
        },
        { status: 503, headers: { 'cache-control': 'no-store', 'retry-after': '2' } }
    )
}

export function defaultAssistantInternalUrl(port: number): string {
    const peers = Object.values(networkInterfaces())
        .flatMap(addresses => addresses ?? [])
        .filter(address => !address.internal)
    const ip = peers.find(
        address => address.family === 'IPv4' && !address.address.startsWith('169.254.')
    )?.address
    const ipv6 = peers.find(address => address.family === 'IPv6' && address.scopeid === 0)
    return new URL(`http://${ip ?? (ipv6 ? `[${ipv6.address}]` : hostname())}:${port}`).origin
}

interface AssistantRelayOptions {
    readonly authenticateToken?: ReturnType<typeof createAgentTokenAuthenticator>
    readonly dispatchSecret?: string
    readonly auth: PostdotAuth
    readonly configured: () => boolean
    readonly authSecret: string
    readonly isLeader: () => boolean
    readonly state: () => AssistantHostState
    readonly findAddress: (signal: AbortSignal) => Promise<string | null>
    readonly fetch?: typeof fetch
    readonly discoveryTimeoutMs?: number
    readonly requestTimeoutMs?: number
    readonly streamIdleTimeoutMs?: number
}

const sharedAssistantPath = /^\/api\/assistant\/(?:memories|memory-settings|search|shared)(?:\/|$)/

function isAssistantRoot(path: string) {
    return path === '/api/assistant' || path === '/api/assistant/'
}

function originOf(address: string) {
    const url = new URL(address)
    if (!['http:', 'https:'].includes(url.protocol) || url.origin !== address)
        throw new Error('Invalid Assistant leader origin')
    return url.origin
}

export function createAssistantRelay(options: AssistantRelayOptions) {
    const secret = createHmac('sha256', options.authSecret)
        .update('postdot.assistant-relay.v1')
        .digest()
    const fetcher = options.fetch ?? fetch
    const discoveryTimeoutMs = options.discoveryTimeoutMs ?? 3_000
    const requestTimeoutMs = options.requestTimeoutMs ?? 75_000
    const streamIdleTimeoutMs = options.streamIdleTimeoutMs ?? 45_000
    let lastError: AssistantHostState['lastError']

    function signature(
        timestamp: string,
        mode: string,
        method: string,
        path: string,
        headers: Headers
    ) {
        return createHmac('sha256', secret)
            .update(
                JSON.stringify([
                    timestamp,
                    mode,
                    method,
                    path,
                    headers.get('cookie'),
                    headers.get('authorization'),
                    headers.get('x-api-key'),
                    headers.get('content-type'),
                    headers.get('origin'),
                ])
            )
            .digest()
    }

    function sign(mode: 'request' | 'probe', method: string, path: string, headers: Headers) {
        const timestamp = String(Date.now())
        const digest = signature(timestamp, mode, method, path, headers).toString('hex')
        headers.set(relayHeader, `${timestamp}.${mode}.${digest}`)
    }

    function verify(request: Request, path: string, forwarded: string) {
        const match = /^(\d{13})\.(request|probe)\.([a-f0-9]{64})$/.exec(forwarded)
        if (!match) return null
        const [, timestamp, mode, digest] = match
        if (!timestamp || (mode !== 'request' && mode !== 'probe') || !digest) return null
        if (Math.abs(Date.now() - Number(timestamp)) > signatureWindowMs) return null
        return timingSafeEqual(
            Buffer.from(digest, 'hex'),
            signature(timestamp, mode, request.method, path, request.headers)
        )
            ? mode
            : null
    }

    async function discover(signal: AbortSignal) {
        const deadline = AbortSignal.any([signal, AbortSignal.timeout(discoveryTimeoutMs)])
        deadline.throwIfAborted()
        const timedOut = Promise.withResolvers<never>()
        const cancel = () => timedOut.reject(deadline.reason)
        deadline.addEventListener('abort', cancel, { once: true })
        try {
            const address = await Promise.race([options.findAddress(deadline), timedOut.promise])
            return address === null ? null : originOf(address)
        } finally {
            deadline.removeEventListener('abort', cancel)
        }
    }

    async function forward(
        request: Request,
        path: string,
        statusRequest: boolean,
        eventStream: boolean
    ) {
        const abort = new AbortController()
        const clientAbort = () => abort.abort(request.signal.reason)
        request.signal.addEventListener('abort', clientAbort, { once: true })
        const timeoutError = new Error('Assistant relay timed out')
        let timer: ReturnType<typeof setTimeout> | undefined
        const deadline = (ms: number) => {
            clearTimeout(timer)
            timer = setTimeout(() => abort.abort(timeoutError), ms)
        }
        const cleanup = () => {
            clearTimeout(timer)
            request.signal.removeEventListener('abort', clientAbort)
        }
        let streaming = false
        try {
            request.signal.throwIfAborted()
            deadline(eventStream ? 10_000 : requestTimeoutMs)
            const address = await discover(abort.signal)
            if (address === null) return assistantUnavailable('handover', statusRequest)

            const headers = new Headers()
            for (const name of requestHeaders) {
                const value = request.headers.get(name)
                if (value !== null) headers.set(name, value)
            }
            sign('request', request.method, path, headers)
            const response = await fetcher(address + path, {
                method: request.method,
                headers,
                body: request.body,
                signal: abort.signal,
                redirect: 'manual',
                // Bun decodes HTTP content encodings by default. Relay the wire bytes.
                decompress: false,
            })
            if (response.status === 401) {
                if (response.headers.has(relayHeader)) throw new Error('Assistant relay rejected')
            } else if (response.status >= 300 && response.status < 400) {
                throw new Error('Unexpected Assistant redirect')
            }

            const responseHeaders = new Headers(response.headers)
            for (const name of [
                ...(response.headers
                    .get('connection')
                    ?.split(',')
                    .map(name => name.trim())
                    .filter(Boolean) ?? []),
                'connection',
                'keep-alive',
                'proxy-authenticate',
                'proxy-authorization',
                'te',
                'trailer',
                'transfer-encoding',
                'upgrade',
                relayHeader,
            ])
                responseHeaders.delete(name)
            if (response.body === null)
                return new Response(null, { status: response.status, headers: responseHeaders })

            const sse =
                responseHeaders.get('content-type')?.startsWith('text/event-stream') === true
            if (sse) keepResponseAliveBeyondIdleTimeout(request)
            // Bun aborts the request signal after returning a streamed response. From
            // here the outbound stream's cancel hook owns the upstream connection.
            request.signal.removeEventListener('abort', clientAbort)
            const reader = response.body.getReader()
            if (sse) clearTimeout(timer)
            const body = new ReadableStream<Uint8Array>(
                {
                    async pull(controller) {
                        if (sse) deadline(streamIdleTimeoutMs)
                        try {
                            const chunk = await reader.read()
                            if (sse) clearTimeout(timer)
                            if (chunk.done) {
                                cleanup()
                                controller.close()
                            } else {
                                controller.enqueue(chunk.value)
                            }
                        } catch (error) {
                            if (!abort.signal.aborted || abort.signal.reason === timeoutError)
                                lastError = 'relay'
                            cleanup()
                            controller.error(error)
                        }
                    },
                    cancel() {
                        cleanup()
                        abort.abort()
                        return reader.cancel().catch(() => {})
                    },
                },
                { highWaterMark: 0 }
            )
            streaming = true
            return new Response(body, { status: response.status, headers: responseHeaders })
        } catch {
            abort.abort()
            if (!request.signal.aborted) lastError = 'relay'
            return assistantUnavailable('leader_unreachable', statusRequest)
        } finally {
            if (!streaming) cleanup()
        }
    }

    return {
        intercept(request: Request): Response | Promise<Response> | undefined {
            const { pathname, search } = new URL(request.url)
            if (!isAssistantRoot(pathname) && !pathname.startsWith('/api/assistant/')) return
            // Every server can serve shared database reads with sessions or API keys.
            if (sharedAssistantPath.test(pathname)) return
            const path = pathname + search
            const statusRequest = request.method === 'GET' && isAssistantRoot(pathname)
            const forwarded = request.headers.get(relayHeader)
            const mode = forwarded === null ? undefined : verify(request, path, forwarded)
            if (mode === null) {
                const rejection = assistantUnauthorized()
                rejection.headers.set(relayHeader, 'rejected')
                return rejection
            }
            if (mode === 'probe') {
                if (!options.isLeader()) return assistantUnavailable('handover', statusRequest)
                return Response.json(options.state(), { headers: { 'cache-control': 'no-store' } })
            }
            // The local routes authenticate requests they can serve themselves.
            if (!options.configured()) return
            const localState = options.isLeader() ? options.state() : undefined
            if (localState?.ready) return

            return authenticateAndRelay()

            async function authenticateAndRelay() {
                const authorization = request.headers.get('authorization')
                const token =
                    authorization === null
                        ? request.headers.get('x-api-key')
                        : /^Bearer\s+(\S+)$/i.exec(authorization)?.[1]
                const key =
                    token && /^\/api\/assistant\/dots(?:\/|$)/.test(pathname)
                        ? await options.authenticateToken?.(token, {
                              recordUsage: false,
                              viaMcp:
                                  options.dispatchSecret !== undefined &&
                                  verifyMcpDispatchMarker(
                                      request.headers.get(mcpDispatchHeader),
                                      token,
                                      options.dispatchSecret
                                  ),
                          })
                        : null
                if (!key && (await assistantUserId(options.auth, request)) === null)
                    return assistantUnauthorized()
                if (localState !== undefined || mode === 'request')
                    return assistantUnavailable(localState?.reason ?? 'handover', statusRequest)
                return forward(
                    request,
                    path,
                    statusRequest,
                    pathname.replace(/\/$/, '') === '/api/assistant/stream'
                )
            }
        },

        async diagnostics() {
            if (options.isLeader()) return { ...options.state(), host: 'local' as const }
            let address: string | null = null
            try {
                const timeout = AbortSignal.timeout(discoveryTimeoutMs)
                address = await discover(timeout)
                if (address === null)
                    return {
                        ready: false,
                        reason: 'handover' as const,
                        lastError,
                        host: 'none' as const,
                    }
                const path = '/api/assistant'
                const headers = new Headers()
                sign('probe', 'GET', path, headers)
                const response = await fetcher(address + path, {
                    headers,
                    signal: timeout,
                    redirect: 'error',
                })
                if (!response.ok) {
                    void response.body?.cancel().catch(() => {})
                    throw new Error('Assistant leader probe failed')
                }
                const state = (await response.json()) as AssistantHostState
                if (typeof state?.ready !== 'boolean') throw new Error('Invalid Assistant state')
                const remoteError =
                    state.lastError && Object.hasOwn(assistantHostErrors, state.lastError)
                        ? state.lastError
                        : undefined
                return {
                    ready: state.ready,
                    reason: state.reason,
                    lastError: remoteError ?? lastError,
                    host: 'remote' as const,
                    address,
                }
            } catch {
                lastError = 'relay'
                return {
                    ready: false,
                    reason: 'leader_unreachable' as const,
                    lastError,
                    host: 'remote' as const,
                    address,
                }
            }
        },
    }
}

export type AssistantRelay = ReturnType<typeof createAssistantRelay>
