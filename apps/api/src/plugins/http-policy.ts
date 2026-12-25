import { Elysia } from 'elysia'

import { inheritServingRequest } from '../serving'

/** Baseline protections on every response this installation serves. */
export const securityHeaders = {
    'referrer-policy': 'strict-origin-when-cross-origin',
    'permissions-policy': 'camera=(self), microphone=(self), geolocation=(), payment=(), usb=()',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'DENY',
} as const

/** Instance-wide transport behavior, including mounted handlers and static assets. */
export function createHttpPolicy(dispatch: (request: Request) => Promise<Response>) {
    return new Elysia({ name: 'postdot-http-policy' })
        .headers({ 'x-robots-tag': 'noindex, nofollow', ...securityHeaders })
        .onRequest(async ({ request, set }) => {
            set.headers['x-robots-tag'] = 'noindex, nofollow'
            for (const [name, value] of Object.entries(securityHeaders)) set.headers[name] = value
            if (request.method !== 'HEAD') return

            // Reuse GET routing and authorization without buffering files or streams.
            const response = await dispatch(
                inheritServingRequest(request, new Request(request, { method: 'GET' }))
            )
            void response.body?.cancel().catch(() => {})
            return new Response(null, {
                status: response.status,
                statusText: response.statusText,
                headers: response.headers,
            })
        })
        .get(
            '/robots.txt',
            // A links page answers for itself: each says whether it may be listed.
            () =>
                new Response('User-agent: *\nDisallow: /\nAllow: /l/\n', {
                    headers: { 'content-type': 'text/plain; charset=utf-8' },
                })
        )
        .as('global')
}
