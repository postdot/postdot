import type { PostdotAuth } from '@postdot/auth'
import type { AccessStore, InstallationLabsSettingsStore } from '@postdot/db'
import { Elysia } from 'elysia'
import { websocket } from 'elysia/websocket'

import { requireLabsFeature } from '../labs/gate'
import { AssistantBrowserError, browserProfileName, type AssistantBrowser } from './browser'
import {
    BrowserStreamError,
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
    'delete',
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
     * Live project access for the stream socket. Viewers need an editor
     * role; without a store the socket stays closed. API keys never open
     * the stream because the session check rejects credential headers.
     */
    access?: Pick<AccessStore, 'canAccessProject'>
    /** Test seam for the stream hub clock and timeouts. */
    streamTimeouts?: {
        readonly attachTimeoutMs?: number
        readonly viewerAckTimeoutMs?: number
        readonly reauthorizeIntervalMs?: number
    }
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
        { readonly userId: string; readonly projectId: string; readonly profile: string }
    >()
    const checkedStreamRequests = new WeakSet<Request>()
    const streamViewers = new Map<string, BrowserStreamViewerHandle>()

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
            const { profile, projectId, action, ...args } = input as Record<string, unknown>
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
                !options.access ||
                !(await options.access.canAccessProject(projectId, userId, 'editor'))
            ) {
                return new Response(null, { status: 404 })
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
                    !options.access ||
                    !(await options.access.canAccessProject(params.projectId, userId, 'editor'))
                ) {
                    return new Response(null, { status: 404 })
                }
                pendingStreamJoins.set(request, { userId, projectId: params.projectId, profile })
                checkedStreamRequests.add(request)
            },
            async open(ws) {
                const pending = pendingStreamJoins.get(ws.request)
                pendingStreamJoins.delete(ws.request)
                if (!pending || !streamHubs) {
                    ws.close(1008, 'unauthorized')
                    return
                }
                try {
                    const viewer = await streamHubs.join({
                        projectId: pending.projectId,
                        actorUserId: pending.userId,
                        profile: pending.profile,
                        reauthorize: async () => {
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
                            return (
                                (await options.access?.canAccessProject(
                                    pending.projectId,
                                    pending.userId,
                                    'editor'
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
                } catch (error) {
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
                await streamHubs.handleViewerMessage(viewer, message)
            },
            close(ws) {
                const viewer = streamViewers.get(ws.id)
                streamViewers.delete(ws.id)
                if (viewer && streamHubs) streamHubs.leave(viewer)
            },
        })
}
