import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { createChannelAccessPolicy } from './channel-access-policy'
import {
    channelSharingResponse,
    channelSharingMutationResponse,
    errorResponse,
    attachChannelBody,
    transferChannelManagementBody,
    withdrawChannelBody,
} from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

const params = Type.Object({ workspaceId: Type.String({ minLength: 1 }) })
const channelParams = Type.Object({
    ...params.properties,
    channelId: Type.String({ minLength: 1 }),
})
const managementSchema = channelSharingResponse.properties.channel.properties.management
const channelSchema = Type.Object({
    id: Type.String(),
    workspaceId: Type.String(),
    name: Type.String(),
    profileVersionId: Type.String(),
    profileId: Type.String(),
    connectionState: Type.Union([
        Type.Literal('active'),
        Type.Literal('reconnect_required'),
        Type.Literal('revoked'),
        Type.Literal('none'),
    ]),
    state: Type.Union([Type.Literal('active'), Type.Literal('archived')]),
    archivedAt: Type.Union([Type.Integer(), Type.Null()]),
    websiteUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    imageUrl: Type.Optional(Type.Union([Type.String(), Type.Null()])),
    imageSource: Type.Optional(
        Type.Union([
            Type.Literal('upload'),
            Type.Literal('url'),
            Type.Literal('favicon'),
            Type.Null(),
        ])
    ),
    executionMode: Type.Optional(Type.Union([Type.Literal('automatic'), Type.Literal('manual')])),
    revision: Type.Integer(),
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
    shared: Type.Boolean(),
    canManage: Type.Boolean(),
    canShare: Type.Boolean(),
    management: managementSchema,
    usages: channelSharingResponse.properties.usages,
})
const cadenceSchema = Type.Object({
    channelId: Type.String(),
    revision: Type.Integer(),
    timeZone: Type.String(),
    dailyMax: Type.Union([Type.Integer(), Type.Null()]),
    weeklyMax: Type.Union([Type.Integer(), Type.Null()]),
    minimumIntervalMs: Type.Union([Type.Integer(), Type.Null()]),
    slots: Type.Array(
        Type.Object({
            weekday: Type.Integer({ minimum: 0, maximum: 6 }),
            minuteOfDay: Type.Integer({ minimum: 0, maximum: 1439 }),
        })
    ),
})

export function registerWorkspaceChannelRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manual: ManualStore,
    access: AccessStore,
    onWorkScheduled?: () => void
) {
    const context = async (
        input: Omit<Parameters<typeof createChannelAccessPolicy>[0], 'access'> & {
            workspaceId: string
            displayName: string
        }
    ) => {
        const authorization = createChannelAccessPolicy({ ...input, access })
        // Membership alone reveals no channels: every returned row and project uses the policy.
        if (!(await access.canAccessWorkspace(input.workspaceId, input.userId))) return null
        return manual.sharedChannels.workspaceContextFor({
            ...input,
            displayName:
                (await access.getInstanceMembership(input.userId))?.name ?? input.displayName,
            subjectId: input.userId,
            authorization,
        })
    }
    const notFound = { error: { code: 'not_found', message: 'Channel or workspace not found' } }
    const mutation = (result: Awaited<ReturnType<ManualStore['sharedChannels']['attach']>>) => {
        if (result.kind === 'stale')
            return {
                error: {
                    code: 'stale_revision',
                    message: 'The channel changed; reload it and retry',
                },
            }
        if (result.kind === 'retirement_required')
            return {
                error: {
                    code: 'retirement_required',
                    message: 'Withdrawing the last project requires archiving the channel',
                },
            }
        if (result.kind === 'not_found') return notFound
        return { result: result.kind, revision: result.revision }
    }
    const conflict = errorResponse
    const routeOptions = {
        auth: true as const,
        params: channelParams,
        response: {
            200: channelSharingMutationResponse,
            401: errorResponse,
            403: errorResponse,
            404: errorResponse,
            409: conflict,
        },
    }
    return app
        .get(
            '/api/workspaces/:workspaceId/channels',
            {
                auth: true,
                params,
                query: Type.Object({ includeArchived: Type.Optional(Type.Boolean()) }),
                response: {
                    200: Type.Object({
                        channels: Type.Array(channelSchema),
                        projects: Type.Array(
                            Type.Object({
                                id: Type.String(),
                                name: Type.String(),
                                timeZone: Type.String(),
                                clientId: Type.Union([Type.String(), Type.Null()]),
                                canCreate: Type.Boolean(),
                                canAttach: Type.Boolean(),
                            })
                        ),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listWorkspaceChannels',
                    summary: 'List authorized workspace channels and visible project usage',
                    tags: ['Channels'],
                },
            },
            async ({
                params,
                query,
                user,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds,
                status,
            }) => {
                if (!(await access.canAccessWorkspace(params.workspaceId, user.id)))
                    return status(404, notFound)
                const authorization = createChannelAccessPolicy({
                    access,
                    userId: user.id,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const ctx = await manual.sharedChannels.workspaceContextFor({
                    workspaceId: params.workspaceId,
                    displayName: (await access.getInstanceMembership(user.id))?.name ?? user.name,
                    subjectId: user.id,
                    authorization,
                })
                const workspaceProjects = await manual.listProjectsForWorkspace(params.workspaceId)
                const readableMap = await authorization.authorizeProjects(
                    workspaceProjects.map(p => p.id),
                    'read_channels'
                )
                const readable = workspaceProjects.filter(p => readableMap.get(p.id) === true)
                const readableIds = readable.map(p => p.id)
                const [creatableMap, attachableMap] =
                    readableIds.length === 0
                        ? [new Map<string, boolean>(), new Map<string, boolean>()]
                        : await Promise.all([
                              authorization.authorizeProjects(readableIds, 'create_channels'),
                              authorization.authorizeProjects(readableIds, 'attach_channels'),
                          ])
                const projects = readable.map(p => ({
                    id: p.id,
                    name: p.name,
                    timeZone: p.timeZone,
                    clientId: p.clientId,
                    canCreate: creatableMap.get(p.id) === true,
                    canAttach: attachableMap.get(p.id) === true,
                }))
                if (authMethod === 'user_api_key' && !ctx) return status(404, notFound)
                // One batched read for the page, then one batched decision for
                // every project it mentions: the listing costs the same number
                // of reads whether the workspace owns one channel or many.
                const channels = ctx
                    ? await manual.sharedChannels.listWorkspace(
                          ctx,
                          params.workspaceId,
                          query.includeArchived
                      )
                    : []
                const accepted = await authorization.authorizeProjects(
                    [
                        ...new Set(
                            channels.flatMap(channel =>
                                channel.usages.map(usage => usage.projectId)
                            )
                        ),
                    ],
                    'accept_channel_management'
                )
                return {
                    projects,
                    channels: channels.map(channel => ({
                        ...channel,
                        usages: channel.usages.map(usage => ({
                            ...usage,
                            canAcceptManagement: accepted.get(usage.projectId) === true,
                        })),
                    })),
                }
            }
        )
        .post(
            '/api/workspaces/:workspaceId/channels/:channelId/attachments',
            {
                ...routeOptions,
                body: attachChannelBody,
                detail: {
                    operationId: 'attachWorkspaceChannel',
                    summary: 'Attach a workspace channel to an authorized project',
                    tags: ['Channels'],
                },
            },
            async ({
                params,
                body,
                user,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds,
                status,
            }) => {
                const ctx = await context({
                    ...params,
                    userId: user.id,
                    displayName: user.name,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                if (
                    !ctx ||
                    !(await manual.sharedChannels.isWorkspaceChannel(
                        ctx,
                        params.workspaceId,
                        params.channelId
                    ))
                )
                    return status(404, notFound)
                const result = mutation(
                    await manual.sharedChannels.attach(ctx, {
                        ...body,
                        channelId: params.channelId,
                    })
                )
                return 'error' in result
                    ? status(result.error.code === 'not_found' ? 404 : 409, result)
                    : result
            }
        )
        .post(
            '/api/workspaces/:workspaceId/channels/:channelId/withdraw',
            {
                ...routeOptions,
                body: Type.Object({
                    ...withdrawChannelBody.properties,
                    projectId: Type.String({ minLength: 1 }),
                }),
                detail: {
                    operationId: 'withdrawWorkspaceChannel',
                    summary: 'Withdraw a project from a workspace channel',
                    tags: ['Channels'],
                },
            },
            async ({
                params,
                body,
                user,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds,
                status,
            }) => {
                const ctx = await context({
                    ...params,
                    userId: user.id,
                    displayName: user.name,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                if (
                    !ctx ||
                    !(await manual.sharedChannels.isWorkspaceChannel(
                        ctx,
                        params.workspaceId,
                        params.channelId
                    ))
                )
                    return status(404, notFound)
                const result = mutation(
                    await manual.sharedChannels.detach(ctx, {
                        ...body,
                        channelId: params.channelId,
                    })
                )
                return 'error' in result
                    ? status(result.error.code === 'not_found' ? 404 : 409, result)
                    : result
            }
        )
        .post(
            '/api/workspaces/:workspaceId/channels/:channelId/management',
            {
                ...routeOptions,
                body: transferChannelManagementBody,
                detail: {
                    operationId: 'transferWorkspaceChannelManagement',
                    summary: 'Explicitly transfer or recover channel management',
                    tags: ['Channels'],
                },
            },
            async ({
                params,
                body,
                user,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds,
                status,
            }) => {
                const ctx = await context({
                    ...params,
                    userId: user.id,
                    displayName: user.name,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                if (
                    !ctx ||
                    !(await manual.sharedChannels.isWorkspaceChannel(
                        ctx,
                        params.workspaceId,
                        params.channelId
                    ))
                )
                    return status(404, notFound)
                const result = mutation(
                    await manual.sharedChannels.transferManagement(ctx, {
                        ...body,
                        channelId: params.channelId,
                    })
                )
                return 'error' in result
                    ? status(result.error.code === 'not_found' ? 404 : 409, result)
                    : result
            }
        )
        .get(
            '/api/workspaces/:workspaceId/channels/:channelId/cadence',
            {
                auth: true,
                params: channelParams,
                response: {
                    200: Type.Object({
                        rules: Type.Union([cadenceSchema, Type.Null()]),
                        canManage: Type.Boolean(),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getWorkspaceChannelCadence',
                    summary: 'Read workspace channel cadence',
                    tags: ['Channels'],
                },
            },
            async ({ params, user, authMethod, apiKeyPermissions, apiKeyProjectIds, status }) => {
                const ctx = await context({
                    ...params,
                    userId: user.id,
                    displayName: user.name,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                if (
                    !ctx ||
                    !(await manual.sharedChannels.isWorkspaceChannel(
                        ctx,
                        params.workspaceId,
                        params.channelId
                    ))
                )
                    return status(404, notFound)
                return (
                    (await manual.sharedChannels.getCadence(ctx, params.channelId)) ??
                    status(404, notFound)
                )
            }
        )
        .put(
            '/api/workspaces/:workspaceId/channels/:channelId/cadence',
            {
                auth: true,
                params: channelParams,
                body: Type.Object({
                    expectedRevision: Type.Integer({ minimum: 0 }),
                    timeZone: Type.Optional(Type.String()),
                    dailyMax: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
                    weeklyMax: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
                    minimumIntervalMs: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
                    slots: Type.Optional(
                        Type.Array(
                            Type.Object({
                                weekday: Type.Integer({ minimum: 0, maximum: 6 }),
                                minuteOfDay: Type.Integer({ minimum: 0, maximum: 1439 }),
                            })
                        )
                    ),
                }),
                response: {
                    200: cadenceSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'configureWorkspaceChannelCadence',
                    summary: 'Configure workspace channel cadence',
                    tags: ['Channels'],
                },
            },
            async ({
                params,
                body,
                user,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds,
                status,
            }) => {
                const ctx = await context({
                    ...params,
                    userId: user.id,
                    displayName: user.name,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                if (
                    !ctx ||
                    !(await manual.sharedChannels.isWorkspaceChannel(
                        ctx,
                        params.workspaceId,
                        params.channelId
                    ))
                )
                    return status(404, notFound)
                const result = await manual.sharedChannels.configureCadence(ctx, {
                    ...body,
                    channelId: params.channelId,
                })
                if (result) onWorkScheduled?.()
                return result ?? status(404, notFound)
            }
        )
}
