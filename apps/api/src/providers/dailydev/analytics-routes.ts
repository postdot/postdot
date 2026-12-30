import type { AccessStore, ProviderAnalyticsStore } from '@postdot/db'

import {
    canAccessProjectRole,
    canReadProject,
    forbiddenProjectMutation,
} from '../../modules/projects/authorization'
import { errorResponse, projectParams } from '../../modules/projects/models'
import {
    providerAnalyticsLatestQuery,
    providerAnalyticsObservationPageSchema,
    providerAnalyticsQuery,
} from '../../modules/projects/provider-analytics-models'
import type { AuthenticatedElysia } from '../../modules/projects/types'
import type { DailydevAnalyticsService } from './analytics'
import {
    dailydevAnalyticsCollectionBody,
    dailydevAnalyticsCollectionResponseSchema,
} from './analytics-models'

export function registerDailydevAnalyticsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    providerAnalytics: ProviderAnalyticsStore,
    dailydevAnalytics: DailydevAnalyticsService,
    access: AccessStore
) {
    return app
        .get(
            '/api/projects/:projectId/analytics/provider/dailydev',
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
                    operationId: 'getDailydevProviderAnalytics',
                    summary: 'Read persisted daily.dev provider observations',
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
                    provider: 'dailydev',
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
            '/api/projects/:projectId/analytics/provider/dailydev/latest',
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
                    operationId: 'getLatestDailydevProviderAnalytics',
                    summary:
                        'Read the latest persisted daily.dev observation per publication metric',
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
                    provider: 'dailydev',
                    publicationIds: query.publicationIds,
                })
                return result === null
                    ? status(404, { error: { code: 'not_found', message: 'Project not found' } })
                    : result
            }
        )
        .post(
            '/api/projects/:projectId/analytics/provider/dailydev/collect',
            {
                auth: true,
                params: projectParams,
                body: dailydevAnalyticsCollectionBody,
                response: {
                    200: dailydevAnalyticsCollectionResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'collectDailydevProviderAnalytics',
                    summary: 'Collect one bounded daily.dev publication snapshot',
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
                const result = await dailydevAnalytics.collect({
                    projectId: params.projectId,
                    subjectId: user.id,
                    channelId: body.channelId,
                    publicationId: body.publicationId,
                })
                return result === null
                    ? status(404, {
                          error: { code: 'not_found', message: 'Publication not found' },
                      })
                    : result
            }
        )
}
