import { composeTrackedUrl } from '@postdot/core'
import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import type { PostdotAuthenticationMethod } from '../../plugins/auth'
import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import {
    campaignListSchema,
    campaignParams,
    campaignSchema,
    createCampaignBody,
    errorResponse,
    postMarketingParams,
    postMarketingSchema,
    projectMarketingSchema,
    projectParams,
    setPostMarketingBody,
    utmPreviewBody,
    utmPreviewSchema,
    updateCampaignBody,
    updateProjectMarketingBody,
} from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/**
 * Marketing tools: link tracking and campaigns, an opt-in mode per project.
 *
 * The mode is off by default and the marketing routes answer not found while
 * it is off, so nothing about them is visible until a project editor turns
 * "Marketing tools" on in the project settings (the one route that stays
 * reachable either way, because it is the way on). Reads need any project
 * role; writes need an editor role, the same right the mode toggle itself
 * needs. A workspace manager without an editor grant gets no write here.
 *
 * Link tracking params are frozen with the target revision at
 * review/scheduling time and recomposed at dispatch from the pinned clean
 * content. The utm-preview endpoint is a current estimate: it composes
 * the tracked form for the channel's currently eligible destination
 * (bound publisher, active credential, automatic channel), which is
 * what a pin right now would freeze; only the frozen snapshot decides
 * what the worker sends.
 */

const notFound = (message: string) => ({
    error: { code: 'not_found', message },
})

export function registerMarketingRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore
) {
    /** Writes need a live editor grant on the project; no manager fallback. */
    const canWriteMarketing = async (
        authMethod: PostdotAuthenticationMethod,
        projectId: string,
        userId: string
    ): Promise<boolean> =>
        canAccessProjectRole({ access, authMethod, minimumRole: 'editor', projectId, userId })

    /** The mode gate: while off, the marketing routes are indistinguishable from missing. */
    const marketingEnabled = async (projectId: string): Promise<boolean> => {
        const marketing = await manualStore.getProjectMarketing(projectId)
        return marketing !== null && marketing.enabled
    }

    const routeGroup1 = app
        .get(
            '/api/projects/:projectId/marketing',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: Type.Object({ marketing: projectMarketingSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getProjectMarketing',
                    summary: 'Read whether marketing tools are on for a project',
                    tags: ['Projects'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'viewer',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const marketing = await manualStore.getProjectMarketing(params.projectId)
                if (marketing === null) {
                    return status(404, notFound('Project not found'))
                }
                return { marketing: { enabled: marketing.enabled } }
            }
        )
        .patch(
            '/api/projects/:projectId/marketing',
            {
                auth: true,
                params: projectParams,
                body: updateProjectMarketingBody,
                response: {
                    200: Type.Object({ marketing: projectMarketingSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'updateProjectMarketing',
                    summary: 'Turn marketing tools on or off for a project',
                    tags: ['Projects'],
                },
            },
            async ({ authMethod, params, body, status, user }) => {
                if (!(await canWriteMarketing(authMethod, params.projectId, user.id))) {
                    return status(403, forbiddenProjectMutation())
                }
                const project = await manualStore.setProjectMarketing({
                    projectId: params.projectId,
                    subjectId: user.id,
                    enabled: body.enabled,
                })
                if (project === null) {
                    return status(404, notFound('Project not found'))
                }
                return { marketing: { enabled: project.marketingEnabled } }
            }
        )
        .get(
            '/api/projects/:projectId/campaigns',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: campaignListSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listCampaigns',
                    summary: 'List the campaigns of a project',
                    tags: ['Projects'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'viewer',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                if (!(await marketingEnabled(params.projectId))) {
                    return status(404, notFound('Project not found'))
                }
                return { campaigns: [...(await manualStore.listCampaigns(params.projectId))] }
            }
        )
        .post(
            '/api/projects/:projectId/campaigns',
            {
                auth: true,
                params: projectParams,
                body: createCampaignBody,
                response: {
                    201: Type.Object({ campaign: campaignSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'createCampaign',
                    summary: 'Create a campaign in a project',
                    tags: ['Projects'],
                },
            },
            async ({ authMethod, params, body, status, user }) => {
                if (!(await canWriteMarketing(authMethod, params.projectId, user.id))) {
                    return status(403, forbiddenProjectMutation())
                }
                if (!(await marketingEnabled(params.projectId))) {
                    return status(404, notFound('Project not found'))
                }
                const result = await manualStore.createCampaign({
                    projectId: params.projectId,
                    subjectId: user.id,
                    name: body.name,
                    ...(body.color === undefined ? {} : { color: body.color }),
                    ...(body.startsAt === undefined ? {} : { startsAt: body.startsAt }),
                    ...(body.endsAt === undefined ? {} : { endsAt: body.endsAt }),
                })
                if (result.kind === 'not_found') {
                    return status(404, notFound('Project not found'))
                }
                if (result.kind === 'duplicate_name') {
                    return status(409, {
                        error: {
                            code: 'duplicate_name',
                            message: 'A campaign with this name already exists in the project',
                        },
                    })
                }
                return status(201, { campaign: result.campaign })
            }
        )
        .patch(
            '/api/projects/:projectId/campaigns/:campaignId',
            {
                auth: true,
                params: campaignParams,
                body: updateCampaignBody,
                response: {
                    200: Type.Object({ campaign: campaignSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'updateCampaign',
                    summary: 'Update a campaign',
                    tags: ['Projects'],
                },
            },
            async ({ authMethod, params, body, status, user }) => {
                if (!(await canWriteMarketing(authMethod, params.projectId, user.id))) {
                    return status(403, forbiddenProjectMutation())
                }
                if (!(await marketingEnabled(params.projectId))) {
                    return status(404, notFound('Project not found'))
                }
                const result = await manualStore.updateCampaign({
                    projectId: params.projectId,
                    subjectId: user.id,
                    campaignId: params.campaignId,
                    ...(body.name === undefined ? {} : { name: body.name }),
                    ...(body.color === undefined ? {} : { color: body.color }),
                    ...(body.startsAt === undefined ? {} : { startsAt: body.startsAt }),
                    ...(body.endsAt === undefined ? {} : { endsAt: body.endsAt }),
                })
                if (result.kind === 'not_found') {
                    return status(404, notFound('Campaign not found'))
                }
                if (result.kind === 'duplicate_name') {
                    return status(409, {
                        error: {
                            code: 'duplicate_name',
                            message: 'A campaign with this name already exists in the project',
                        },
                    })
                }
                return { campaign: result.campaign }
            }
        )
        .delete(
            '/api/projects/:projectId/campaigns/:campaignId',
            {
                auth: true,
                params: campaignParams,
                response: {
                    200: Type.Object({ campaign: campaignSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'deleteCampaign',
                    summary: 'Delete a campaign; its posts are unassigned',
                    tags: ['Projects'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (!(await canWriteMarketing(authMethod, params.projectId, user.id))) {
                    return status(403, forbiddenProjectMutation())
                }
                if (!(await marketingEnabled(params.projectId))) {
                    return status(404, notFound('Project not found'))
                }
                const result = await manualStore.deleteCampaign({
                    projectId: params.projectId,
                    subjectId: user.id,
                    campaignId: params.campaignId,
                })
                if (result.kind === 'not_found') {
                    return status(404, notFound('Campaign not found'))
                }
                return { campaign: result.campaign }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .get(
            '/api/projects/:projectId/posts/:postId/marketing',
            {
                auth: true,
                params: postMarketingParams,
                response: {
                    200: Type.Object({ marketing: postMarketingSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getPostMarketing',
                    summary: 'Read the campaign and link-tracking opt-out of a post',
                    tags: ['Posts'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'viewer',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                if (!(await marketingEnabled(params.projectId))) {
                    return status(404, notFound('Project not found'))
                }
                const marketing = await manualStore.readPostMarketing(
                    params.projectId,
                    params.postId
                )
                if (marketing === null) {
                    return status(404, notFound('Post not found'))
                }
                return { marketing }
            }
        )
        .patch(
            '/api/projects/:projectId/posts/:postId/marketing',
            {
                auth: true,
                params: postMarketingParams,
                body: setPostMarketingBody,
                response: {
                    200: Type.Object({ marketing: postMarketingSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'updatePostMarketing',
                    summary: 'Assign a post to a campaign or opt it out of link tracking',
                    tags: ['Posts'],
                },
            },
            async ({ authMethod, params, body, status, user }) => {
                if (!(await canWriteMarketing(authMethod, params.projectId, user.id))) {
                    return status(403, forbiddenProjectMutation())
                }
                if (!(await marketingEnabled(params.projectId))) {
                    return status(404, notFound('Project not found'))
                }
                const result = await manualStore.setPostMarketing({
                    projectId: params.projectId,
                    subjectId: user.id,
                    postId: params.postId,
                    campaignId: body.campaignId,
                    utmOptOut: body.utmOptOut,
                })
                if (result.kind === 'not_found') {
                    return status(404, notFound('Post not found'))
                }
                if (result.kind === 'invalid_campaign') {
                    return status(422, {
                        error: {
                            code: 'invalid_campaign',
                            message: 'That campaign does not belong to this project',
                        },
                    })
                }
                const marketing = await manualStore.readPostMarketing(
                    params.projectId,
                    params.postId
                )
                if (marketing === null) {
                    return status(404, notFound('Post not found'))
                }
                return { marketing }
            }
        )
        .post(
            '/api/projects/:projectId/utm-preview',
            {
                auth: true,
                params: projectParams,
                body: utmPreviewBody,
                response: {
                    200: utmPreviewSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'previewTrackedUrl',
                    summary: 'Preview the tracked form of a link for a channel',
                    tags: ['Projects'],
                },
            },
            async ({ authMethod, params, body, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'viewer',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                if (!(await marketingEnabled(params.projectId))) {
                    return status(404, notFound('Project not found'))
                }
                const providerId = await manualStore.readChannelProviderId(
                    params.projectId,
                    body.channelId
                )
                if (providerId === null) {
                    return status(422, {
                        error: {
                            code: 'no_publisher_connection',
                            message: 'That channel has no publisher connection to track through',
                        },
                    })
                }
                let campaignName: string | null = null
                if (body.postId !== undefined) {
                    const postMarketing = await manualStore.readPostMarketing(
                        params.projectId,
                        body.postId
                    )
                    if (postMarketing === null) {
                        return status(404, notFound('Post not found'))
                    }
                    if (postMarketing.utmOptOut) {
                        return { url: body.url, tracked: false }
                    }
                    campaignName = postMarketing.campaignName
                }
                const tracked = composeTrackedUrl(body.url, {
                    source: providerId,
                    medium: 'social',
                    campaign: campaignName,
                })
                return { url: tracked, tracked: tracked !== body.url }
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] & (typeof routeGroup2)['~Routes']
    >(routeGroup2)
}
