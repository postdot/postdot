import {
    type ProviderApplicationConfiguration,
    providerApplicationOAuthModes,
    type ProviderApplicationProvider,
    type ProviderApplicationState,
    type AccessStore,
} from '@postdot/db'
import { Type } from 'typebox'

import type { AuthenticatedElysia } from '../../plugins/auth'
import {
    applicationCallbackFields,
    presentApplicationCallbacks,
} from '../../providers/application-presentation'
import { providerApplicationIds } from '../../providers/registry'
import type { PublisherRuntime } from './runtime'

const providerIdSchema = Type.Enum(providerApplicationIds)
const stateSchema = Type.Union([Type.Literal('active'), Type.Literal('disabled')])

const applicationSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    providerId: providerIdSchema,
    name: Type.String({ minLength: 1 }),
    clientId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    clientMetadataUrl: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    handleResolver: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    meteredReadsEnabled: Type.Boolean({
        description: 'Allow manual analytics and comment refreshes. X charges for API reads.',
    }),
    communityManagementEnabled: Type.Boolean({
        description:
            'Enable after the provider approves this application, then reconnect the channel.',
    }),
    memberFeedReadEnabled: Type.Boolean({
        description: 'Request the restricted member-feed read scope after the provider grants it.',
    }),
    quotePostsEnabled: Type.Boolean({
        description:
            'Native quote posts through this application. X grants quotes only on some API plans, so this is off until an operator on an eligible plan turns it on. Only X applications accept true.',
    }),
    oauthMode: Type.Union([
        Type.Literal(providerApplicationOAuthModes[0]),
        Type.Literal(providerApplicationOAuthModes[1]),
        Type.Null(),
    ]),
    state: stateSchema,
    isDefault: Type.Boolean(),
    createdByUserId: Type.String({ minLength: 1 }),
    hasClientSecret: Type.Boolean(),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

const applicationBody = Type.Object({
    providerId: providerIdSchema,
    name: Type.String({ minLength: 1, maxLength: 200 }),
    clientId: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
    clientMetadataUrl: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
    handleResolver: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
    clientSecret: Type.Optional(Type.Union([Type.String({ minLength: 1 }), Type.Null()])),
    meteredReadsEnabled: Type.Optional(
        Type.Boolean({
            description: 'Allow manual analytics and comment refreshes. X charges for API reads.',
        })
    ),
    communityManagementEnabled: Type.Optional(
        Type.Boolean({
            description:
                'Enable after the provider approves this application, then reconnect the channel.',
        })
    ),
    memberFeedReadEnabled: Type.Optional(
        Type.Boolean({
            description:
                'Request the restricted member-feed read scope after the provider grants it.',
        })
    ),
    quotePostsEnabled: Type.Optional(
        Type.Boolean({
            description:
                'Native quote posts through this application. X grants quotes only on some API plans, so this is off until an operator on an eligible plan turns it on. Only X applications accept true.',
        })
    ),
    state: Type.Optional(stateSchema),
    isDefault: Type.Optional(Type.Boolean()),
})

const updateBody = Type.Partial(
    Type.Object({
        name: Type.String({ minLength: 1, maxLength: 200 }),
        clientId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
        clientMetadataUrl: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
        handleResolver: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
        clientSecret: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
        meteredReadsEnabled: Type.Boolean({
            description: 'Allow manual analytics and comment refreshes. X charges for API reads.',
        }),
        communityManagementEnabled: Type.Boolean({
            description:
                'Enable after the provider approves this application, then reconnect the channel.',
        }),
        memberFeedReadEnabled: Type.Boolean({
            description:
                'Request the restricted member-feed read scope after the provider grants it.',
        }),
        quotePostsEnabled: Type.Boolean({
            description:
                'Native quote posts through this application. X grants quotes only on some API plans, so this is off until an operator on an eligible plan turns it on. Only X applications accept true.',
        }),
        state: stateSchema,
        isDefault: Type.Boolean(),
    })
)

const errorSchema = Type.Object({
    error: Type.Object({
        code: Type.String({ minLength: 1 }),
        message: Type.String({ minLength: 1 }),
    }),
})

const applicationListSchema = Type.Object({
    applications: Type.Array(applicationSchema),
    ...applicationCallbackFields,
})
const applicationResponseSchema = Type.Object({ application: applicationSchema })
const applicationUsageSchema = Type.Object({
    connectedChannelCount: Type.Integer({ minimum: 0 }),
    projectCount: Type.Integer({ minimum: 0 }),
    projectNames: Type.Array(Type.String({ minLength: 1 })),
})
const applicationUsageResponseSchema = Type.Object({ usage: applicationUsageSchema })

/**
 * Provider applications are instance-level configuration, not project data.
 * Only enabled instance administrators (session or instance:admin API key)
 * may manage these settings.
 */
export function registerProviderApplicationRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    publisher: PublisherRuntime,
    access: AccessStore
) {
    return app
        .get(
            '/api/settings/provider-applications',
            {
                auth: true,
                response: {
                    200: applicationListSchema,
                    401: errorSchema,
                    403: errorSchema,
                },
                detail: {
                    operationId: 'listProviderApplicationConfigurations',
                    summary: 'List runtime provider application configurations',
                    tags: ['Settings'],
                },
            },
            async ({ status, user }) => {
                if (!(await access.isInstanceAdmin(user.id))) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message:
                                'An instance administrator role is required to manage provider applications',
                        },
                    })
                }
                return {
                    applications:
                        await publisher.providerApplicationStore.listProviderApplicationConfigurations(),
                    ...presentApplicationCallbacks(publisher),
                }
            }
        )
        .post(
            '/api/settings/provider-applications',
            {
                auth: true,
                body: applicationBody,
                response: {
                    201: applicationResponseSchema,
                    400: errorSchema,
                    401: errorSchema,
                    403: errorSchema,
                    409: errorSchema,
                },
                detail: {
                    operationId: 'createProviderApplicationConfiguration',
                    summary: 'Create a runtime provider application configuration',
                    tags: ['Settings'],
                },
            },
            async ({ body, status, user }) => {
                if (!(await access.isInstanceAdmin(user.id))) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message:
                                'An instance administrator role is required to manage provider applications',
                        },
                    })
                }

                try {
                    const result =
                        await publisher.providerApplicationStore.createProviderApplication({
                            ...publisher.seedProviderApplicationSettings(
                                body.providerId,
                                body.clientId
                            ),
                            ...body,
                            createdByUserId: user.id,
                        })
                    if (result.kind === 'conflict') {
                        return status(409, {
                            error: {
                                code: 'conflict',
                                message:
                                    'Provider application configuration conflicts with existing data',
                            },
                        })
                    }
                    return status(201, { application: result.configuration })
                } catch (error) {
                    return status(400, {
                        error: {
                            code: 'invalid_provider_application',
                            message: safeConfigurationError(error),
                        },
                    })
                }
            }
        )
        .patch(
            '/api/settings/provider-applications/:applicationId',
            {
                auth: true,
                params: Type.Object({ applicationId: Type.String({ minLength: 1 }) }),
                body: updateBody,
                response: {
                    200: applicationResponseSchema,
                    400: errorSchema,
                    401: errorSchema,
                    403: errorSchema,
                    404: errorSchema,
                    409: errorSchema,
                },
                detail: {
                    operationId: 'updateProviderApplicationConfiguration',
                    summary: 'Update or disable a runtime provider application configuration',
                    tags: ['Settings'],
                },
            },
            async ({ body, params, status, user }) => {
                if (!(await access.isInstanceAdmin(user.id))) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message:
                                'An instance administrator role is required to manage provider applications',
                        },
                    })
                }

                try {
                    const result =
                        await publisher.providerApplicationStore.updateProviderApplication({
                            id: params.applicationId,
                            ...body,
                        })
                    if (result.kind === 'not_found') {
                        return status(404, {
                            error: {
                                code: 'not_found',
                                message: 'Provider application configuration not found',
                            },
                        })
                    }
                    if (result.kind === 'conflict') {
                        return status(409, {
                            error: {
                                code: 'conflict',
                                message:
                                    'Provider application configuration conflicts with existing data',
                            },
                        })
                    }
                    return { application: result.configuration }
                } catch (error) {
                    return status(400, {
                        error: {
                            code: 'invalid_provider_application',
                            message: safeConfigurationError(error),
                        },
                    })
                }
            }
        )
        .get(
            '/api/settings/provider-applications/:applicationId/usage',
            {
                auth: true,
                params: Type.Object({ applicationId: Type.String({ minLength: 1 }) }),
                response: {
                    200: applicationUsageResponseSchema,
                    401: errorSchema,
                    403: errorSchema,
                    404: errorSchema,
                },
                detail: {
                    operationId: 'getProviderApplicationUsage',
                    summary: 'Read connected channel usage for a runtime provider application',
                    tags: ['Settings'],
                },
            },
            async ({ params, status, user }) => {
                if (!(await access.isInstanceAdmin(user.id))) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message:
                                'An instance administrator role is required to manage provider applications',
                        },
                    })
                }
                const usage = await publisher.providerApplicationStore.getProviderApplicationUsage(
                    params.applicationId
                )
                if (usage === null) {
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Provider application configuration not found',
                        },
                    })
                }
                return {
                    usage: {
                        connectedChannelCount: usage.connectedChannelCount,
                        projectCount: usage.projectCount,
                        projectNames: [...usage.projectNames],
                    },
                }
            }
        )
}

function safeConfigurationError(error: unknown): string {
    if (!(error instanceof Error)) return 'Provider application configuration is invalid'
    const message = error.message.trim()
    if (message.length === 0 || message.length > 180) {
        return 'Provider application configuration is invalid'
    }
    if (/(?:ciphertext|nonce|encryption|secret value|token value)/i.test(message)) {
        return 'Provider application configuration is invalid'
    }
    return message
}

export type ProviderApplicationResponse = ProviderApplicationConfiguration
export type ProviderApplicationRouteProvider = ProviderApplicationProvider
export type ProviderApplicationRouteState = ProviderApplicationState
