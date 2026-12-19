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
import type { FacebookAnalyticsService } from './analytics'
import {
    facebookAnalyticsCollectionBody,
    facebookAnalyticsCollectionResponseSchema,
} from './analytics-models'

export function registerFacebookAnalyticsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    providerAnalytics: ProviderAnalyticsStore,
    facebookAnalytics: FacebookAnalyticsService,
    access: AccessStore
) {
    return app
        .get(
            '/api/projects/:projectId/analytics/provider/facebook',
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
                    operationId: 'getFacebookProviderAnalytics',
                    summary: 'Read persisted Facebook Page provider observations',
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
                    provider: 'facebook',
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
            '/api/projects/:projectId/analytics/provider/facebook/latest',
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
                    operationId: 'getLatestFacebookProviderAnalytics',
                    summary:
                        'Read the latest persisted Facebook Page observation per publication metric',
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
                    provider: 'facebook',
                    publicationIds: query.publicationIds,
                })
                return result === null
                    ? status(404, { error: { code: 'not_found', message: 'Project not found' } })
                    : result
            }
        )
        .post(
            '/api/projects/:projectId/analytics/provider/facebook/collect',
            {
                auth: true,
                params: projectParams,
                body: facebookAnalyticsCollectionBody,
                response: {
                    200: facebookAnalyticsCollectionResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'collectFacebookProviderAnalytics',
                    summary: 'Collect a bounded Facebook Page post or account insights snapshot',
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
                const result = await facebookAnalytics.collect({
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
