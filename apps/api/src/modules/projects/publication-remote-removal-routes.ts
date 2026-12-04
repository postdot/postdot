import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse, publicationParams, publicationRemoteRemovalSchema } from './models'
import type { PublicationRemoteRemovalService } from './publication-remote-removal-service'
import type { AuthenticatedElysia } from './types'

const forbiddenEditor = {
    error: {
        code: 'published_post_removal_forbidden',
        message:
            'Only project owners can remove a published post from the platform, unless the project lets editors do it',
    },
}

export function registerPublicationRemoteRemovalRoutes<
    const Routes extends Record<string, unknown>,
>(
    app: AuthenticatedElysia<Routes>,
    options: {
        readonly remoteRemoval: PublicationRemoteRemovalService
        readonly access: AccessStore
    }
) {
    return app.post(
        '/api/projects/:projectId/publications/:publicationId/remove-remote',
        {
            auth: true,
            detail: {
                operationId: 'removePublicationFromPlatform',
                summary: 'Remove a published publication from its platform',
                tags: ['Publications'],
                description:
                    'Removes a published channel version from the remote platform, on channels whose provider supports it. Thread publications remove every recorded message. On DEV, returns the article to draft. On a Custom HTTP channel with retraction enabled, sends its configured request. Deleting something already gone on the platform succeeds idempotently. Keeps the post and publication record in Postdot (separate from moving the post to the trash). Requires a project owner, or an editor when the project policy editorsCanRemovePublishedPosts is enabled. Emits publication.removed on success. API keys need publication:remove_remote.',
            },
            params: publicationParams,
            body: Type.Optional(
                Type.Object({
                    expectedExternalId: Type.Optional(
                        Type.String({ minLength: 1, maxLength: 2048 })
                    ),
                })
            ),
            response: {
                200: Type.Object({
                    remoteRemoval: publicationRemoteRemovalSchema,
                    alreadyGone: Type.Boolean(),
                }),
                400: errorResponse,
                401: errorResponse,
                403: errorResponse,
                404: errorResponse,
                409: errorResponse,
                422: errorResponse,
            },
        },
        async ({ params, body, user, status }) => {
            const role =
                (await options.access.getProjectMembership(params.projectId, user.id))?.role ?? null
            if (role !== 'owner' && role !== 'editor') {
                return status(403, forbiddenEditor)
            }

            const result = await options.remoteRemoval.removeFromPlatform({
                projectId: params.projectId,
                publicationId: params.publicationId,
                subjectId: user.id,
                actorRole: role,
                expectedExternalId: body?.expectedExternalId,
            })

            switch (result.kind) {
                case 'not_found':
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                case 'project_inactive':
                    return status(409, {
                        error: {
                            code: 'project_archived',
                            message:
                                'Archived projects cannot remove published posts from platforms',
                        },
                    })
                case 'forbidden':
                    return status(403, forbiddenEditor)
                case 'not_published':
                    return status(409, {
                        error: {
                            code: 'publication_not_published',
                            message:
                                'Only published channel versions can be removed from the platform',
                        },
                    })
                case 'unsupported':
                    return status(409, {
                        error: {
                            code: 'remote_removal_unsupported',
                            message: result.message,
                        },
                    })
                case 'platform_review_required':
                    return status(409, {
                        error: {
                            code: result.kind,
                            message:
                                'Review the uncertain action on the platform before trying again',
                        },
                    })
                case 'in_progress':
                    return status(409, {
                        error: {
                            code: 'remote_removal_in_progress',
                            message: 'A platform removal is already in progress for this channel',
                        },
                    })
                case 'external_id_mismatch':
                    return status(409, {
                        error: {
                            code: 'write_conflict',
                            message:
                                'The published identifier for this channel changed; refresh and review before removing',
                        },
                    })
                case 'missing_external_id':
                    return status(409, {
                        error: {
                            code: 'missing_external_id',
                            message: 'No remote post identifier is recorded for this publication',
                        },
                    })
                case 'destination_changed':
                    return status(409, {
                        error: {
                            code: 'destination_changed',
                            message:
                                'This channel is now connected to a different account than the one that published this post; remove it on the platform directly',
                        },
                    })
                case 'completed':
                    return {
                        remoteRemoval: result.remoteRemoval,
                        alreadyGone: result.alreadyGone,
                    }
            }
        }
    )
}
