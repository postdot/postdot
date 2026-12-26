import {
    DomainInvariantError,
    maximumLatePostLimitMinutes,
    minimumLatePostLimitMinutes,
} from '@postdot/core'
import type { AccessStore, InstallationTrashSettingsStore, TrashedPost } from '@postdot/db'
import {
    isValidPostRetentionDays,
    maximumPostRetentionDays,
    minimumPostRetentionDays,
} from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import { errorResponse } from './models'
import type { AuthenticatedElysia, ManualStore } from './types'

/**
 * Deleting posts (ADR-107): a recoverable trash with a retention period, the project policy that
 * lets editors remove published posts from Postdot, and the installation retention setting.
 * Removing a post from Postdot never removes it from the platform it was published on.
 */

const dayMs = 24 * 60 * 60 * 1000

const postParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
})

const trashedPostSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    title: Type.Union([Type.String(), Type.Null()]),
    sourceExcerpt: Type.Union([Type.String(), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    deletedAt: Type.Integer({ minimum: 0 }),
    purgeAt: Type.Integer({ minimum: 0 }),
    deletedBy: Type.Union([
        Type.Object({ id: Type.String({ minLength: 1 }), displayName: Type.String() }),
        Type.Null(),
    ]),
    publications: Type.Array(
        Type.Object({
            id: Type.String({ minLength: 1 }),
            channelId: Type.String({ minLength: 1 }),
            channelName: Type.String(),
            state: Type.Enum([
                'draft',
                'planned',
                'scheduled',
                'ready',
                'publishing',
                'published',
                'failed',
                'ambiguous',
                'cancelled',
            ]),
            deliveryMode: Type.Enum(['manual', 'automatic']),
            scheduledAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
            publishedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
            externalUrl: Type.Union([Type.String(), Type.Null()]),
        })
    ),
})

const latePostLimit = Type.Union(
    [
        Type.Integer({
            minimum: minimumLatePostLimitMinutes,
            maximum: maximumLatePostLimitMinutes,
        }),
        Type.Null(),
    ],
    {
        description:
            'How many minutes after its planned time an automatic post may still leave. Later than that it stops with state failed and waits for a person, who publishes it now, picks a new time or cancels it. null always publishes. 360 by default.',
    }
)
export const projectPostPolicySchema = Type.Object({
    editorsCanRemovePublishedPosts: Type.Boolean(),
    latePostLimitMinutes: latePostLimit,
})
const updateProjectPostPolicyBody = Type.Partial(projectPostPolicySchema, { minProperties: 1 })

const projectPolicyResponse = Type.Object({
    policy: projectPostPolicySchema,
    /** What the caller may do with posts in this project, for interfaces to offer. */
    permissions: Type.Object({
        canDeletePosts: Type.Boolean(),
        canRemovePublishedPosts: Type.Boolean(),
        canPurgePosts: Type.Boolean(),
        canChangePolicy: Type.Boolean(),
    }),
})

export const trashSettingsSchema = Type.Object({
    postRetentionDays: Type.Integer({
        minimum: minimumPostRetentionDays,
        maximum: maximumPostRetentionDays,
    }),
})

const notFound = { error: { code: 'not_found', message: 'Post not found' } }
const notInTrash = { error: { code: 'not_found', message: 'Post not found in the trash' } }
const editorRequired = {
    error: { code: 'forbidden', message: 'An editor project role is required to delete posts' },
}
const ownerRequired = {
    error: {
        code: 'forbidden',
        message: 'Only project owners can delete posts forever',
    },
}
const adminRequired = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}

function publishedForbidden(publicationIds: readonly string[]) {
    return {
        error: {
            code: 'published_post_removal_forbidden',
            message:
                'Only project owners can remove a post with a published channel, unless the project lets editors do it',
            publicationIds: [...publicationIds],
        },
    }
}

function withPurgeAt(post: TrashedPost, retentionDays: number) {
    return {
        ...post,
        publications: [...post.publications],
        purgeAt: post.deletedAt + retentionDays * dayMs,
    }
}

export function registerPostTrashRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    trashSettings: InstallationTrashSettingsStore,
    options: { readonly onWorkScheduled?: () => void } = {}
) {
    async function roleOf(projectId: string, userId: string) {
        return (await access.getProjectMembership(projectId, userId))?.role ?? null
    }

    async function canChangePolicy(projectId: string, userId: string) {
        if ((await roleOf(projectId, userId)) === 'owner') return true
        const workspaceId = await access.getProjectWorkspaceId(projectId)
        return workspaceId !== null && (await access.canManageWorkspace(workspaceId, userId))
    }

    const routeGroup1 = app
        .delete(
            '/api/projects/:projectId/posts/:postId',
            {
                auth: true,
                detail: {
                    operationId: 'deletePost',
                    summary: 'Move a post to the trash',
                    tags: ['Posts'],
                    description:
                        'Moves the post to the trash, where it stays for the installation retention period (30 days by default) before it is deleted forever. Channels still scheduled are cancelled in the same step, with their usual publication.cancelled events, and a pending retry of a failed channel is cancelled. Refused with post_sending while a channel is being sent and with post_needs_answer while a channel waits for someone to record what happened. Removing a post with a published channel requires a project owner, or an editor when the project policy editorsCanRemovePublishedPosts is on; it removes the post from Postdot only, never from the platform. Pass expectedPublishedPublicationIds (the published channels the person confirmed) to refuse with write_conflict when that set changed meanwhile. Emits post.deleted. API keys need publication:delete.',
                },
                params: postParams,
                body: Type.Optional(
                    Type.Object({
                        expectedPublishedPublicationIds: Type.Optional(
                            Type.Array(Type.String({ minLength: 1 }), {
                                maxItems: 100,
                                uniqueItems: true,
                            })
                        ),
                    })
                ),
                response: {
                    200: Type.Object({ post: trashedPostSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
            },
            async ({ params, body, user, status }) => {
                const role = await roleOf(params.projectId, user.id)
                if (role !== 'owner' && role !== 'editor') return status(403, editorRequired)
                let result
                try {
                    result = await manualStore.deletePost({
                        ...params,
                        subjectId: user.id,
                        actorRole: role,
                        expectedPublishedPublicationIds: body?.expectedPublishedPublicationIds,
                    })
                } catch (error) {
                    if (error instanceof DomainInvariantError && error.code === 'claim_mismatch') {
                        return status(409, {
                            error: {
                                code: 'write_conflict',
                                message: 'This post changed while deleting it; try again',
                            },
                        })
                    }
                    throw error
                }
                switch (result.kind) {
                    case 'not_found':
                        return status(404, notFound)
                    case 'in_trash':
                        return status(409, {
                            error: { code: 'post_in_trash', message: 'This post is in the trash' },
                        })
                    case 'sending':
                        return status(409, {
                            error: {
                                code: 'post_sending',
                                message: 'A channel is being sent; try again in a moment',
                                publicationIds: [...result.publicationIds],
                            },
                        })
                    case 'needs_answer':
                        return status(409, {
                            error: {
                                code: 'post_needs_answer',
                                message:
                                    'A channel is waiting for someone to record what happened; settle it before deleting the post',
                                publicationIds: [...result.publicationIds],
                            },
                        })
                    case 'published_forbidden':
                        return status(403, publishedForbidden(result.publicationIds))
                    case 'published_changed':
                        return status(409, {
                            error: {
                                code: 'write_conflict',
                                message:
                                    'The published channels of this post changed; review it again',
                                publicationIds: [...result.publicationIds],
                            },
                        })
                    case 'deleted': {
                        options.onWorkScheduled?.()
                        const { postRetentionDays } = await trashSettings.read()
                        return { post: withPurgeAt(result.post, postRetentionDays) }
                    }
                }
            }
        )
        .post(
            '/api/projects/:projectId/posts/:postId/restore',
            {
                auth: true,
                detail: {
                    operationId: 'restorePost',
                    summary: 'Restore a post from the trash',
                    tags: ['Posts'],
                    description:
                        'Brings the post back exactly as it was. Cancelled channels stay cancelled and nothing is rescheduled. A post with a published channel needs the same authority as removing it. Emits post.restored. API keys need publication:delete.',
                },
                params: postParams,
                response: {
                    200: Type.Object({ restored: Type.Literal(true) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
            },
            async ({ params, user, status }) => {
                const role = await roleOf(params.projectId, user.id)
                if (role !== 'owner' && role !== 'editor') return status(403, editorRequired)
                const result = await manualStore.restorePost({
                    ...params,
                    subjectId: user.id,
                    actorRole: role,
                })
                if (result.kind === 'not_found') return status(404, notInTrash)
                if (result.kind === 'published_forbidden')
                    return status(403, publishedForbidden(result.publicationIds))
                return { restored: true as const }
            }
        )
        .post(
            '/api/projects/:projectId/posts/:postId/purge',
            {
                auth: true,
                detail: {
                    operationId: 'purgePost',
                    summary: 'Delete a post in the trash forever',
                    tags: ['Posts'],
                    description:
                        'Deletes a post that is in the trash, with its channels and their history, at once instead of at the end of the retention period. It cannot be undone, and it never removes anything from a platform. Delivery counts stay in analytics. Project owners only. API keys need publication:permanently_delete.',
                },
                params: postParams,
                response: {
                    200: Type.Object({ purged: Type.Literal(true) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
            },
            async ({ params, user, status }) => {
                if ((await roleOf(params.projectId, user.id)) !== 'owner')
                    return status(403, ownerRequired)
                const result = await manualStore.purgePost({ ...params, subjectId: user.id })
                if (result.kind === 'not_found') return status(404, notInTrash)
                return { purged: true as const }
            }
        )
        .get(
            '/api/projects/:projectId/trash/posts',
            {
                auth: true,
                detail: {
                    operationId: 'listTrashedPosts',
                    summary: 'List the posts in the trash',
                    tags: ['Posts'],
                    description:
                        'Lists deleted posts, most recently deleted first, with who deleted them, when, when they will be deleted forever, and their channels.',
                },
                params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
                response: {
                    200: Type.Object({
                        posts: Type.Array(trashedPostSchema),
                        retentionDays: Type.Integer({ minimum: 1 }),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
            },
            async ({ params, user, status }) => {
                const posts = await manualStore.listTrashedPosts(params.projectId, user.id)
                if (posts === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const { postRetentionDays } = await trashSettings.read()
                return {
                    posts: posts.map(post => withPurgeAt(post, postRetentionDays)),
                    retentionDays: postRetentionDays,
                }
            }
        )
        .get(
            '/api/projects/:projectId/policy',
            {
                auth: true,
                detail: {
                    operationId: 'getProjectPolicy',
                    summary: 'Read the project policy',
                    tags: ['Projects'],
                    description:
                        'Reads the project policy settings and what the caller may do under them.',
                },
                params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
                response: {
                    200: projectPolicyResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
            },
            async ({ params, user, status }) => {
                const policy = await manualStore.getProjectPostPolicy(params.projectId)
                if (policy === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const role = await roleOf(params.projectId, user.id)
                const editing = role === 'owner' || role === 'editor'
                return {
                    policy,
                    permissions: {
                        canDeletePosts: editing,
                        canRemovePublishedPosts:
                            role === 'owner' ||
                            (role === 'editor' && policy.editorsCanRemovePublishedPosts),
                        canPurgePosts: role === 'owner',
                        canChangePolicy: await canChangePolicy(params.projectId, user.id),
                    },
                }
            }
        )
        .put(
            '/api/projects/:projectId/policy',
            {
                auth: true,
                detail: {
                    operationId: 'updateProjectPolicy',
                    summary: 'Update the project policy',
                    tags: ['Projects'],
                    description:
                        'Changes the project policy settings; what is left out stays as it is. latePostLimitMinutes says how late a planned post may still leave. editorsCanRemovePublishedPosts lets project editors delete and restore posts with a published channel; it is off by default and the platform copy always stays. Project owners, and workspace owners or administrators, only. Each change is recorded in the audit journal. API keys need project:access_manage.',
                },
                params: Type.Object({ projectId: Type.String({ minLength: 1 }) }),
                body: updateProjectPostPolicyBody,
                response: {
                    200: Type.Object({ policy: projectPostPolicySchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
            },
            async ({ params, body, user, status }) => {
                if (!(await canChangePolicy(params.projectId, user.id)))
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'Only project owners can change the project policy',
                        },
                    })
                const policy = await manualStore.updateProjectPostPolicy({
                    projectId: params.projectId,
                    subjectId: user.id,
                    ...body,
                })
                if (policy === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                return { policy }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .get(
            '/api/settings/trash',
            {
                auth: true,
                response: {
                    200: trashSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'getTrashSettings',
                    summary: 'Read how long deleted posts stay in the trash',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                const { postRetentionDays } = await trashSettings.read()
                return { postRetentionDays }
            }
        )
        .put(
            '/api/settings/trash',
            {
                auth: true,
                body: trashSettingsSchema,
                response: {
                    200: trashSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'saveTrashSettings',
                    summary: 'Change how long deleted posts stay in the trash',
                    tags: ['Configuration'],
                    description:
                        'Sets the number of days a deleted post stays in the trash before it is deleted forever, for every project. A shorter period applies at once to posts already in the trash.',
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                if (!isValidPostRetentionDays(body.postRetentionDays))
                    return status(422, {
                        error: {
                            code: 'invalid_input',
                            message: `The retention must be between ${minimumPostRetentionDays} and ${maximumPostRetentionDays} days`,
                        },
                    })
                const saved = await trashSettings.write({
                    postRetentionDays: body.postRetentionDays,
                })
                return { postRetentionDays: saved.postRetentionDays }
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] & (typeof routeGroup2)['~Routes']
    >(routeGroup2)
}
