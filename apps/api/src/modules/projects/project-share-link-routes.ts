import { projectShareLinkState, type ProjectShareLink } from '@postdot/core'
import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { hasWorkspaceRole } from '../access/people-access'
import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import {
    clientShareLinkParams,
    createdProjectShareLinkSchema,
    createClientShareLinkBody,
    createProjectShareLinkBody,
    errorResponse,
    projectParams,
    projectShareLinkListSchema,
    projectShareLinkParams,
    projectShareLinkSchema,
    workspaceClientParams,
} from './models'
import { reviewLinkAddress } from './publication-review-link-routes'
import type { AuthenticatedElysia, ManualStore } from './types'

/**
 * Share links: a read-only public page for a person outside the project.
 *
 * A project calendar link is created by any member who may edit the project,
 * the same right a review link needs. A client-group link — a calendar across
 * the client's projects, or a branded report over a chosen period — is created
 * by a workspace manager, because it exposes several projects' plans at once.
 * The token is returned once; only its hash is stored. The public page
 * rechecks on every open that the creator still holds the right that created
 * the link, so a demoted member's link dies with their right, not with their
 * expiry date.
 */

const workspaceManagerForbidden = {
    error: {
        code: 'forbidden',
        message: 'A workspace owner or administrator role is required to manage client share links',
    },
}

function toShareLinkResponse(link: ProjectShareLink, now: number) {
    return {
        id: link.id,
        kind: link.kind,
        projectId: link.projectId,
        workspaceId: link.workspaceId,
        clientId: link.clientId,
        label: link.label,
        expiresAt: link.expiresAt,
        includeDrafts: link.includeDrafts,
        periodDays: link.periodDays,
        state: projectShareLinkState(link, now),
        revokedAt: link.revokedAt,
        createdAt: link.createdAt,
    }
}

export function registerProjectShareLinkRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    options: { readonly publicOrigin?: string; readonly now?: () => number } = {}
) {
    const now = options.now ?? Date.now
    return app
        .get(
            '/api/projects/:projectId/share-links',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: projectShareLinkListSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listProjectShareLinks',
                    summary: 'List the read-only share links of a project',
                    tags: ['Projects'],
                },
            },
            async ({ authMethod, params, status, user }) => {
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
                const links = await manualStore.listProjectShareLinks(params.projectId, user.id)
                if (links === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return { links: links.map(link => toShareLinkResponse(link, now())) }
            }
        )
        .post(
            '/api/projects/:projectId/share-links',
            {
                auth: true,
                body: createProjectShareLinkBody,
                params: projectParams,
                response: {
                    201: createdProjectShareLinkSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'createProjectShareLink',
                    summary: 'Share a project planning calendar through a read-only public link',
                    tags: ['Projects'],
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
                const created = await manualStore.createProjectShareLink({
                    projectId: params.projectId,
                    subjectId: user.id,
                    label: body.label,
                    expiresInDays: body.expiresInDays,
                    includeDrafts: body.includeDrafts === true,
                })
                if (created === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const path = `/share/${created.token}`
                return status(201, {
                    link: toShareLinkResponse(created.link, now()),
                    token: created.token,
                    path,
                    url: reviewLinkAddress(path, options.publicOrigin),
                })
            }
        )
        .delete(
            '/api/projects/:projectId/share-links/:shareLinkId',
            {
                auth: true,
                params: projectShareLinkParams,
                response: {
                    200: Type.Object({ link: projectShareLinkSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'revokeProjectShareLink',
                    summary: 'Revoke a project share link so it stops opening the calendar',
                    tags: ['Projects'],
                },
            },
            async ({ authMethod, params, status, user }) => {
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
                const link = await manualStore.revokeProjectShareLink({
                    projectId: params.projectId,
                    shareLinkId: params.shareLinkId,
                    subjectId: user.id,
                })
                if (link === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Share link not found' },
                    })
                }
                return { link: toShareLinkResponse(link, now()) }
            }
        )
        .get(
            '/api/workspaces/:workspaceId/clients/:clientId/share-links',
            {
                auth: true,
                params: workspaceClientParams,
                response: {
                    200: projectShareLinkListSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listClientShareLinks',
                    summary: 'List the read-only share links of a workspace client',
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
                const links = await manualStore.listClientShareLinks(
                    params.workspaceId,
                    params.clientId
                )
                return { links: links.map(link => toShareLinkResponse(link, now())) }
            }
        )
        .post(
            '/api/workspaces/:workspaceId/clients/:clientId/share-links',
            {
                auth: true,
                body: createClientShareLinkBody,
                params: workspaceClientParams,
                response: {
                    201: createdProjectShareLinkSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'createClientShareLink',
                    summary:
                        'Share a client group calendar or branded report through a read-only public link',
                    tags: ['Clients'],
                },
            },
            async ({ body, params, status, user }) => {
                if (!(await access.canManageWorkspace(params.workspaceId, user.id))) {
                    return status(403, workspaceManagerForbidden)
                }
                const created = await manualStore.createClientShareLink({
                    workspaceId: params.workspaceId,
                    clientId: params.clientId,
                    subjectId: user.id,
                    kind: body.kind,
                    label: body.label,
                    expiresInDays: body.expiresInDays,
                    includeDrafts: body.includeDrafts === true,
                    periodDays: body.periodDays ?? null,
                })
                if (created === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Workspace client not found' },
                    })
                }
                const path = `/share/${created.token}`
                return status(201, {
                    link: toShareLinkResponse(created.link, now()),
                    token: created.token,
                    path,
                    url: reviewLinkAddress(path, options.publicOrigin),
                })
            }
        )
        .delete(
            '/api/workspaces/:workspaceId/clients/:clientId/share-links/:shareLinkId',
            {
                auth: true,
                params: clientShareLinkParams,
                response: {
                    200: Type.Object({ link: projectShareLinkSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'revokeClientShareLink',
                    summary: 'Revoke a client share link so it stops opening the page',
                    tags: ['Clients'],
                },
            },
            async ({ params, status, user }) => {
                if (!(await access.canManageWorkspace(params.workspaceId, user.id))) {
                    return status(403, workspaceManagerForbidden)
                }
                const link = await manualStore.revokeClientShareLink({
                    workspaceId: params.workspaceId,
                    clientId: params.clientId,
                    shareLinkId: params.shareLinkId,
                    subjectId: user.id,
                })
                if (link === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Share link not found' },
                    })
                }
                return { link: toShareLinkResponse(link, now()) }
            }
        )
}
