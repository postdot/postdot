import { DomainInvariantError, type BestTimeMatrix } from '@postdot/core'
import type {
    AccessStore,
    AnalyticsInsightsStore,
    ProjectEngagementResult,
    AnalyticsCollectionSetting,
    AnalyticsSettingsStore,
    BestTimeStore,
    ChannelAnalyticsCollectionSetting,
    TopPublicationsResult,
    WorkspaceAnalyticsResult,
} from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import {
    providerMetricCatalog,
    type ProviderMetricAvailability,
} from '../../providers/analytics-metrics'
import { canReadProject } from './authorization'
import {
    errorResponse,
    parsePublicationTagFilter,
    projectParams,
    publicationCsvExportMaximumRows,
    publicationListQuery,
} from './models'
import { performanceCsvDocument } from './performance-export'
import type { ManualStore } from './types'
import type { AuthenticatedElysia } from './types'

const adminRequired = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

/** A period is either a day count or an explicit range, never both, the way analytics reads it. */
const periodQuery = {
    days: Type.Optional(Type.Integer({ minimum: 1, maximum: 366 })),
    from: Type.Optional(Type.Integer({ minimum: 0 })),
    to: Type.Optional(Type.Integer({ minimum: 0 })),
}

const dayMs = 24 * 60 * 60 * 1000

/**
 * The reach and follower metric names the provider catalog declares. The engagement read
 * takes them as arguments so the persistence layer stays free of provider knowledge.
 */
const reachMetrics = catalogMetricNames('publication', 'reach')
const followerMetrics = catalogMetricNames('account', 'followers')

function catalogMetricNames(
    subject: 'publication' | 'account',
    role: 'reach' | 'followers'
): string[] {
    const names = new Set<string>()
    for (const provider of providerMetricCatalog) {
        const metrics =
            subject === 'publication' ? provider.publicationMetrics : provider.accountMetrics
        for (const metric of metrics) {
            if (metric.role === role) names.add(metric.metricName)
        }
    }
    return [...names]
}

/**
 * The delivery read's period rules, stated once here: `days` never mixes with an
 * explicit range, each explicit bound may stand alone, the end may not be in the
 * future, and no window runs inverted or longer than 366 days.
 */
function resolvePeriod(
    query: { readonly days?: number; readonly from?: number; readonly to?: number },
    now: number
): { from: number; to: number } {
    if (query.days !== undefined && (query.from !== undefined || query.to !== undefined)) {
        throw new DomainInvariantError(
            'invalid_time',
            'analytics days must be between 1 and 366 and cannot be combined with from or to'
        )
    }
    const to = query.to ?? now
    if (to > now) {
        throw new DomainInvariantError(
            'invalid_time',
            'analytics to must not be later than the observed time'
        )
    }
    const from = query.from ?? Math.max(0, to - (query.days ?? 30) * dayMs)
    if (to < from) {
        throw new DomainInvariantError(
            'invalid_time',
            'analytics to must not precede analytics from'
        )
    }
    if (to - from > 366 * dayMs) {
        throw new DomainInvariantError(
            'invalid_time',
            'analytics range must not be longer than 366 days'
        )
    }
    return { from, to }
}

const signalSchema = Type.Object({
    label: Type.Union([
        Type.Literal('interactions'),
        Type.Literal('likes'),
        Type.Literal('comments'),
        Type.Literal('shares'),
        Type.Literal('saved'),
        Type.Literal('clicks'),
        Type.Literal('views'),
    ]),
    metricName: Type.String({ minLength: 1 }),
    value: Type.Number({ minimum: 0 }),
})

const topPublicationSchema = Type.Object({
    publicationId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
    title: Type.Union([Type.String(), Type.Null()]),
    channelId: Type.String({ minLength: 1 }),
    channelName: Type.String({ minLength: 1 }),
    publishedAt: Type.Integer({ minimum: 0 }),
    signal: signalSchema,
})

const topPublicationsResponseSchema = Type.Unsafe<TopPublicationsResult>(
    Type.Object({
        projectId: Type.String({ minLength: 1 }),
        range: Type.Object({
            from: Type.Integer({ minimum: 0 }),
            to: Type.Integer({ minimum: 0 }),
        }),
        lastCollectedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
        measured: Type.Integer({ minimum: 0 }),
        unmeasured: Type.Integer({ minimum: 0 }),
        publications: Type.Array(topPublicationSchema),
    })
)

const bestTimeMatrixCellSchema = Type.Object({
    weekday: Type.Integer({ minimum: 0, maximum: 6 }),
    hour: Type.Integer({ minimum: 0, maximum: 23 }),
    score: Type.Number({ minimum: 0 }),
    sampleSize: Type.Integer({ minimum: 1 }),
})

const bestTimeMatrixResponseSchema = Type.Unsafe<BestTimeMatrix>(
    Type.Object({
        timeZone: Type.String({ minLength: 1 }),
        status: Type.Union([Type.Literal('ok'), Type.Literal('insufficient')]),
        bucketHours: Type.Integer({ minimum: 1, maximum: 3 }),
        sampleSize: Type.Integer({ minimum: 0 }),
        cells: Type.Array(bestTimeMatrixCellSchema),
        bestSlots: Type.Array(
            Type.Object({
                weekday: Type.Integer({ minimum: 0, maximum: 6 }),
                hour: Type.Integer({ minimum: 0, maximum: 23 }),
                score: Type.Number({ minimum: 0 }),
                sampleSize: Type.Integer({ minimum: 1 }),
            })
        ),
    })
)

const projectEngagementChannelSchema = Type.Object({
    channelId: Type.String({ minLength: 1 }),
    channelName: Type.String({ minLength: 1 }),
    interactions: Type.Integer({ minimum: 0 }),
    measuredPublications: Type.Integer({ minimum: 0 }),
    reach: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    followers: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    lastCollectedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
})

const projectEngagementResponseSchema = Type.Unsafe<ProjectEngagementResult>(
    Type.Object({
        projectId: Type.String({ minLength: 1 }),
        timeZone: Type.String({ minLength: 1 }),
        range: Type.Object({
            from: Type.Integer({ minimum: 0 }),
            to: Type.Integer({ minimum: 0 }),
        }),
        measuredPublications: Type.Integer({ minimum: 0 }),
        interactionTotal: Type.Integer({ minimum: 0 }),
        reachTotal: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
        reachChannels: Type.Integer({ minimum: 0 }),
        lastCollectedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
        channels: Type.Array(projectEngagementChannelSchema),
        readings: Type.Array(
            Type.Object({
                day: Type.String({ minLength: 10, maxLength: 10 }),
                channelId: Type.String({ minLength: 1 }),
                interactions: Type.Integer({ minimum: 0 }),
            })
        ),
    })
)

const workspaceProjectSchema = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    projectName: Type.String({ minLength: 1 }),
    clientId: Type.Union([Type.String(), Type.Null()]),
    clientName: Type.Union([Type.String(), Type.Null()]),
    published: Type.Integer({ minimum: 0 }),
    failed: Type.Integer({ minimum: 0 }),
    ambiguous: Type.Integer({ minimum: 0 }),
    interactions: Type.Integer({ minimum: 0 }),
    measuredPublications: Type.Integer({ minimum: 0 }),
    lastCollectedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
})

const workspaceAnalyticsResponseSchema = Type.Unsafe<WorkspaceAnalyticsResult>(
    Type.Object({
        workspaceId: Type.String({ minLength: 1 }),
        range: Type.Object({
            from: Type.Integer({ minimum: 0 }),
            to: Type.Integer({ minimum: 0 }),
        }),
        projects: Type.Array(workspaceProjectSchema),
        totals: Type.Object({
            published: Type.Integer({ minimum: 0 }),
            failed: Type.Integer({ minimum: 0 }),
            ambiguous: Type.Integer({ minimum: 0 }),
            interactions: Type.Integer({ minimum: 0 }),
            measuredPublications: Type.Integer({ minimum: 0 }),
        }),
        lastCollectedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    })
)

const metricRoleSchema = Type.Union([
    Type.Literal('interactions'),
    Type.Literal('likes'),
    Type.Literal('comments'),
    Type.Literal('shares'),
    Type.Literal('saves'),
    Type.Literal('clicks'),
    Type.Literal('impressions'),
    Type.Literal('reach'),
    Type.Literal('followers'),
])

const providerMetricCatalogSchema = Type.Unsafe<{
    readonly providers: readonly ProviderMetricAvailability[]
}>(
    Type.Object({
        providers: Type.Array(
            Type.Object({
                provider: Type.String({ minLength: 1 }),
                name: Type.String({ minLength: 1 }),
                publicationMetrics: Type.Array(
                    Type.Object({
                        role: metricRoleSchema,
                        metricName: Type.String({ minLength: 1 }),
                    })
                ),
                accountMetrics: Type.Array(
                    Type.Object({
                        role: metricRoleSchema,
                        metricName: Type.String({ minLength: 1 }),
                    })
                ),
                missingRoles: Type.Array(metricRoleSchema),
            })
        ),
    })
)

const analyticsSettingsSchema = Type.Unsafe<
    AnalyticsCollectionSetting & {
        readonly channels: readonly ChannelAnalyticsCollectionSetting[]
    }
>(
    Type.Object({
        enabled: Type.Boolean(),
        stepsHours: Type.Array(Type.Integer({ minimum: 1 })),
        updatedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
        channels: Type.Array(
            Type.Object({
                channelId: Type.String({ minLength: 1 }),
                enabled: Type.Boolean(),
                updatedAt: Type.Integer({ minimum: 0 }),
            })
        ),
    })
)

const saveAnalyticsSettingsBody = Type.Object({
    enabled: Type.Optional(Type.Boolean()),
    stepsHours: Type.Optional(
        Type.Array(Type.Integer({ minimum: 1 }), { minItems: 1, maxItems: 24 })
    ),
})

export interface AnalyticsInsightRouteOptions {
    readonly insights: AnalyticsInsightsStore
    readonly settings: AnalyticsSettingsStore
    readonly bestTime: Pick<BestTimeStore, 'getChannelBestTimeMatrix'>
    readonly access: AccessStore
    readonly manualStore: ManualStore
    readonly now?: () => number
    readonly onSettingsWrite?: () => void
}

export function registerAnalyticsInsightRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: AnalyticsInsightRouteOptions
) {
    const now = options.now ?? Date.now

    const routeGroup1 = app
        .get(
            '/api/projects/:projectId/analytics/top-publications',
            {
                auth: true,
                params: projectParams,
                query: Type.Object({
                    ...periodQuery,
                    channelId: Type.Optional(Type.String({ minLength: 1 })),
                    tagId: Type.Optional(Type.String({ minLength: 1 })),
                    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 50 })),
                }),
                response: {
                    200: topPublicationsResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'listProjectTopPublications',
                    summary: 'List the publications a period did best in',
                    description:
                        'Ranks the published posts of a period by the strongest shared engagement signal each one reports, the rule the weekly digest uses: interactions, then likes, comments, shares, saved, clicks, views, then the value inside that group. A post the providers did not measure is counted in unmeasured and never ranked as zero. Read in the project time zone.',
                    tags: ['Analytics'],
                },
            },
            async ({ params, query, status, user, apiKeyProjectIds }) => {
                if (
                    !(await canReadProject({
                        access: options.access,
                        apiKeyProjectIds,
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const range = resolvePeriod(query, now())
                const result = await options.insights.listTopPublications({
                    projectId: params.projectId,
                    subjectId: user.id,
                    from: range.from,
                    to: range.to,
                    channelId: query.channelId ?? null,
                    tagId: query.tagId ?? null,
                    limit: query.limit,
                })
                return result === null
                    ? status(404, { error: { code: 'not_found', message: 'Project not found' } })
                    : result
            }
        )
        .get(
            '/api/projects/:projectId/analytics/export.csv',
            {
                auth: true,
                params: projectParams,
                query: Type.Object({
                    from: periodQuery.from,
                    to: periodQuery.to,
                    channelId: Type.Optional(Type.String({ minLength: 1 })),
                    tagIds: publicationListQuery.properties.tagIds,
                }),
                response: {
                    200: Type.String(),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'exportProjectPerformanceCsv',
                    summary: 'Download the collected engagement numbers as a CSV file',
                    description:
                        'Returns one RFC 4180 CSV row per metric of each published publication, from the latest collection: post, channel, provider, publish time, metric_name, value, unit, availability and when it was read. Nothing is added up. A metric that was never collected has a row with the availability not_collected and no value. from and to are inclusive epoch-millisecond bounds on the publish time, channelId keeps one channel, and tagIds keeps publications carrying every given tag; the selection is repeated in each row. Covers the 5000 most recent publications of the selection. Timestamps are ISO 8601 in UTC. A cell that a spreadsheet could read as a formula is written as plain text. The file is UTF-8, sent as text/csv; charset=utf-8, and is never cached. Reading needs project:read access.',
                    tags: ['Analytics'],
                },
            },
            async ({ params, query, set, status, user, apiKeyProjectIds }) => {
                const hidden = { error: { code: 'not_found', message: 'Project not found' } }
                if (
                    !(await canReadProject({
                        access: options.access,
                        apiKeyProjectIds,
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(404, hidden)
                }
                const { tagIds } = parsePublicationTagFilter(query.tagIds)
                const publications = await options.insights.listPerformanceReadings({
                    projectId: params.projectId,
                    subjectId: user.id,
                    from: query.from,
                    to: query.to,
                    channelId: query.channelId,
                    tagIds,
                    limit: publicationCsvExportMaximumRows,
                })
                if (publications === null) return status(404, hidden)
                const exportedAt = now()
                set.headers['content-type'] = 'text/csv; charset=utf-8'
                set.headers['content-disposition'] =
                    `attachment; filename="postdot-performance-${new Date(exportedAt).toISOString().slice(0, 10)}.csv"`
                set.headers['cache-control'] = 'no-store'
                return performanceCsvDocument(publications, {
                    exportedAt,
                    projectId: params.projectId,
                    tagIds,
                    channelId: query.channelId,
                    from: query.from,
                    to: query.to,
                })
            }
        )
        .get(
            '/api/projects/:projectId/analytics/engagement',
            {
                auth: true,
                params: projectParams,
                query: Type.Object({
                    ...periodQuery,
                    channelId: Type.Optional(Type.String({ minLength: 1 })),
                }),
                response: {
                    200: projectEngagementResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'getProjectEngagement',
                    summary: 'Read a project engagement, split by channel and civil day',
                    description:
                        'One row per measured publication carries its strongest shared signal, so the total, the per-channel split and the daily series add up to the same sum. Reach and followers are reported only where the platform measures them; a channel that cannot report a number stays null instead of reading zero. Days are civil days in the project time zone. Pass channelId to read one channel only: totals, split and readings then cover that channel alone, in the current window and in an explicit comparison window alike.',
                    tags: ['Analytics'],
                },
            },
            async ({ params, query, status, user, apiKeyProjectIds }) => {
                if (
                    !(await canReadProject({
                        access: options.access,
                        apiKeyProjectIds,
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const range = resolvePeriod(query, now())
                const result = await options.insights.getProjectEngagement({
                    projectId: params.projectId,
                    subjectId: user.id,
                    from: range.from,
                    to: range.to,
                    channelId: query.channelId ?? null,
                    reachMetrics,
                    followerMetrics,
                })
                return result === null
                    ? status(404, { error: { code: 'not_found', message: 'Project not found' } })
                    : result
            }
        )
        .get(
            '/api/projects/:projectId/channels/:channelId/best-time/matrix',
            {
                auth: true,
                params: Type.Intersect([
                    projectParams,
                    Type.Object({ channelId: Type.String({ minLength: 1 }) }),
                ]),
                query: Type.Object({
                    bucketHours: Type.Optional(Type.Integer({ minimum: 1, maximum: 3 })),
                }),
                response: {
                    200: bestTimeMatrixResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'getChannelBestTimeMatrix',
                    summary: 'Read the weekday x hour response matrix for a channel',
                    description:
                        'Scores every weekday x hour cell a channel has enough measured posts for, over the last 180 days in the project time zone. score is the cell median over the channel median, so 1 is a typical post. Cells under three posts are absent, never zero. bucketHours pools the hour dimension from the measured sample and is stated in the response; pass it to force a grid.',
                    tags: ['Analytics'],
                },
            },
            async ({ params, query, status, user, apiKeyProjectIds }) => {
                if (
                    !(await canReadProject({
                        access: options.access,
                        apiKeyProjectIds,
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project or channel not found' },
                    })
                }
                const bucketHours =
                    query.bucketHours === undefined
                        ? undefined
                        : query.bucketHours <= 1
                          ? 1
                          : query.bucketHours === 2
                            ? 2
                            : 3
                const result = await options.bestTime.getChannelBestTimeMatrix({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    subjectId: user.id,
                    bucketHours,
                })
                return result === null
                    ? status(404, {
                          error: { code: 'not_found', message: 'Project or channel not found' },
                      })
                    : result.matrix
            }
        )
        .get(
            '/api/workspaces/:workspaceId/analytics',
            {
                auth: true,
                params: Type.Object({ workspaceId: Type.String({ minLength: 1 }) }),
                query: Type.Object({
                    ...periodQuery,
                    clientId: Type.Optional(Type.String({ minLength: 1 })),
                }),
                response: {
                    200: workspaceAnalyticsResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'getWorkspaceAnalytics',
                    summary: 'Roll a workspace up per project for a period',
                    description:
                        'One row per project the caller may see in the workspace: publications, failed, ambiguous, the sum of each publication strongest measured signal, and when engagement was last collected. Only counts that add are totaled; interactions add across publications, never across platforms into an audience.',
                    tags: ['Analytics'],
                },
            },
            async ({ params, query, status, user, apiKeyProjectIds }) => {
                const workspaces = await options.access.listWorkspacesForUser(user.id)
                const workspace = workspaces.find(entry => entry.id === params.workspaceId)
                if (workspace === undefined) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Workspace not found' },
                    })
                }
                const projects = await options.manualStore.listProjectsForWorkspace(
                    params.workspaceId
                )
                const decisions = await options.access.canAccessProjects(
                    projects.map(project => project.id),
                    user.id
                )
                // A key limited to some projects pools only those, never every project
                // its owner can see in the workspace.
                const visible = projects.filter(
                    project =>
                        decisions.get(project.id) === true &&
                        (apiKeyProjectIds == null || apiKeyProjectIds.includes(project.id))
                )
                const range = resolvePeriod(query, now())
                return options.insights.getWorkspaceAnalytics({
                    workspaceId: params.workspaceId,
                    from: range.from,
                    to: range.to,
                    projectIds: visible.map(project => project.id),
                    clientId: query.clientId ?? null,
                })
            }
        )
        .get(
            '/api/analytics/provider-metrics',
            {
                auth: true,
                response: {
                    200: providerMetricCatalogSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'listAnalyticsProviderMetrics',
                    summary: 'List which engagement metrics each provider reports',
                    description:
                        'The engagement facts each analytics provider actually reports, by role. A role absent from both lists is never reported by that platform, so the dashboard states that instead of drawing a zero.',
                    tags: ['Analytics'],
                },
            },
            async () => ({ providers: [...providerMetricCatalog] })
        )
        .get(
            '/api/settings/analytics',
            {
                auth: true,
                response: {
                    200: analyticsSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getAnalyticsSettings',
                    summary: 'Read the scheduled engagement collection setting',
                    description:
                        'The installation ladder of hours after publish at which a post is read again, the switch that turns scheduled collection off, and the channels that opted out. Installation administrators only. API keys need instance:admin.',
                    tags: ['Configuration'],
                },
            },
            async ({ status, user }) => {
                if (!(await options.access.isInstanceAdmin(user.id))) {
                    return status(403, adminRequired)
                }
                const setting = await options.settings.read()
                return {
                    ...setting,
                    channels: await options.settings.listChannels(),
                }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1).put(
        '/api/settings/analytics',
        {
            auth: true,
            body: saveAnalyticsSettingsBody,
            response: {
                200: analyticsSettingsSchema,
                401: errorResponse,
                403: errorResponse,
                422: errorResponse,
            },
            detail: {
                operationId: 'saveAnalyticsSettings',
                summary: 'Save the scheduled engagement collection setting',
                description:
                    'Saves the installation ladder and switch. Omitted fields keep their saved value. Installation administrators only. API keys need instance:admin.',
                tags: ['Configuration'],
            },
        },
        async ({ body, status, user }) => {
            if (!(await options.access.isInstanceAdmin(user.id))) {
                return status(403, adminRequired)
            }
            await options.settings.write({
                enabled: body.enabled,
                stepsHours: body.stepsHours,
            })
            options.onSettingsWrite?.()
            const setting = await options.settings.read()
            return {
                ...setting,
                channels: await options.settings.listChannels(),
            }
        }
    )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] & (typeof routeGroup2)['~Routes']
    >(routeGroup2)
}
