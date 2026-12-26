import { createPostdotAuthServerActions, type PostdotAuth } from '@postdot/auth'
import type { AccessStore, ResourceLifecycleStore } from '@postdot/db'
import { Type, type Static } from 'typebox'

import { errorResponse } from './models'
import { personSearchResult, searchPeople } from './people-search'
import type { AuthenticatedElysia, ManualStore } from './types'

const contentSearchResult = Type.Object({
    kind: Type.Union([
        Type.Literal('post'),
        Type.Literal('channel'),
        Type.Literal('project'),
        Type.Literal('media'),
        Type.Literal('publication'),
    ]),
    id: Type.String(),
    projectId: Type.String(),
    projectName: Type.String(),
    title: Type.String(),
    description: Type.String(),
    contentType: Type.Optional(Type.Union([Type.String(), Type.Null()])),
})

export const searchResponseSchema = Type.Object({
    results: Type.Array(Type.Union([contentSearchResult, personSearchResult])),
})
export type SearchResponse = Static<typeof searchResponseSchema>

export function registerSearchRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    auth: PostdotAuth,
    lifecycle?: ResourceLifecycleStore
) {
    const serverActions = createPostdotAuthServerActions(auth)
    return app.get(
        '/api/search',
        {
            auth: true,
            query: Type.Object({
                q: Type.String({ minLength: 2, maxLength: 200 }),
                references: Type.Optional(Type.Boolean()),
                kind: Type.Optional(Type.Union([Type.Literal('person'), Type.Literal('content')])),
                projectId: Type.Optional(Type.String({ minLength: 1 })),
            }),
            response: {
                200: searchResponseSchema,
                401: errorResponse,
                403: errorResponse,
                422: errorResponse,
            },
            detail: {
                operationId: 'searchPostdot',
                summary: 'Search source posts, channels, media, projects and visible people',
                tags: ['Search'],
            },
        },
        async ({ user, authMethod, apiKeyProjectIds, apiKeyPermissions, query }) => {
            const candidates = new Map(
                (await manualStore.listProjects(user.id)).map(project => [project.id, project])
            )
            const workspaces = await access.listWorkspacesForUser(user.id)
            for (const workspace of workspaces) {
                for (const project of await manualStore.listProjectsForWorkspace(workspace.id))
                    candidates.set(project.id, project)
            }
            const allowedProjectIds =
                authMethod === 'user_api_key' && apiKeyProjectIds != null
                    ? new Set(apiKeyProjectIds)
                    : null
            const scopedCandidates = [...candidates.values()].filter(
                project =>
                    (allowedProjectIds === null || allowedProjectIds.has(project.id)) &&
                    (query.projectId === undefined || project.id === query.projectId)
            )
            const accessible = await access.canAccessProjects(
                scopedCandidates.map(project => project.id),
                user.id
            )
            const projects = scopedCandidates.filter(project => accessible.get(project.id) === true)
            const results =
                query.kind === 'person'
                    ? []
                    : await manualStore.search(
                          projects.map(project => project.id),
                          query.q,
                          query.references
                      )
            if (
                query.kind === 'content' ||
                (query.references && query.kind !== 'person') ||
                query.q.trim().length < 2
            )
                return { results }

            const people = await searchPeople({
                access,
                serverActions,
                lifecycle,
                userId: user.id,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds: apiKeyProjectIds ?? null,
                projects,
                workspaces,
                includeWorkspaces: query.projectId === undefined,
                query: query.q,
            })
            return { results: [...results, ...people] }
        }
    )
}
