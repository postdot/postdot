import type { AccessStore, ProviderAnalyticsStore } from '@postdot/db'
import { Type } from 'typebox'

import {
    canAccessProjectRole,
    canReadProject,
    forbiddenProjectMutation,
} from '../modules/projects/authorization'
import { errorResponse, projectParams } from '../modules/projects/models'
import {
    providerAnalyticsLatestQuery,
    providerAnalyticsObservationPageSchema,
    providerAnalyticsQuery,
} from '../modules/projects/provider-analytics-models'
import { providerAnalyticsObservationSchema } from '../modules/projects/provider-analytics-models'
import type { AuthenticatedElysia } from '../modules/projects/types'
import type { CollectConnectedAnalytics } from './connected-analytics'
export function registerConnectedAnalyticsRoutes<
    const Routes extends Record<string, unknown>,
    const Id extends string,
>(
    app: AuthenticatedElysia<Routes>,
    providerAnalytics: ProviderAnalyticsStore,
    access: AccessStore,
    provider: Id,
    name: string,
    operationName: string,
    collect: CollectConnectedAnalytics
) {
    const path = `/api/projects/:projectId/analytics/provider/${provider}` as const
    const collectionBody = Type.Object({
        channelId: Type.String({ minLength: 1 }),
        publicationId: Type.Optional(Type.String({ minLength: 1 })),
    })
    const collectionSchema = Type.Unsafe<
        NonNullable<Awaited<ReturnType<CollectConnectedAnalytics>>>
    >(
        Type.Object({
            contractVersion: Type.Integer({ minimum: 1 }),
            projectId: Type.String({ minLength: 1 }),
            provider: Type.String(),
            fetchedAt: Type.Integer({ minimum: 0 }),
            inserted: Type.Integer({ minimum: 0 }),
            duplicates: Type.Integer({ minimum: 0 }),
            observations: Type.Array(providerAnalyticsObservationSchema),
        })
    )
    return app
        .get(
            path,
            {
                auth: true,
                params: projectParams,
                query: providerAnalyticsQuery,
                response: {
                    200: providerAnalyticsObservationPageSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: `get${operationName}ProviderAnalytics`,
                    summary: `Read persisted ${name} provider observations`,
                    tags: ['Provider Analytics'],
                },
            },
            async ({ params, query, status, user, apiKeyProjectIds }) => {
                if (
                    !(await canReadProject({
                        access,
                        apiKeyProjectIds,
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const result = await providerAnalytics.listObservations({
                    projectId: params.projectId,
                    subjectId: user.id,
                    provider,
                    subjectType: query.subjectType,
                    providerSubjectId: query.providerSubjectId,
                    postdotEntityId: query.postdotEntityId,
                    limit: query.limit,
                    metricName: query.metricName,
                    postdotEntityType: query.postdotEntityType,
                    cursor: query.cursor,
                    from: query.from,
                    to: query.to,
                })
                return result === null
                    ? status(404, { error: { code: 'not_found', message: 'Project not found' } })
                    : result
            }
        )
        .get(
            `${path}/latest`,
            {
                auth: true,
                params: projectParams,
                query: providerAnalyticsLatestQuery,
                response: {
                    200: providerAnalyticsObservationPageSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: `getLatest${operationName}ProviderAnalytics`,
                    summary: `Read the latest persisted ${name} observation per publication metric`,
                    tags: ['Provider Analytics'],
                },
            },
            async ({ params, query, status, user, apiKeyProjectIds }) => {
                if (
                    !(await canReadProject({
                        access,
                        apiKeyProjectIds,
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const result = await providerAnalytics.listLatestContentObservations({
                    projectId: params.projectId,
                    subjectId: user.id,
                    provider,
                    publicationIds: query.publicationIds,
                })
                return result === null
                    ? status(404, { error: { code: 'not_found', message: 'Project not found' } })
                    : result
            }
        )
        .post(
            `${path}/collect`,
            {
                auth: true,
                params: projectParams,
                body: collectionBody,
                response: {
                    200: collectionSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: `collect${operationName}ProviderAnalytics`,
                    summary: `Collect a bounded ${name} post or account insights snapshot`,
                    tags: ['Provider Analytics'],
                },
            },
            async ({ authMethod, body, params, status, user, apiKeyProjectIds }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        apiKeyProjectIds,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const result = await collect({
                    projectId: params.projectId,
                    subjectId: user.id,
                    channelId: body.channelId,
                    publicationId: body.publicationId,
                })
                return result === null
                    ? status(404, {
                          error: { code: 'not_found', message: 'Channel or publication not found' },
                      })
                    : result
            }
        )
}
