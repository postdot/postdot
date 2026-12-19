import type { AccessStore, AnalyticsStore } from '@postdot/db'

import { analyticsQuery, projectAnalyticsSchema } from './analytics-models'
import { canAccessProjectRole } from './authorization'
import { errorResponse, projectParams } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

export function registerAnalyticsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    analytics: AnalyticsStore,
    manualStore: ManualStore,
    access: AccessStore
) {
    return app.get(
        '/api/projects/:projectId/analytics',
        {
            auth: true,
            params: projectParams,
            query: analyticsQuery,
            response: {
                200: projectAnalyticsSchema,
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                422: errorResponse,
            },
            detail: {
                operationId: 'getProjectAnalytics',
                summary: 'Read provider-neutral publication analytics',
                tags: ['Analytics'],
            },
        },
        async ({ authMethod, params, query, status, user }) => {
            if (query.campaignId !== undefined) {
                // Campaign filtering is marketing surface: while the mode is
                // off a direct API call must not filter by it either.
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'viewer',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const marketing = await manualStore.getProjectMarketing(params.projectId)
                if (marketing !== null && !marketing.enabled) {
                    return status(422, {
                        error: {
                            code: 'invalid_input',
                            message:
                                'Marketing tools are off for this project, so campaign filtering is unavailable',
                        },
                    })
                }
            }
            const result = await analytics.getProjectAnalytics({
                projectId: params.projectId,
                subjectId: user.id,
                days: query.days,
                from: query.from,
                to: query.to,
                channelId: query.channelId,
                provider: query.provider,
                deliveryMode: query.deliveryMode,
                campaignId: query.campaignId,
            })
            return result === null
                ? status(404, { error: { code: 'not_found', message: 'Project not found' } })
                : result
        }
    )
}
