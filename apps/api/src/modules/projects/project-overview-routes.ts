import type { AccessStore, ProjectOverviewStore, ResourceLifecycleStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'
import { listVisibleProjects } from './visible-projects'

const timelineItemSchema = Type.Object({
    publicationId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
    title: Type.Union([Type.String(), Type.Null()]),
    channelId: Type.String({ minLength: 1 }),
    channelName: Type.String({ minLength: 1 }),
})

const projectOverviewSchema = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    name: Type.String({ minLength: 1 }),
    workspaceId: Type.Union([Type.String(), Type.Null()]),
    timeZone: Type.String({ minLength: 1 }),
    imageUrl: Type.Union([Type.String(), Type.Null()]),
    failedCount: Type.Integer({ minimum: 0 }),
    uncertainCount: Type.Integer({ minimum: 0 }),
    needsReviewCount: Type.Integer({ minimum: 0 }),
    pendingApprovalsCount: Type.Integer({ minimum: 0 }),
    reconnectChannelCount: Type.Integer({ minimum: 0 }),
    publishedLast7DaysCount: Type.Integer({ minimum: 0 }),
    nextScheduled: Type.Union([
        Type.Intersect([
            timelineItemSchema,
            Type.Object({ scheduledAt: Type.Integer({ minimum: 0 }) }),
        ]),
        Type.Null(),
    ]),
    lastPublished: Type.Union([
        Type.Intersect([
            timelineItemSchema,
            Type.Object({ publishedAt: Type.Integer({ minimum: 0 }) }),
        ]),
        Type.Null(),
    ]),
})

/**
 * The all-projects home aggregate: one calm summary per project the caller
 * may access. Visibility is the project list's own computation, and the
 * counts come from set-based queries over that list, so a key scoped to
 * fewer projects sees fewer rows and never another project's numbers.
 */
export function registerProjectOverviewRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    lifecycle: ResourceLifecycleStore,
    overviewStore: ProjectOverviewStore,
    now: () => number = Date.now
) {
    return app.get(
        '/api/project-overviews',
        {
            auth: true,
            response: {
                200: Type.Object({ projects: Type.Array(projectOverviewSchema) }),
                401: errorResponse,
                403: errorResponse,
            },
            detail: {
                operationId: 'listProjectOverviews',
                summary: 'Summarize every accessible project for the all-projects home',
                tags: ['Projects'],
            },
        },
        async ({ apiKeyProjectIds, user }) => {
            const visibleProjects = await listVisibleProjects({
                access,
                apiKeyProjectIds,
                lifecycle,
                manualStore,
                userId: user.id,
            })
            const summaries = await overviewStore.getSummaries(
                visibleProjects.map(project => project.id),
                now()
            )
            const byId = new Map(summaries.map(summary => [summary.projectId, summary]))
            return {
                projects: visibleProjects.map(project => {
                    const summary = byId.get(project.id)
                    return {
                        projectId: project.id,
                        name: project.name,
                        workspaceId: project.workspaceId ?? null,
                        timeZone: project.timeZone,
                        imageUrl: project.imageUrl ?? null,
                        failedCount: summary?.failedCount ?? 0,
                        uncertainCount: summary?.uncertainCount ?? 0,
                        needsReviewCount: summary?.needsReviewCount ?? 0,
                        pendingApprovalsCount: summary?.pendingApprovalsCount ?? 0,
                        reconnectChannelCount: summary?.reconnectChannelCount ?? 0,
                        publishedLast7DaysCount: summary?.publishedLast7DaysCount ?? 0,
                        nextScheduled: summary?.nextScheduled ?? null,
                        lastPublished: summary?.lastPublished ?? null,
                    }
                }),
            }
        }
    )
}
