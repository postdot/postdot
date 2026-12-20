import {
    ChannelProfileValidationError,
    maxAssistantAllowedDomains,
    normalizeAssistantAllowedDomains,
} from '@postdot/core'
import type { AccessStore, AssistantDueStore, InstallationLabsSettingsStore } from '@postdot/db'
import { mapSequential } from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import { requireLabsFeature } from '../labs/gate'
import { apiKeyHasCapability } from './api-key-permissions'
import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { createChannelAccessPolicy } from './channel-access-policy'
import { describeChannelProfileUpgrade } from './channel-profile-presets'
import {
    attachChannelBody,
    attachedChannelParams,
    channelOccupancyQuery,
    channelOccupancyResponse,
    channelSharingConflictResponse,
    channelSharingMutationResponse,
    channelSharingResponse,
    transferChannelManagementBody,
    withdrawChannelBody,
    channelSchema,
    channelListItemSchema,
    channelDeletedSchema,
    channelLifecycleBody,
    channelLifecycleConflictResponse,
    createChannelBody,
    errorResponse,
    channelParams,
    projectParams,
    renameChannelBody,
    resolveChannelProfile,
} from './models'
import { profileDraftErrorResponse, profileValidationFeedback } from './profile-validation-feedback'
import type { AuthenticatedElysia, ManualStore } from './types'

type SharingResult = Awaited<ReturnType<ManualStore['sharedChannels']['attach']>>

type SharingOutcome =
    | { readonly kind: 'not_found' }
    | {
          readonly kind: 'conflict'
          readonly body: {
              readonly error: {
                  readonly code: 'stale_revision' | 'retirement_required'
                  readonly message: string
                  readonly revision: number
              }
          }
      }
    | {
          readonly kind: 'ok'
          readonly body: { readonly result: 'changed' | 'unchanged'; readonly revision: number }
      }

function sharingOutcome(result: SharingResult): SharingOutcome {
    switch (result.kind) {
        case 'not_found':
            return { kind: 'not_found' } as const
        case 'stale':
            return {
                kind: 'conflict',
                body: {
                    error: {
                        code: 'stale_revision',
                        message: 'The channel changed; reload it and retry',
                        revision: result.revision,
                    },
                },
            } as const
        case 'retirement_required':
            return {
                kind: 'conflict',
                body: {
                    error: {
                        code: 'retirement_required',
                        message: 'Withdrawing the last project requires archiving the channel',
                        revision: result.revision,
                    },
                },
            } as const
        case 'unchanged':
        case 'changed':
            return {
                kind: 'ok',
                body: { result: result.kind, revision: result.revision },
            } as const
    }
}

export function registerChannelRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    onWorkScheduled: (() => void) | undefined,
    assistantDue: AssistantDueStore,
    labsSettings: Pick<InstallationLabsSettingsStore, 'isEnabled'>
) {
    const sharingContext = (input: {
        readonly apiKeyPermissions: Parameters<
            typeof createChannelAccessPolicy
        >[0]['apiKeyPermissions']
        readonly apiKeyProjectIds: Parameters<
            typeof createChannelAccessPolicy
        >[0]['apiKeyProjectIds']
        readonly authMethod: Parameters<typeof createChannelAccessPolicy>[0]['authMethod']
        readonly projectId: string
        readonly userId: string
    }) =>
        manualStore.sharedChannels.contextFor({
            subjectId: input.userId,
            contextProjectId: input.projectId,
            authorization: createChannelAccessPolicy({
                access,
                userId: input.userId,
                authMethod: input.authMethod,
                apiKeyProjectIds: input.apiKeyProjectIds,
                apiKeyPermissions: input.apiKeyPermissions,
            }),
        })

    const slotSchema = Type.Object({
        weekday: Type.Integer({ minimum: 0, maximum: 6 }),
        minuteOfDay: Type.Integer({ minimum: 0, maximum: 1439 }),
    })
    const cadenceSchema = Type.Object({
        channelId: Type.String(),
        revision: Type.Integer(),
        timeZone: Type.String(),
        dailyMax: Type.Union([Type.Integer(), Type.Null()]),
        weeklyMax: Type.Union([Type.Integer(), Type.Null()]),
        minimumIntervalMs: Type.Union([Type.Integer(), Type.Null()]),
        slots: Type.Array(slotSchema),
    })
    const autonomyModeSchema = Type.Union([Type.Literal('confirm'), Type.Literal('autonomous')])
    const instructionBodySchema = Type.Object({
        instruction: Type.String({ minLength: 1, maxLength: 4000 }),
        browserProfile: Type.String({ pattern: '^[a-z0-9][a-z0-9-]{0,39}$' }),
        autonomyMode: Type.Optional(autonomyModeSchema),
        allowedDomains: Type.Optional(
            Type.Array(Type.String({ minLength: 1, maxLength: 253 }), {
                maxItems: maxAssistantAllowedDomains,
            })
        ),
    })
    const instructionResponseSchema = Type.Object({
        instruction: Type.String({ minLength: 1, maxLength: 4000 }),
        browserProfile: Type.String({ pattern: '^[a-z0-9][a-z0-9-]{0,39}$' }),
        autonomyMode: autonomyModeSchema,
        allowedDomains: Type.Array(Type.String({ minLength: 1, maxLength: 253 }), {
            maxItems: maxAssistantAllowedDomains,
        }),
    })
    const dueForbidden = Type.Object({
        error: Type.Object({
            code: Type.String(),
            message: Type.String(),
            featureId: Type.Optional(Type.String()),
        }),
    })
    const dueResponse = {
        200: Type.Object({ settings: Type.Union([instructionResponseSchema, Type.Null()]) }),
        400: errorResponse,
        401: errorResponse,
        403: dueForbidden,
        404: errorResponse,
    }
    const duePath = '/api/projects/:projectId/channels/:channelId/assistant-instruction'
    const dueChannel = async (input: Parameters<typeof sharingContext>[0], id: string) => {
        const ctx = await sharingContext(input)
        const channels = ctx
            ? await manualStore.sharedChannels.listProject(ctx, input.projectId, false)
            : null
        return channels?.find(
            channel =>
                channel.id === id &&
                channel.canManage &&
                channel.executionMode === 'manual' &&
                channel.management.kind === 'project' &&
                channel.management.project?.id === input.projectId
        )
    }
    const dueUnavailable = {
        error: {
            code: 'not_found',
            message: 'Manage an active manual channel to set instructions',
        },
    }
    const routeGroup1 = app
        .get(
            duePath,
            {
                auth: true,
                params: channelParams,
                response: dueResponse,
                detail: {
                    operationId: 'getChannelAssistantInstruction',
                    summary: 'Read the Assistant instruction for a manual channel',
                    description:
                        'Assistant browser publishing is a Labs feature: this route answers 403 `labs_feature_disabled` until an administrator turns on `assistant-browser`.',
                    tags: ['Channels'],
                },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const blocked = await requireLabsFeature(labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                const { projectId, channelId } = params
                const channel = await dueChannel(
                    {
                        projectId,
                        userId: user.id,
                        authMethod,
                        apiKeyPermissions,
                        apiKeyProjectIds,
                    },
                    channelId
                )
                if (!channel) return status(404, dueUnavailable)
                const saved = await assistantDue.read(projectId, channelId)
                return {
                    settings: saved
                        ? {
                              instruction: saved.instruction,
                              browserProfile: saved.browserProfile,
                              autonomyMode: saved.autonomyMode,
                              allowedDomains: [...saved.allowedDomains],
                          }
                        : null,
                }
            }
        )
        .put(
            duePath,
            {
                auth: true,
                params: channelParams,
                body: Type.Object({ settings: Type.Union([instructionBodySchema, Type.Null()]) }),
                response: dueResponse,
                detail: {
                    operationId: 'setChannelAssistantInstruction',
                    summary: 'Set the Assistant instruction for future manual publications',
                    description:
                        'Assistant browser publishing is a Labs feature: this route answers 403 `labs_feature_disabled` until an administrator turns on `assistant-browser`.',
                    tags: ['Channels'],
                },
            },
            async ({
                params,
                body,
                status,
                user,
                authMethod,
                apiKeyId,
                apiKeyPermissions,
                apiKeyProjectIds,
            }) => {
                const blocked = await requireLabsFeature(labsSettings, 'assistant-browser')
                if (blocked !== null) return status(403, blocked)
                if (
                    body.settings !== null &&
                    authMethod === 'user_api_key' &&
                    !apiKeyHasCapability(apiKeyPermissions ?? null, 'publication:dispatch')
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const { projectId, channelId } = params
                const channel = await dueChannel(
                    {
                        projectId,
                        userId: user.id,
                        authMethod,
                        apiKeyPermissions,
                        apiKeyProjectIds,
                    },
                    channelId
                )
                if (!channel) return status(404, dueUnavailable)
                const instruction = body.settings?.instruction.trim()
                let settings: {
                    instruction: string
                    browserProfile: string
                    autonomyMode: 'confirm' | 'autonomous'
                    allowedDomains: string[]
                } | null = null
                if (instruction && body.settings) {
                    const normalizedDomains = normalizeAssistantAllowedDomains(
                        body.settings.allowedDomains
                    )
                    if (!normalizedDomains.ok) {
                        return status(400, {
                            error: {
                                code: 'invalid_allowed_domains',
                                message: normalizedDomains.message,
                            },
                        })
                    }
                    settings = {
                        instruction,
                        browserProfile: body.settings.browserProfile,
                        autonomyMode: body.settings.autonomyMode ?? 'confirm',
                        allowedDomains: normalizedDomains.domains,
                    }
                }
                await assistantDue.save(
                    projectId,
                    channelId,
                    settings && {
                        ...settings,
                        userId: user.id,
                        createdByApiKeyId:
                            authMethod === 'user_api_key' ? (apiKeyId ?? null) : null,
                    }
                )
                return { settings }
            }
        )
        .get(
            '/api/projects/:projectId/channels/:channelId/cadence',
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
                    operationId: 'getChannelCadence',
                    summary: 'Read optional channel cadence',
                    tags: ['Channels'],
                },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const ctx = await sharingContext({
                    projectId: params.projectId,
                    userId: user.id,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const result = ctx
                    ? await manualStore.sharedChannels.getCadence(ctx, params.channelId)
                    : null
                return (
                    result ??
                    status(404, { error: { code: 'not_found', message: 'Channel not found' } })
                )
            }
        )
        .put(
            '/api/projects/:projectId/channels/:channelId/cadence',
            {
                auth: true,
                params: channelParams,
                body: Type.Object({
                    expectedRevision: Type.Integer({ minimum: 0 }),
                    timeZone: Type.Optional(Type.String()),
                    dailyMax: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
                    weeklyMax: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
                    minimumIntervalMs: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
                    slots: Type.Optional(Type.Array(slotSchema)),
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
                    operationId: 'configureChannelCadence',
                    summary: 'Configure optional channel cadence',
                    tags: ['Channels'],
                },
            },
            async ({
                params,
                body,
                status,
                user,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds,
            }) => {
                const ctx = await sharingContext({
                    projectId: params.projectId,
                    userId: user.id,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const result = ctx
                    ? await manualStore.sharedChannels.configureCadence(ctx, {
                          ...body,
                          channelId: params.channelId,
                      })
                    : null
                if (result) onWorkScheduled?.()
                return (
                    result ??
                    status(404, { error: { code: 'not_found', message: 'Channel not found' } })
                )
            }
        )
        .post(
            '/api/projects/:projectId/channels/find-slots',
            {
                auth: true,
                params: projectParams,
                body: Type.Object({
                    channelIds: Type.Array(Type.String({ minLength: 1 }), {
                        minItems: 1,
                        maxItems: 50,
                    }),
                    from: Type.Optional(Type.String({ minLength: 1 })),
                    count: Type.Optional(Type.Integer({ minimum: 1, maximum: 20 })),
                }),
                response: {
                    200: Type.Object({
                        hasSlots: Type.Boolean(),
                        exhausted: Type.Boolean(),
                        slots: Type.Array(Type.Object({ at: Type.Integer() })),
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'findFreeChannelSlots',
                    summary: 'Find the next free posting slots for channels',
                    description:
                        'Returns the earliest instants that are a weekly slot on every slot-bearing channel, free of existing publications, and within every channel cadence limit. Slots are read in each channel cadence time zone. hasSlots is false when no requested channel defines slots; exhausted is true when fewer than count slots are free within eight weeks.',
                    tags: ['Channels'],
                },
            },
            async ({
                params,
                body,
                status,
                user,
                authMethod,
                apiKeyPermissions,
                apiKeyProjectIds,
            }) => {
                const fromMs = body.from === undefined ? Date.now() : Date.parse(body.from)
                if (!Number.isFinite(fromMs)) {
                    return status(400, {
                        error: { code: 'invalid_input', message: 'from must be an ISO 8601 date' },
                    })
                }
                const ctx = await sharingContext({
                    projectId: params.projectId,
                    userId: user.id,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const result = ctx
                    ? await manualStore.sharedChannels.findFreeSlots(ctx, {
                          channelIds: body.channelIds,
                          fromMs,
                          count: body.count ?? 1,
                      })
                    : null
                return (
                    result ??
                    status(404, { error: { code: 'not_found', message: 'Channel not found' } })
                )
            }
        )
        .get(
            '/api/projects/:projectId/channels',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: Type.Object({ channels: Type.Array(channelListItemSchema) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listProjectChannels',
                    summary: 'List channels in a project',
                    tags: ['Channels'],
                },
            },
            async ({ params, status, user, authMethod, apiKeyPermissions, apiKeyProjectIds }) => {
                const channels = await manualStore.listChannels(params.projectId, user.id, {
                    includeActiveProfile: true,
                })
                if (channels === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const ctx = await sharingContext({
                    projectId: params.projectId,
                    userId: user.id,
                    authMethod,
                    apiKeyPermissions,
                    apiKeyProjectIds,
                })
                const views = ctx
                    ? await manualStore.sharedChannels.listProject(ctx, params.projectId, true)
                    : null
                return {
                    channels: channels.map(({ activeProfile, ...channel }) => ({
                        ...channel,
                        canManage: views?.find(view => view.id === channel.id)?.canManage ?? false,
                        // Lets Studio mark channels whose shipped rules have a newer version
                        // without reading every channel's profile (GH #48).
                        profileUpgradeAvailable:
                            activeProfile === undefined
                                ? false
                                : describeChannelProfileUpgrade({
                                      origin: activeProfile.origin,
                                      profileId: activeProfile.id,
                                      version: activeProfile.version,
                                      profile: activeProfile,
                                  }).upgradeAvailable,
                    })),
                }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .post(
            '/api/projects/:projectId/channels',
            {
                auth: true,
                body: createChannelBody,
                params: projectParams,
                response: {
                    201: Type.Object({ channel: channelSchema }),
                    400: profileDraftErrorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'createProjectChannel',
                    summary: 'Create a channel in a project',
                    tags: ['Channels'],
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
                let channel
                try {
                    channel = await manualStore.createChannel({
                        projectId: params.projectId,
                        subjectId: user.id,
                        name: body.name,
                        profile: resolveChannelProfile(body.profile),
                        executionMode: body.executionMode,
                    })
                } catch (error) {
                    if (error instanceof ChannelProfileValidationError) {
                        return status(400, profileValidationFeedback(error))
                    }
                    throw error
                }
                if (channel === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return status(201, { channel })
            }
        )
        .patch(
            '/api/projects/:projectId/channels/:channelId',
            {
                auth: true,
                body: renameChannelBody,
                params: channelParams,
                response: {
                    200: Type.Object({ channel: channelSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'renameProjectChannel',
                    summary: 'Rename a channel in a project',
                    tags: ['Channels'],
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
                const channel = await manualStore.renameChannel({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    subjectId: user.id,
                    name: body.name,
                    expectedRevision: body.expectedRevision,
                })
                if (channel === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                return { channel }
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/archive',
            {
                auth: true,
                body: channelLifecycleBody,
                params: channelParams,
                response: {
                    200: Type.Object({ channel: channelSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: Type.Union([channelLifecycleConflictResponse, errorResponse]),
                },
                detail: {
                    operationId: 'archiveProjectChannel',
                    summary: 'Archive a channel in a project',
                    tags: ['Channels'],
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
                const result = await manualStore.archiveChannel({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    subjectId: user.id,
                    expectedRevision: body.expectedRevision,
                })
                if (result === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                if (result.kind === 'blocked') {
                    return status(409, {
                        error: {
                            code: 'channel_lifecycle_conflict',
                            message: 'The channel cannot be archived while these blockers exist',
                            blockers: result.blockers,
                        },
                    })
                }
                return { channel: result.channel }
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/restore',
            {
                auth: true,
                body: channelLifecycleBody,
                params: channelParams,
                response: {
                    200: Type.Object({ channel: channelSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'restoreProjectChannel',
                    summary: 'Restore an archived channel in a project',
                    tags: ['Channels'],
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
                const result = await manualStore.restoreChannel({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    subjectId: user.id,
                    expectedRevision: body.expectedRevision,
                })
                if (result === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                if (result.kind === 'blocked') {
                    return status(409, {
                        error: {
                            code: 'channel_lifecycle_conflict',
                            message: 'The channel cannot be restored while these blockers exist',
                            blockers: result.blockers,
                        },
                    })
                }
                return { channel: result.channel }
            }
        )
        .delete(
            '/api/projects/:projectId/channels/:channelId',
            {
                auth: true,
                body: channelLifecycleBody,
                params: channelParams,
                response: {
                    200: channelDeletedSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: Type.Union([channelLifecycleConflictResponse, errorResponse]),
                },
                detail: {
                    operationId: 'deleteProjectChannel',
                    summary: 'Delete an empty archived channel',
                    tags: ['Channels'],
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
                const result = await manualStore.deleteChannel({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    subjectId: user.id,
                    expectedRevision: body.expectedRevision,
                })
                if (result === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                if (result.kind === 'blocked') {
                    return status(409, {
                        error: {
                            code: 'channel_lifecycle_conflict',
                            message: 'The channel cannot be deleted while these blockers exist',
                            blockers: result.blockers,
                        },
                    })
                }
                return { deleted: true }
            }
        )
        .get(
            '/api/projects/:projectId/channel-occupancy',
            {
                auth: true,
                params: projectParams,
                query: channelOccupancyQuery,
                response: {
                    200: channelOccupancyResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listProjectChannelOccupancy',
                    summary: 'List time taken on shared channels by other projects',
                    description:
                        'Projects the caller can read are described in full; every other project is anonymous. Drafts, cancelled and failed work are never reported.',
                    tags: ['Channels'],
                },
            },
            async ({
                apiKeyPermissions,
                apiKeyProjectIds,
                authMethod,
                params,
                query,
                status,
                user,
            }) => {
                if (query.to <= query.from) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const ctx = await sharingContext({
                    apiKeyPermissions,
                    apiKeyProjectIds,
                    authMethod,
                    projectId: params.projectId,
                    userId: user.id,
                })
                const occupancy = ctx
                    ? await manualStore.sharedChannels.occupancy(ctx, params.projectId, query)
                    : null
                if (occupancy === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return { occupancy: [...occupancy] }
            }
        )
    const routeGroup3 = widenAuthenticatedElysia(routeGroup2)
        .get(
            '/api/projects/:projectId/channels/:channelId/sharing',
            {
                auth: true,
                params: channelParams,
                response: {
                    200: channelSharingResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getProjectChannelSharing',
                    summary: 'Read how a channel is shared with other projects',
                    description:
                        'Lists only projects the caller can read; unreadable projects are neither named nor counted.',
                    tags: ['Channels'],
                },
            },
            async ({ apiKeyPermissions, apiKeyProjectIds, authMethod, params, status, user }) => {
                const ctx = await sharingContext({
                    apiKeyPermissions,
                    apiKeyProjectIds,
                    authMethod,
                    projectId: params.projectId,
                    userId: user.id,
                })
                const view = ctx
                    ? (
                          await manualStore.sharedChannels.listProject(ctx, params.projectId, true)
                      )?.find(channel => channel.id === params.channelId)
                    : undefined
                const usages = ctx
                    ? await manualStore.sharedChannels.listProjectUsages(
                          ctx,
                          params.channelId,
                          true
                      )
                    : null
                if (!view || usages === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                return {
                    channel: {
                        id: view.id,
                        revision: view.revision,
                        shared: view.shared,
                        attachmentState: view.attachmentState,
                        attachmentRevision: view.attachmentRevision,
                        canManage: view.canManage,
                        canShare: view.canShare,
                        canWithdraw: view.canWithdraw,
                        management: view.management,
                    },
                    usages: await mapSequential(usages, async usage => ({
                        ...usage,
                        canAcceptManagement: await ctx!.authorization.authorizeProject(
                            usage.projectId,
                            'accept_channel_management'
                        ),
                    })),
                }
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/attachments',
            {
                auth: true,
                params: channelParams,
                body: attachChannelBody,
                response: {
                    200: channelSharingMutationResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: channelSharingConflictResponse,
                },
                detail: {
                    operationId: 'attachProjectChannel',
                    summary: 'Let another project use a channel',
                    description:
                        'The target project gains publication use, not connection management. Occupied times become visible, anonymously, across attached projects.',
                    tags: ['Channels'],
                },
            },
            async ({
                apiKeyPermissions,
                apiKeyProjectIds,
                authMethod,
                body,
                params,
                status,
                user,
            }) => {
                const ctx = await sharingContext({
                    apiKeyPermissions,
                    apiKeyProjectIds,
                    authMethod,
                    projectId: params.projectId,
                    userId: user.id,
                })
                if (!ctx) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                const outcome = sharingOutcome(
                    await manualStore.sharedChannels.attach(ctx, {
                        channelId: params.channelId,
                        projectId: body.projectId,
                        expectedRevision: body.expectedRevision,
                    })
                )
                if (outcome.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                if (outcome.kind === 'conflict') return status(409, outcome.body)
                return outcome.body
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/attachments/:attachedProjectId/withdraw',
            {
                auth: true,
                params: attachedChannelParams,
                body: withdrawChannelBody,
                response: {
                    200: channelSharingMutationResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: channelSharingConflictResponse,
                },
                detail: {
                    operationId: 'withdrawProjectChannel',
                    summary: 'Withdraw a project from a channel',
                    description:
                        'Closes new use and preserves history and started effects. Withdrawing the last project requires lastAttachment: archive.',
                    tags: ['Channels'],
                },
            },
            async ({
                apiKeyPermissions,
                apiKeyProjectIds,
                authMethod,
                body,
                params,
                status,
                user,
            }) => {
                const ctx = await sharingContext({
                    apiKeyPermissions,
                    apiKeyProjectIds,
                    authMethod,
                    projectId: params.projectId,
                    userId: user.id,
                })
                if (!ctx) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                const outcome = sharingOutcome(
                    await manualStore.sharedChannels.detach(ctx, {
                        channelId: params.channelId,
                        projectId: params.attachedProjectId,
                        expectedRevision: body.expectedRevision,
                        lastAttachment: body.lastAttachment,
                    })
                )
                if (outcome.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                if (outcome.kind === 'conflict') return status(409, outcome.body)
                return outcome.body
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/management',
            {
                auth: true,
                params: channelParams,
                body: transferChannelManagementBody,
                response: {
                    200: channelSharingMutationResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: channelSharingConflictResponse,
                },
                detail: {
                    operationId: 'transferProjectChannelManagement',
                    summary: 'Change the project that manages a channel',
                    tags: ['Channels'],
                },
            },
            async ({
                apiKeyPermissions,
                apiKeyProjectIds,
                authMethod,
                body,
                params,
                status,
                user,
            }) => {
                const ctx = await sharingContext({
                    apiKeyPermissions,
                    apiKeyProjectIds,
                    authMethod,
                    projectId: params.projectId,
                    userId: user.id,
                })
                if (!ctx) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                const outcome = sharingOutcome(
                    await manualStore.sharedChannels.transferManagement(ctx, {
                        channelId: params.channelId,
                        projectId: body.projectId,
                        expectedRevision: body.expectedRevision,
                    })
                )
                if (outcome.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                if (outcome.kind === 'conflict') return status(409, outcome.body)
                return outcome.body
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] &
            (typeof routeGroup2)['~Routes'] &
            (typeof routeGroup3)['~Routes']
    >(routeGroup3)
}
