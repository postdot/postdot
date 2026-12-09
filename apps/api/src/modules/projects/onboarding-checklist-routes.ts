import type { AccessStore, OnboardingChecklistStore, ResourceLifecycleStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'
import { listVisibleProjects } from './visible-projects'

const checklistStateSchema = Type.Object({
    steps: Type.Object({
        project: Type.Boolean(),
        channel: Type.Boolean(),
        draft: Type.Boolean(),
        scheduled: Type.Boolean(),
        agent: Type.Boolean(),
    }),
    complete: Type.Boolean(),
    dismissed: Type.Boolean(),
    dismissedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
})

/**
 * The first-run checklist state for the signed-in user. Steps derive from
 * real data over the projects the user may access, and dismissal is kept
 * per user on the server. Session-only: API keys hold no capability for
 * this path, so the key capability map refuses them before handlers run.
 */
export function registerOnboardingChecklistRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    lifecycle: ResourceLifecycleStore,
    checklistStore: OnboardingChecklistStore,
    now: () => number = Date.now
) {
    async function readState(
        userId: string,
        apiKeyProjectIds: readonly string[] | null | undefined,
        workspaceId?: string
    ) {
        const visibleProjects = await listVisibleProjects({
            access,
            apiKeyProjectIds,
            lifecycle,
            manualStore,
            userId,
        })
        // Steps derive from the workspace in hand: an established workspace is
        // already set up for its members, while a fresh one starts the guide.
        const scoped =
            workspaceId === undefined
                ? visibleProjects
                : visibleProjects.filter(project => project.workspaceId === workspaceId)
        return checklistStore.getState(
            userId,
            scoped.map(project => project.id)
        )
    }

    return app
        .get(
            '/api/onboarding-checklist',
            {
                auth: true,
                query: Type.Object({
                    workspaceId: Type.Optional(Type.String({ minLength: 1 })),
                }),
                response: {
                    200: checklistStateSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getOnboardingChecklistState',
                    summary: 'Read the first-run checklist steps for the current user',
                    tags: ['Access'],
                },
            },
            async ({ apiKeyProjectIds, query, user }) =>
                readState(user.id, apiKeyProjectIds, query.workspaceId)
        )
        .put(
            '/api/onboarding-checklist',
            {
                auth: true,
                query: Type.Object({
                    workspaceId: Type.Optional(Type.String({ minLength: 1 })),
                }),
                body: Type.Object({ dismissed: Type.Boolean() }),
                response: {
                    200: checklistStateSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'setOnboardingChecklistDismissal',
                    summary: 'Dismiss or restore the first-run checklist for the current user',
                    tags: ['Access'],
                },
            },
            async ({ apiKeyProjectIds, body, query, user }) => {
                if (body.dismissed) {
                    await checklistStore.dismiss(user.id, now())
                } else {
                    await checklistStore.restore(user.id)
                }
                return readState(user.id, apiKeyProjectIds, query.workspaceId)
            }
        )
}
