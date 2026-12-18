import type { AccessStore, ClientGroupsStore } from '@postdot/db'
import { Type } from 'typebox'

import { hasWorkspaceRole } from '../access/people-access'
import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import {
    createWorkspaceClientBody,
    deletedWorkspaceClientSchema,
    errorResponse,
    projectParams,
    projectSchema,
    setProjectClientBody,
    updateWorkspaceClientBody,
    workspaceClientParams,
    workspaceClientSchema,
    workspaceClientsSchema,
} from './models'
import type { AuthenticatedElysia } from './types'

const workspaceManagerForbidden = {
    error: {
        code: 'forbidden',
        message: 'A workspace owner or administrator role is required to manage clients',
    },
}

/**
 * Workspace clients: the short list of labels a workspace keeps for the people
 * or brands behind its projects. Reading needs workspace membership; managing
 * the list needs a workspace manager; assigning a client to a project needs a
 * project editor. The client never widens access.
 */
export function registerClientRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    clients: ClientGroupsStore,
    access: AccessStore
) {
    return app
        .get(
            '/api/workspaces/:workspaceId/clients',
            {
                auth: true,
                params: Type.Omit(workspaceClientParams, ['clientId']),
                response: {
                    200: workspaceClientsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listWorkspaceClients',
                    summary: 'List the clients of a workspace',
                    tags: ['Clients'],
                },
            },
            async ({ params, status, user }) => {
                if ((await access.getWorkspace(params.workspaceId)) === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Workspace not found' },
                    })
                }
                if (!(await hasWorkspaceRole(access, params.workspaceId, user.id, 'member'))) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'An active workspace membership is required',
                        },
                    })
                }
                return { clients: await clients.listClients(params.workspaceId) }
            }
        )
        .post(
            '/api/workspaces/:workspaceId/clients',
            {
                auth: true,
                body: createWorkspaceClientBody,
                params: Type.Omit(workspaceClientParams, ['clientId']),
                response: {
                    201: Type.Object({ client: workspaceClientSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'createWorkspaceClient',
                    summary: 'Add a client to a workspace',
                    tags: ['Clients'],
                },
            },
            async ({ body, params, status, user }) => {
                if (!(await access.canManageWorkspace(params.workspaceId, user.id))) {
                    return status(403, workspaceManagerForbidden)
                }
                const client = await clients.createClient({
                    workspaceId: params.workspaceId,
                    name: body.name,
                    color: body.color ?? null,
                })
                return status(201, { client })
            }
        )
        .patch(
            '/api/workspaces/:workspaceId/clients/:clientId',
            {
                auth: true,
                body: updateWorkspaceClientBody,
                params: workspaceClientParams,
                response: {
                    200: Type.Object({ client: workspaceClientSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'updateWorkspaceClient',
                    summary: 'Rename a workspace client or change its color',
                    tags: ['Clients'],
                },
            },
            async ({ body, params, status, user }) => {
                if (!(await access.canManageWorkspace(params.workspaceId, user.id))) {
                    return status(403, workspaceManagerForbidden)
                }
                const client = await clients.updateClient({
                    workspaceId: params.workspaceId,
                    clientId: params.clientId,
                    ...(body.name === undefined ? {} : { name: body.name }),
                    ...(body.color === undefined ? {} : { color: body.color }),
                })
                if (client === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Workspace client not found' },
                    })
                }
                return { client }
            }
        )
        .delete(
            '/api/workspaces/:workspaceId/clients/:clientId',
            {
                auth: true,
                params: workspaceClientParams,
                response: {
                    200: deletedWorkspaceClientSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'deleteWorkspaceClient',
                    summary: 'Delete a workspace client and unassign its projects',
                    tags: ['Clients'],
                },
            },
            async ({ params, status, user }) => {
                if (!(await access.canManageWorkspace(params.workspaceId, user.id))) {
                    return status(403, workspaceManagerForbidden)
                }
                const deleted = await clients.deleteClient({
                    workspaceId: params.workspaceId,
                    clientId: params.clientId,
                })
                if (deleted === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Workspace client not found' },
                    })
                }
                return deleted
            }
        )
        .patch(
            '/api/projects/:projectId/client',
            {
                auth: true,
                body: setProjectClientBody,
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
                    operationId: 'setProjectClient',
                    summary: 'Assign a workspace client to a project, or clear it',
                    tags: ['Clients'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const project = await clients.setProjectClient({
                    projectId: params.projectId,
                    subjectId: user.id,
                    clientId: body.clientId,
                })
                if (project === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project or client not found' },
                    })
                }
                return project
            }
        )
}
