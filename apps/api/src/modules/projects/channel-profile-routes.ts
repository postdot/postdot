import { ChannelProfileValidationError } from '@postdot/core'
import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import {
    describeChannelProfileUpgrade,
    resolveBuiltInChannelProfile,
    resolveBuiltInChannelProfilePreset,
} from './channel-profile-presets'
import {
    activateChannelProfileBody,
    channelProfileActivationSchema,
    channelProfileAssessmentSchema,
    channelProfileStateSchema,
    channelProfileUpgradeSchema,
    channelProfileVersionParams,
    channelProfileVersionSchema,
    channelParams,
    errorResponse,
    resolveChannelProfile,
    saveChannelProfileDraftBody,
    upgradeChannelProfileBody,
} from './models'
import { profileDraftErrorResponse, profileValidationFeedback } from './profile-validation-feedback'
import type { AuthenticatedElysia, ManualStore } from './types'

export function registerChannelProfileRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore
) {
    return app
        .get(
            '/api/projects/:projectId/channels/:channelId/profile',
            {
                auth: true,
                params: channelParams,
                response: {
                    200: channelProfileStateSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getChannelProfileState',
                    summary: 'Get the active and draft profile for a channel',
                    tags: ['Channels'],
                },
            },
            async ({ params, status, user }) => {
                const profile = await manualStore.getChannelProfileState(
                    params.projectId,
                    params.channelId,
                    user.id
                )
                if (profile === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                return {
                    ...profile,
                    ...describeChannelProfileUpgrade(profile.active),
                }
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/profile/upgrade',
            {
                auth: true,
                body: upgradeChannelProfileBody,
                params: channelParams,
                response: {
                    200: channelProfileUpgradeSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'upgradeChannelProfile',
                    summary: 'Upgrade a channel to the current shipped profile preset',
                    description:
                        'Without a body, upgrades a built-in channel to its current shipped preset. With `profile`, gives a channel published by hand with generic content rules the built-in profile of that platform: it keeps being published by hand, and its drafts and scheduled publications keep their text as the first message.',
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
                const current = await manualStore.getChannelProfileState(
                    params.projectId,
                    params.channelId,
                    user.id
                )
                if (current === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                if (current.channel.state !== 'active') {
                    return status(409, {
                        error: {
                            code: 'invalid_transition',
                            message: `Cannot upgrade the profile of an ${current.channel.state} channel`,
                        },
                    })
                }
                if (body?.profile !== undefined) {
                    const target = resolveBuiltInChannelProfile(body.profile)
                    if (target === undefined || target.execution.kind === 'manual') {
                        return status(400, {
                            error: {
                                code: 'no_shipped_preset',
                                message: `No built-in platform profile is named ${body.profile}`,
                            },
                        })
                    }
                    if (current.active.profile.execution.kind !== 'manual') {
                        return status(409, {
                            error: {
                                code: 'invalid_transition',
                                message:
                                    'Only a channel published by hand with generic content rules can take a platform profile',
                            },
                        })
                    }
                    if (current.draft !== null) {
                        return status(409, {
                            error: {
                                code: 'profile_draft_exists',
                                message:
                                    'This channel has an uncommitted profile draft; activate it before changing its platform',
                            },
                        })
                    }
                    const converted = await manualStore.convertChannelProfile({
                        projectId: params.projectId,
                        channelId: params.channelId,
                        subjectId: user.id,
                        profile: target,
                    })
                    if (converted === null) {
                        return status(404, {
                            error: { code: 'not_found', message: 'Channel not found' },
                        })
                    }
                    return {
                        upgraded: true,
                        channel: converted.channel,
                        profile: converted.profile,
                        assessment: converted.assessment,
                        shippedPreset: { id: target.id, version: target.version },
                    }
                }
                const preset = resolveBuiltInChannelProfilePreset(current.active)
                if (preset === null) {
                    return status(400, {
                        error: {
                            code: 'no_shipped_preset',
                            message: 'This channel does not use a built-in shipped profile preset',
                        },
                    })
                }
                const shippedPreset = { id: preset.id, version: preset.version }
                const { upgradeAvailable } = describeChannelProfileUpgrade(current.active)
                if (!upgradeAvailable) {
                    return {
                        upgraded: false,
                        channel: current.channel,
                        profile: current.active,
                        assessment: null,
                        shippedPreset,
                    }
                }
                if (current.draft !== null) {
                    return status(409, {
                        error: {
                            code: 'profile_draft_exists',
                            message:
                                'This channel has an uncommitted profile draft; activate it before upgrading',
                        },
                    })
                }
                const draft = await manualStore.createChannelProfileDraft({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    subjectId: user.id,
                    profile: preset.profile,
                    expectedRevision: 0,
                })
                if (draft === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                const activated = await manualStore.activateChannelProfile({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    profileVersionId: draft.id,
                    subjectId: user.id,
                    expectedRevision: draft.revision,
                })
                if (activated === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                return {
                    upgraded: true,
                    channel: activated.channel,
                    profile: activated.profile,
                    assessment: activated.assessment,
                    shippedPreset,
                }
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/profile-drafts',
            {
                auth: true,
                body: saveChannelProfileDraftBody,
                params: channelParams,
                response: {
                    200: Type.Object({ profile: channelProfileVersionSchema }),
                    400: profileDraftErrorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'saveChannelProfileDraft',
                    summary: 'Create or update a channel profile draft',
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
                let profile
                try {
                    profile = await manualStore.createChannelProfileDraft({
                        projectId: params.projectId,
                        channelId: params.channelId,
                        subjectId: user.id,
                        profile: resolveChannelProfile(body.profile),
                        expectedRevision: body.expectedRevision,
                    })
                } catch (error) {
                    if (error instanceof ChannelProfileValidationError) {
                        return status(400, profileValidationFeedback(error))
                    }
                    throw error
                }
                if (profile === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                return { profile }
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/profile-drafts/:profileVersionId/preview',
            {
                auth: true,
                params: channelProfileVersionParams,
                response: {
                    200: Type.Object({ assessment: channelProfileAssessmentSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'previewChannelProfileActivation',
                    summary: 'Preview the impact of activating a channel profile draft',
                    tags: ['Channels'],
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
                const assessment = await manualStore.previewChannelProfileActivation({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    profileVersionId: params.profileVersionId,
                    subjectId: user.id,
                })
                if (assessment === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                return { assessment }
            }
        )
        .post(
            '/api/projects/:projectId/channels/:channelId/profile-drafts/:profileVersionId/activate',
            {
                auth: true,
                body: activateChannelProfileBody,
                params: channelProfileVersionParams,
                response: {
                    200: channelProfileActivationSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'activateChannelProfile',
                    summary: 'Activate a channel profile draft',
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
                const result = await manualStore.activateChannelProfile({
                    projectId: params.projectId,
                    channelId: params.channelId,
                    profileVersionId: params.profileVersionId,
                    subjectId: user.id,
                    expectedRevision: body.expectedRevision,
                })
                if (result === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Channel not found' },
                    })
                }
                return result
            }
        )
}
