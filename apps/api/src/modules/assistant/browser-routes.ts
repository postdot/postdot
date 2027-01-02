import { createHash } from 'node:crypto'

import type { PostdotAuth } from '@postdot/auth'
import type { InstallationLabsSettingsStore } from '@postdot/db'
import { Elysia } from 'elysia'
import { websocket } from 'elysia/websocket'

import { requireLabsFeature } from '../labs/gate'
import type { ProjectBrowserAccessGate } from '../projects/browser-access'
import type { BrowserSessionQueue } from '../projects/browser-queue'
import { AssistantBrowserError, browserProfileName, type AssistantBrowser } from './browser'
import {
    BrowserStreamError,
    browserQueueMessage,
    createBrowserStreamHubs,
    type BrowserStreamViewerHandle,
} from './browser-stream'
import { assistantUnauthorized, assistantUserId } from './session'

const hidden = { detail: { hide: true } }
const studioCommands = new Set([
    'take',
    'heartbeat',
    'release',
    'resume',
    'screenshot',
    'open',
    'navigate',
    'back',
    'forward',
    'reload',
    'stop',
    'click',
    'type',
    'press',
    'scroll',
])

export function createAssistantBrowserRoutes(options: {
    auth: PostdotAuth
    browser?: AssistantBrowser
    enabled: () => boolean
    labsSettings: Pick<InstallationLabsSettingsStore, 'isEnabled'>
    origins: readonly string[]
    requiresTwoFactorSetup: (userId: string) => Promise<boolean>
    initializeAccess: (userId: string) => Promise<void>
    /**
     * Called after a live-view action that would submit, so the runtime can
     * anchor a later recorded publication to the page it reached.
     */
    onStudioSubmit?: (
        userId: string,
        projectId: string,
        profile: string,
        pageUrl: string | null
    ) => void | Promise<void>
    /**
     * Who may open the project browser (SPEC-022 PR 5). The same gate the
     * panel, the HTTP routes, MCP and the CLI ask, so the setting cannot admit
     * someone on one surface and refuse them on another. Without a gate the
     * socket stays closed.
     */
    browserAccess?: ProjectBrowserAccessGate
    /**
     * The browser start queue. A viewer waits in line instead of opening a
     * fifth session, and the stream carries the position, so the panel can say
     * `Starting the browser, position 2`.
     */
    queue?: BrowserSessionQueue
    /** Test seam for the stream hub clock and timeouts. */
    streamTimeouts?: {
        readonly attachTimeoutMs?: number
        readonly viewerAckTimeoutMs?: number
        readonly reauthorizeIntervalMs?: number
        /** How often a waiting viewer asks the queue for its new position. */
        readonly queuePollMs?: number
        /** How often a watching viewer touches its start slot. */
        readonly queueHeartbeatMs?: number
    }
    /** Aborted when the server starts shutting down, closing open browser sockets at once. */
    readonly shutdownSignal?: AbortSignal
}) {
    const configuredBrowser = options.browser
    const streamHubs =
        configuredBrowser?.resolveStreamTarget !== undefined
            ? createBrowserStreamHubs(
                  (projectId, profile, actorUserId) =>
                      configuredBrowser.resolveStreamTarget?.(projectId, profile, actorUserId) ??
                      Promise.reject(new Error('Browser stream is not configured')),
                  {
                      ...options.streamTimeouts,
                      probeSubmit: async (projectId, profile, input) => {
                          const result = await configuredBrowser(
                              projectId,
                              profile,
                              'studio',
                              'probeSubmit',
                              input
                          )
                          return { wouldSubmit: result.wouldSubmit }
                      },
                      onStudioSubmit: options.onStudioSubmit,
                  }
              )
            : null
    const pendingStreamJoins = new WeakMap<
        Request,
        {
            readonly userId: string
            readonly projectId: string
            readonly profile: string
            readonly locale?: string
        }
    >()
    const checkedStreamRequests = new WeakSet<Request>()
    const streamViewers = new Map<string, BrowserStreamViewerHandle>()

    const queuePollMs = options.streamTimeouts?.queuePollMs ?? 1_000
    const queueHeartbeatMs = options.streamTimeouts?.queueHeartbeatMs ?? 20_000
    const liveStreamSockets = new Set<string>()
    /** The start ticket each live socket holds, so use keeps its slot alive. */
    const streamTickets = new Map<string, string>()
    /** Viewers watching each ticket: the slot is released with the last one. */
    const ticketViewers = new Map<string, number>()
    const socketHeartbeats = new Map<string, ReturnType<typeof setInterval>>()

    options.shutdownSignal?.addEventListener(
        'abort',
        () => {
            try {
                streamHubs?.closeAll()
            } catch {
                // Best-effort teardown on shutdown; never abort the shutdown handler.
            }
        },
        { once: true }
    )

    function watchTicket(wsId: string, ticket: string) {
        streamTickets.set(wsId, ticket)
        ticketViewers.set(ticket, (ticketViewers.get(ticket) ?? 0) + 1)
        options.queue?.touch(ticket)
        const heartbeat = setInterval(() => options.queue?.touch(ticket), queueHeartbeatMs)
        heartbeat.unref?.()
        socketHeartbeats.set(wsId, heartbeat)
    }

    function unwatchTicket(wsId: string) {
        const heartbeat = socketHeartbeats.get(wsId)
        if (heartbeat !== undefined) {
            clearInterval(heartbeat)
            socketHeartbeats.delete(wsId)
        }
        const ticket = streamTickets.get(wsId)
        if (ticket === undefined) return
        streamTickets.delete(wsId)
        const remaining = (ticketViewers.get(ticket) ?? 1) - 1
        if (remaining > 0) {
            ticketViewers.set(ticket, remaining)
            return
        }
        ticketViewers.delete(ticket)
        options.queue?.release(ticket)
    }

    /**
     * Waits for a start slot, sending a queue frame at each change. Returns
     * undefined when no queue is configured, the ticket when one was taken,
     * and null when the caller was already told the server is busy.
     */
    async function reserveStartSlot(
        ws: {
            readonly id: string
            send: (data: string) => unknown
            close: (code?: number, reason?: string) => unknown
        },
        pending: { readonly userId: string; readonly projectId: string; readonly profile: string }
    ): Promise<string | undefined | null> {
        const queue = options.queue
        if (queue === undefined) return undefined
        // A session another viewer already started holds its slot: this
        // viewer joins it instead of taking a second one.
        const existingTicket = queue.liveTicketFor(pending.projectId, pending.profile)
        if (existingTicket !== undefined) {
            queue.touch(existingTicket)
            ws.send(
                browserQueueMessage({
                    state: 'ready',
                    position: 0,
                    waiting: queue.snapshot().waiting,
                    maxWaitMs: queue.snapshot().maxWaitMs,
                    waitMsRemaining: queue.snapshot().maxWaitMs,
                    ticket: existingTicket,
                })
            )
            return existingTicket
        }
        const reserved = queue.request({
            projectId: pending.projectId,
            userId: pending.userId,
            profile: pending.profile,
        })
        ws.send(browserQueueMessage(reserved))
        if (reserved.state === 'busy') {
            ws.close(1013, 'browser busy')
            return null
        }
        if (reserved.ticket === undefined) return undefined
        const ticket = reserved.ticket
        while (reserved.state === 'queued') {
            if (options.shutdownSignal?.aborted) {
                queue.release(ticket)
                ws.close(1001, 'server shutting down')
                return null
            }
            await new Promise<void>(resolve => {
                const onShutdown = () => {
                    clearTimeout(timer)
                    resolve()
                }
                const timer = setTimeout(() => {
                    options.shutdownSignal?.removeEventListener('abort', onShutdown)
                    resolve()
                }, queuePollMs)
                timer.unref?.()
                options.shutdownSignal?.addEventListener('abort', onShutdown, { once: true })
            })
            if (options.shutdownSignal?.aborted || !liveStreamSockets.has(ws.id)) {
                queue.release(ticket)
                if (options.shutdownSignal?.aborted) ws.close(1001, 'server shutting down')
                return null
            }
            const status = queue.status(ticket)
            if (status === null) {
                ws.send(
                    browserQueueMessage({
                        state: 'busy',
                        position: 0,
                        waiting: 0,
                        maxWaitMs: reserved.maxWaitMs,
                        waitMsRemaining: 0,
                    })
                )
                ws.close(1013, 'browser busy')
                return null
            }
            ws.send(
                browserQueueMessage({
                    ...status,
                    state: status.state === 'live' ? 'ready' : status.state,
                })
            )
            if (status.state === 'busy') {
                ws.close(1013, 'browser busy')
                return null
            }
            if (status.state === 'ready' || status.state === 'live') return ticket
        }
        return ticket
    }

    return new Elysia({ name: 'postdot-assistant-browser' })
        .use(websocket())
        .post('/api/assistant/browser', hidden, async ({ request }) => {
            const userId = await assistantUserId(options.auth, request)
            if (userId === null) return assistantUnauthorized()
            if (await options.requiresTwoFactorSetup(userId)) {
                return new Response(null, { status: 403 })
            }
            const blocked = await requireLabsFeature(options.labsSettings, 'assistant-browser')
            if (blocked !== null) {
                return Response.json(blocked, {
                    status: 403,
                    headers: { 'cache-control': 'no-store' },
                })
            }
            if (!options.browser || !options.enabled()) return new Response(null, { status: 404 })
            const origin = request.headers.get('origin')
            if (!origin || !options.origins.includes(origin)) {
                return new Response(null, { status: 403 })
            }
            if (!request.headers.get('content-type')?.startsWith('application/json')) {
                return new Response(null, { status: 415 })
            }
            const input: unknown = await request.json().catch(() => null)
            if (typeof input !== 'object' || input === null || Array.isArray(input)) {
                return new Response(null, { status: 400 })
            }
            const { profile, projectId, action, clientId, ...args } = input as Record<
                string,
                unknown
            >
            if (
                typeof profile !== 'string' ||
                typeof projectId !== 'string' ||
                !/^[A-Za-z0-9_-]{1,100}$/.test(projectId) ||
                typeof action !== 'string' ||
                !studioCommands.has(action)
            ) {
                return new Response(null, { status: 400 })
            }
            // The session belongs to the project (SPEC-022 PR 2): a person
            // without an editor role there gets the same hidden not-found as
            // any inaccessible resource, never another project's cookies.
            if (
                !options.browserAccess ||
                !(await options.browserAccess.canAccess(projectId, userId))
            ) {
                return new Response(null, { status: 404 })
            }
            // Control belongs to one Studio tab. The tab names itself, and the name is bound to
            // the signed-in person here: whoever repeats a name is handed its control back.
            if (typeof clientId === 'string' && clientId.length > 0) {
                args.clientId = `still-${createHash('sha256').update(`${userId}\n${clientId}`).digest('hex')}`
            }
            // Only pointer coordinates are accepted from the live display.
            delete args.selector
            try {
                if (action === 'take') await options.initializeAccess(userId)
                // Best effort: learn whether this live-view action submits,
                // so the page it reaches can anchor a recorded publication.
                // The person is driving, so a failed probe never blocks it.
                let studioWouldSubmit = false
                if (action === 'click' || action === 'press' || action === 'type') {
                    try {
                        const probeInput =
                            action === 'press'
                                ? { key: args.key }
                                : action === 'type'
                                  ? typeof args.text === 'string' && args.text.includes('\n')
                                      ? { key: 'Enter' }
                                      : undefined
                                  : { x: args.x, y: args.y }
                        if (probeInput !== undefined) {
                            const probe = await options.browser(
                                projectId,
                                profile,
                                'studio',
                                'probeSubmit',
                                probeInput,
                                { actorUserId: userId }
                            )
                            studioWouldSubmit = probe.wouldSubmit === true
                        }
                    } catch {
                        // The live-view action still runs below.
                    }
                }
                const result = await options.browser(projectId, profile, 'studio', action, args, {
                    actorUserId: userId,
                })
                if (studioWouldSubmit) {
                    try {
                        await options.onStudioSubmit?.(
                            userId,
                            projectId,
                            profile,
                            typeof result.url === 'string' ? result.url : null
                        )
                    } catch {
                        // Anchoring is best effort; the action already happened.
                    }
                }
                return Response.json(result, { headers: { 'cache-control': 'no-store' } })
            } catch (error) {
                if (!(error instanceof AssistantBrowserError)) throw error
                return Response.json(
                    {
                        error: error.message,
                        ...(error.code ? { code: error.code } : {}),
                    },
                    { status: error.status }
                )
            }
        })
        .ws('/api/projects/:projectId/browser/stream', {
            detail: { hide: true },
            maxPayloadLength: 128 * 1024,
            idleTimeout: 255,
            async beforeHandle({ request, params, query }) {
                // The framework also runs this hook for each socket message;
                // the upgrade was already authorized, so do not recheck.
                if (checkedStreamRequests.has(request)) return
                const userId = await assistantUserId(options.auth, request)
                if (userId === null) return assistantUnauthorized()
                if (await options.requiresTwoFactorSetup(userId)) {
                    return new Response(null, { status: 403 })
                }
                const blocked = await requireLabsFeature(options.labsSettings, 'assistant-browser')
                if (blocked !== null) {
                    return Response.json(blocked, {
                        status: 403,
                        headers: { 'cache-control': 'no-store' },
                    })
                }
                if (!options.browser || !options.enabled() || !streamHubs) {
                    return new Response(null, { status: 404 })
                }
                const origin = request.headers.get('origin')
                if (!origin || !options.origins.includes(origin)) {
                    return new Response(null, { status: 403 })
                }
                const profile = query?.profile ?? 'default'
                if (!browserProfileName.test(profile)) {
                    return new Response(null, { status: 400 })
                }
                if (
                    !options.browserAccess ||
                    !(await options.browserAccess.canAccess(params.projectId, userId))
                ) {
                    return new Response(null, { status: 404 })
                }
                // The viewer's Studio locale presents the browser in their
                // language (SPEC-022). Only known locale shapes pass; the
                // sidecar normalizes and validates again.
                const locale =
                    typeof query?.locale === 'string' &&
                    /^[a-z]{2}(-[A-Za-z]{2})?$/.test(query.locale)
                        ? query.locale
                        : undefined
                pendingStreamJoins.set(request, {
                    userId,
                    projectId: params.projectId,
                    profile,
                    ...(locale ? { locale } : {}),
                })
                checkedStreamRequests.add(request)
            },
            async open(ws) {
                liveStreamSockets.add(ws.id)
                const pending = pendingStreamJoins.get(ws.request)
                pendingStreamJoins.delete(ws.request)
                if (!pending || !streamHubs) {
                    ws.close(1008, 'unauthorized')
                    return
                }
                // The viewer is starting a browser, so it takes a place in the
                // queue. The position travels ahead of any frame, which is what
                // the panel turns into `Starting the browser, position 2`.
                const ticket = await reserveStartSlot(ws, pending)
                if (ticket === null) return
                try {
                    const viewer = await streamHubs.join({
                        projectId: pending.projectId,
                        actorUserId: pending.userId,
                        profile: pending.profile,
                        ...(pending.locale ? { locale: pending.locale } : {}),
                        reauthorize: async () => {
                            if (
                                (await assistantUserId(options.auth, ws.request)) !== pending.userId
                            ) {
                                return false
                            }
                            if (await options.requiresTwoFactorSetup(pending.userId)) {
                                return false
                            }
                            if (
                                (await requireLabsFeature(
                                    options.labsSettings,
                                    'assistant-browser'
                                )) !== null
                            ) {
                                return false
                            }
                            // Re-checked on every state-changing message, so an
                            // owner narrowing access to owners only mid-session
                            // ends the stream at once.
                            return (
                                (await options.browserAccess?.canAccess(
                                    pending.projectId,
                                    pending.userId
                                )) ?? false
                            )
                        },
                        bufferedAmount: () => {
                            const raw = (
                                ws as unknown as {
                                    raw?: { bufferedAmount?: number }
                                    bufferedAmount?: number
                                }
                            ).raw
                            return raw?.bufferedAmount ?? 0
                        },
                        sendText: text => {
                            ws.send(text)
                        },
                        sendBinary: data => {
                            ws.send(data)
                        },
                        close: (code, reason) => {
                            ws.close(code, reason)
                        },
                    })
                    streamViewers.set(ws.id, viewer)
                    if (ticket !== undefined) {
                        options.queue?.claim(ticket)
                        watchTicket(ws.id, ticket)
                    }
                } catch (error) {
                    // Only a ticket this join reserved is given back; a reused
                    // live session keeps its slot for its other viewers.
                    if (ticket !== undefined && options.queue?.status(ticket)?.state === 'ready') {
                        options.queue.release(ticket)
                    }
                    const code = error instanceof BrowserStreamError ? error.code : undefined
                    const message =
                        error instanceof BrowserStreamError
                            ? error.message
                            : 'The browser is unavailable'
                    ws.send(
                        JSON.stringify({
                            type: 'error',
                            ...(code ? { code } : {}),
                            message,
                        })
                    )
                    ws.close(1011, 'stream unavailable')
                }
            },
            async message(ws, message) {
                const viewer = streamViewers.get(ws.id)
                if (!viewer || !streamHubs) return
                const ticket = streamTickets.get(ws.id)
                if (ticket !== undefined) options.queue?.touch(ticket)
                await streamHubs.handleViewerMessage(viewer, message)
            },
            close(ws) {
                liveStreamSockets.delete(ws.id)
                unwatchTicket(ws.id)
                const viewer = streamViewers.get(ws.id)
                streamViewers.delete(ws.id)
                if (viewer && streamHubs) streamHubs.leave(viewer)
            },
        })
}
