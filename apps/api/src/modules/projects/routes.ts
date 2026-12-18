import type { ClientGroupsStore, ResourceLifecycleStore } from '@postdot/db'
import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import {
    createProjectBody,
    errorResponse,
    projectListItemSchema,
    projectParams,
    projectSchema,
    updateProjectBody,
} from './models'
import type { AuthenticatedElysia } from './types'
import type { ManualStore } from './types'
import { listVisibleProjects } from './visible-projects'

export function registerProjectRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    lifecycle: ResourceLifecycleStore,
    clients: ClientGroupsStore
) {
    return app
        .get(
            '/api/projects',
            {
                auth: true,
                query: Type.Object({ includeArchived: Type.Optional(Type.Boolean()) }),
                response: {
                    200: Type.Object({ projects: Type.Array(projectListItemSchema) }),
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'listProjects',
                    summary: 'List projects available to the current user',
                    tags: ['Projects'],
                },
            },
            async ({ apiKeyProjectIds, user, query }) => {
                const visibleProjects = await listVisibleProjects({
                    access,
                    apiKeyProjectIds,
                    includeArchived: query.includeArchived ?? false,
                    lifecycle,
                    manualStore,
                    userId: user.id,
                })
                const upcomingScheduledCounts =
                    await manualStore.countUpcomingScheduledPublications(
                        visibleProjects.map(project => project.id)
                    )

                return {
                    projects: visibleProjects.map(project => ({
                        ...project,
                        upcomingScheduledCount: upcomingScheduledCounts.get(project.id) ?? 0,
                    })),
                }
            }
        )
        .post(
            '/api/projects',
            {
                auth: true,
                body: createProjectBody,
                response: {
                    201: Type.Object({ project: projectSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'createProject',
                    summary: 'Create a project',
                    tags: ['Projects'],
                },
            },
            async ({ apiKeyProjectIds, authMethod, body, status, user }) => {
                if (
                    authMethod === 'user_api_key' &&
                    apiKeyProjectIds !== undefined &&
                    apiKeyProjectIds !== null
                ) {
                    return status(403, {
                        error: {
                            code: 'insufficient_api_key_permissions',
                            message:
                                'An API key with access to all projects is required to create a project',
                        },
                    })
                }

                const workspace =
                    body.workspaceId === undefined
                        ? await access.getDefaultWorkspaceForUser(user.id)
                        : await access.getWorkspace(body.workspaceId)
                if (
                    workspace === null ||
                    (await lifecycle.state('workspace', workspace.id)) !== 'active' ||
                    !(await access.canManageWorkspace(workspace.id, user.id))
                ) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message:
                                'A workspace owner or administrator is required to create a project',
                        },
                    })
                }

                if (
                    body.clientId !== undefined &&
                    (await clients.getClient(workspace.id, body.clientId)) === null
                ) {
                    return status(422, {
                        error: {
                            code: 'invalid_client',
                            message: 'The client does not belong to the workspace',
                        },
                    })
                }

                const created = await manualStore.createProject({
                    name: body.name,
                    subjectId: user.id,
                    displayName: user.name,
                    workspaceId: workspace.id,
                    timeZone: body.timeZone,
                    clientId: body.clientId ?? null,
                })
                const ownerMembership = await access.ensureProjectOwnerMembership({
                    projectId: created.project.id,
                    userId: user.id,
                })
                if (ownerMembership === null) {
                    throw new Error('The project owner membership could not be created')
                }
                return status(201, { project: created.project })
            }
        )
        .patch(
            '/api/projects/:projectId',
            {
                auth: true,
                body: updateProjectBody,
                params: projectParams,
                response: {
                    200: projectSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'updateProjectTimeZone',
                    summary: 'Update the project scheduling timezone',
                    tags: ['Projects'],
                },
            },
            async ({ body, params, status, user }) => {
                if (!(await access.canAccessProject(params.projectId, user.id, 'editor'))) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message:
                                'An active project editor membership is required to update project settings',
                        },
                    })
                }

                const project = await manualStore.updateProjectTimeZone({
                    projectId: params.projectId,
                    subjectId: user.id,
                    timeZone: body.timeZone,
                })
                if (project === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }

                return project
            }
        )
}
