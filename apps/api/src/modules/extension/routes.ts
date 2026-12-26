import { Type } from 'typebox'

import type { AuthenticatedElysia } from '../../plugins/auth'
import { errorResponse } from '../projects/models'
import { studioFrameCookieName, type StudioFrames } from './studio-frame'

/** Between the browser extension and its server only: not part of the public API. */
const detail = { hide: true }

const onlyExtension = {
    error: { code: 'forbidden', message: 'Only a connected browser extension can show Studio' },
} as const
const ended = {
    error: { code: 'studio_frame_ended', message: 'Open Postdot again from the extension' },
} as const

export interface ExtensionRoutesOptions {
    readonly frames: StudioFrames
    /** Where Studio is served; this server when absent. */
    readonly studioUrl?: string
    /** Whether people reach this server over HTTPS. */
    readonly secure: boolean
}

export function registerExtensionRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    { frames, studioUrl, secure }: ExtensionRoutesOptions
) {
    return app
        .post(
            '/api/extension/studio-frame',
            {
                auth: true,
                body: Type.Object({ origin: Type.String({ maxLength: 100 }) }),
                response: {
                    201: Type.Object({ ticket: Type.String() }),
                    401: errorResponse,
                    403: errorResponse,
                },
                detail,
            },
            async ({ apiKeyId, body, status }) => {
                const ticket =
                    apiKeyId === undefined ? null : await frames.ticket(apiKeyId, body.origin)
                return ticket === null ? status(403, onlyExtension) : status(201, { ticket })
            }
        )
        .get(
            '/api/extension/studio',
            {
                query: Type.Object({ ticket: Type.String({ maxLength: 1_000 }) }),
                detail,
            },
            async ({ query, request, status }) => {
                const opened = await frames.open(query.ticket, request)
                if (opened === null) return status(410, ended)
                const start =
                    opened.projectId === undefined
                        ? ''
                        : `?extensionProject=${encodeURIComponent(opened.projectId)}`
                return new Response(null, {
                    status: 303,
                    headers: {
                        // Never an address of the caller's choosing.
                        location: `${studioUrl ?? ''}/dashboard${start}`,
                        'cache-control': 'no-store',
                        'referrer-policy': 'no-referrer',
                        'set-cookie': `${studioFrameCookieName}=${opened.cookie}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${opened.maxAge}${secure ? '; Secure' : ''}`,
                    },
                })
            }
        )
        .get(
            // Studio asks who holds it, so it talks to that extension alone.
            '/api/extension/studio-frame',
            {
                response: {
                    200: Type.Object({ origin: Type.Union([Type.String(), Type.Null()]) }),
                },
                detail,
            },
            async ({ request }) => ({ origin: await frames.originOf(request) })
        )
}
