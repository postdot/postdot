import { Type } from 'typebox'

import { errorResponse } from '../../modules/projects/models'
import { publisherChannelsReturnPath } from '../../modules/projects/publisher-providers/publisher-redirect'
import type { PublisherRuntime } from '../../modules/publishers/runtime'
import { sessionSecurity, type AuthenticatedElysia } from '../../plugins/auth'
import type { ProviderConnectionRouteOptions } from '../routes'
import { createYouTubeConnectionFlow, YouTubeConnectionError } from './connection-flow'

export function registerYouTubePublisherRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    options: ProviderConnectionRouteOptions
) {
    const flow = createYouTubeConnectionFlow(publisher, options)
    return app
        .post(
            '/api/projects/:projectId/channels/:channelId/publisher/youtube/connect',
            {
                auth: true,
                params: Type.Object({
                    projectId: Type.String({ minLength: 1 }),
                    channelId: Type.String({ minLength: 1 }),
                }),
                body: Type.Optional(
                    Type.Object({
                        providerApplicationId: Type.Optional(Type.String({ minLength: 1 })),
                    })
                ),
                response: {
                    200: Type.Object({ url: Type.String() }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'startYouTubePublisherConnection',
                    summary: 'Start YouTube channel authorization',
                    tags: ['Channels'],
                    security: sessionSecurity,
                },
            },
            async ({ authMethod, params, body, set, status, user }) => {
                set.headers['cache-control'] = 'no-store'
                try {
                    return await flow.start(
                        { ...params, subjectId: user.id, authMethod },
                        publisherChannelsReturnPath(params.projectId, params.channelId),
                        body?.providerApplicationId
                    )
                } catch (error) {
                    if (!(error instanceof YouTubeConnectionError)) throw error
                    return status(error.status, {
                        error: { code: error.code, message: error.message },
                    })
                }
            }
        )
        .get(
            '/api/oauth/youtube/callback',
            {
                auth: true,
                detail: {
                    operationId: 'completeYouTubePublisherAuthorization',
                    summary: 'Complete YouTube channel authorization',
                    tags: ['Channels'],
                    security: sessionSecurity,
                },
            },
            async ({ authMethod, request, user }) => {
                let target = new URL('/dashboard', publisher.webOrigin)
                let outcome = 'invalid_callback'
                if (authMethod === 'session') {
                    try {
                        const parameters = new URL(request.url).searchParams
                        const callback = await flow.lookup(user.id, parameters)
                        target = new URL(callback.attempt.returnPath, publisher.webOrigin)
                        await flow.complete(callback, parameters)
                        outcome = 'connected'
                    } catch (error) {
                        if (error instanceof YouTubeConnectionError) outcome = error.code
                    }
                }
                target.searchParams.set('publisher', outcome)
                return new Response(null, {
                    status: 303,
                    headers: {
                        location: target.toString(),
                        'cache-control': 'no-store',
                        'referrer-policy': 'no-referrer',
                    },
                })
            }
        )
}
