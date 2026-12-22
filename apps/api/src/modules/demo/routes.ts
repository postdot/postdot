import type { PostdotAuth } from '@postdot/auth'
import { Elysia } from 'elysia'
import { Type } from 'typebox'

import { FixedWindowRateLimiter, rateLimitKey } from '../rate-limit'
import { DemoWorkspaceNotFoundError, type DemoService } from './demo-service'

const errorResponse = Type.Object({
    error: Type.Object({
        code: Type.String({ minLength: 1 }),
        message: Type.String({ minLength: 1 }),
    }),
})

const demoSessionResponse = Type.Object({
    demoMode: Type.Literal(true),
    workspace: Type.Object({
        id: Type.String({ minLength: 1 }),
        name: Type.String({ minLength: 1 }),
        slug: Type.String({ minLength: 1 }),
    }),
    projectId: Type.String({ minLength: 1 }),
    expiresAt: Type.Integer({ minimum: 0 }),
})

export interface DemoRoutesOptions {
    readonly service: DemoService | undefined
    readonly auth: PostdotAuth
    /** Anonymous session creations allowed per client IP per window. */
    readonly sessionRateLimit?: { readonly limit: number; readonly windowMs: number }
    readonly now?: () => number
}

/**
 * `POST /api/demo/session` and `POST /api/demo/reset`.
 *
 * Always mounted so Elysia's sealed AOT binary compiles both handlers even when
 * the container is built with `POSTDOT_DEMO_MODE=false`. When demo mode is off
 * (`service === undefined`), both paths answer 404.
 */
export function createDemoRoutes(options: DemoRoutesOptions) {
    const { service, auth } = options
    const now = options.now ?? Date.now
    const rateLimit = options.sessionRateLimit ?? { limit: 10, windowMs: 60_000 }
    const limiter = new FixedWindowRateLimiter(rateLimit.limit, rateLimit.windowMs)

    return new Elysia({ name: 'postdot-demo' })
        .post(
            '/api/demo/session',
            {
                response: {
                    201: demoSessionResponse,
                    404: errorResponse,
                    429: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    hide: true,
                    operationId: 'createDemoSession',
                    summary: 'Enter an ephemeral isolated demo workspace',
                    tags: ['System'],
                    security: [],
                },
            },
            async ({ request, set, status }) => {
                if (service === undefined) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Not found' },
                    })
                }
                if (!limiter.allow(rateLimitKey(request, 'demo-session'), now())) {
                    return status(429, {
                        error: {
                            code: 'rate_limited',
                            message: 'Too many demo sessions were requested. Try again shortly.',
                        },
                    })
                }
                try {
                    const session = await service.createSession()
                    if (session.setCookies.length > 0) {
                        set.headers['set-cookie'] = [...session.setCookies]
                    }
                    return status(201, {
                        demoMode: true as const,
                        workspace: {
                            id: session.workspace.id,
                            name: session.workspace.name,
                            slug: session.workspace.slug,
                        },
                        projectId: session.projectId,
                        expiresAt: session.expiresAt,
                    })
                } catch (error) {
                    console.error('[postdot-demo] session creation failed', error)
                    return status(503, {
                        error: {
                            code: 'demo_unavailable',
                            message: 'The demo workspace could not be created',
                        },
                    })
                }
            }
        )
        .post(
            '/api/demo/reset',
            {
                response: {
                    200: Type.Omit(demoSessionResponse, ['workspace']),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    hide: true,
                    operationId: 'resetDemoWorkspace',
                    summary: 'Wipe and re-seed the current demo workspace',
                    tags: ['System'],
                },
            },
            async ({ request, status }) => {
                if (service === undefined) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Not found' },
                    })
                }
                const session = await auth.api.getSession({ headers: request.headers })
                if (session === null) {
                    return status(401, {
                        error: { code: 'unauthenticated', message: 'Sign in is required' },
                    })
                }
                try {
                    const result = await service.resetWorkspace(
                        session.user.id,
                        request.headers.get('cookie') ?? ''
                    )
                    return {
                        demoMode: true as const,
                        projectId: result.projectId,
                        expiresAt: result.expiresAt,
                    }
                } catch (error) {
                    if (error instanceof DemoWorkspaceNotFoundError) {
                        return status(403, {
                            error: {
                                code: 'not_demo_workspace',
                                message: 'This account does not belong to a demo workspace',
                            },
                        })
                    }
                    console.error('[postdot-demo] workspace reset failed', error)
                    return status(503, {
                        error: {
                            code: 'demo_reset_failed',
                            message: 'The demo workspace could not be reset',
                        },
                    })
                }
            }
        )
}
