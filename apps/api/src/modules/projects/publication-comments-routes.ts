import type { AccessStore, DatabaseHandle, PublicationCommentStore } from '@postdot/db'
import { Type } from 'typebox'
import { Value } from 'typebox/value'

import type { createProviderCommentsReaders } from '../../providers/comments-readers'
import type { PublisherRuntime } from '../publishers/runtime'
import { canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { errorResponse, publicationParams } from './models'
import {
    publicationCommentsResponseSchema,
    publicationCommentSnapshotSchema,
    commentFailureSchema,
    type PublicationCommentsResponse,
} from './publication-comments-models'
import type { AuthenticatedElysia, ManualStore } from './types'

/** One newly seen comment on a publication, offered to automation event triggers. */
export interface CommentReceivedEvent {
    readonly projectId: string
    readonly publicationId: string
    /** The platform comment identity; stable across refreshes. */
    readonly commentId: string
    readonly authorHandle: string | null
    readonly text: string
    readonly externalUrl: string | null
    readonly publishedAt: number | null
}

export function registerPublicationCommentsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: {
        store: PublicationCommentStore
        manual: ManualStore
        access: AccessStore
        publisher?: PublisherRuntime
        database?: DatabaseHandle
        readers: ReturnType<typeof createProviderCommentsReaders>
        now?: () => number
        /**
         * Notified (best-effort) for each comment a refresh sees for the
         * first time. Failures are swallowed: a refresh must never fail
         * because automation dispatch did.
         */
        onCommentReceived?: (event: CommentReceivedEvent) => void | Promise<void>
    }
) {
    const { readers } = options
    const now = options.now ?? Date.now
    async function identity(projectId: string, publicationId: string, subjectId: string) {
        const editor = await options.manual.getPublicationEditorState(
            projectId,
            publicationId,
            subjectId
        )
        if (editor === null || editor.publication.state !== 'published') return null
        const execution = editor.profile.profile.execution
        const rootUri = editor.publication.externalId
        if (execution.kind !== 'built_in' || rootUri === null) return null
        const base = { projectId, publicationId, subjectId, externalId: rootUri }
        const reader = readers.find(reader => reader.id === execution.contractId)
        const source = reader?.resolve(rootUri, editor.publication.externalUrl, {
            projectId,
            publicationId,
            channelId: editor.publication.channelId,
            subjectId,
            externalId: rootUri,
            externalUrl: editor.publication.externalUrl,
            executionMode: editor.channel.executionMode ?? 'automatic',
            publisher: options.publisher,
            database: options.database,
        })
        return reader && source
            ? {
                  ...base,
                  provider: reader.id,
                  rootUri: source.rootUri,
                  importedAt: editor.publication.importedAt ?? null,
                  ...('externalUrl' in source ? { externalUrl: source.externalUrl } : {}),
                  ...('accessStatus' in source ? { accessStatus: source.accessStatus } : {}),
                  refresh: source.refresh,
              }
            : null
    }

    async function stored(
        input: NonNullable<Awaited<ReturnType<typeof identity>>>
    ): Promise<PublicationCommentsResponse | null> {
        const row = await options.store.read(input)
        if (row === undefined) return null
        const decoded: unknown =
            row?.snapshotJson === null || row === null ? null : JSON.parse(row.snapshotJson)
        if (decoded !== null && !Value.Check(publicationCommentSnapshotSchema, decoded)) {
            throw new Error('Stored comment snapshot is invalid')
        }
        const snapshot = decoded
        const accessStatus = input.accessStatus ? await input.accessStatus() : 'ok'
        return {
            publicationId: input.publicationId,
            provider: input.provider,
            snapshot,
            lastAttemptAt: row?.lastAttemptAt ?? null,
            lastError:
                row?.lastError !== null &&
                row?.lastError !== undefined &&
                Value.Check(commentFailureSchema, row.lastError)
                    ? row.lastError
                    : null,
            ...(accessStatus === 'application_disabled' ? { applicationDisabled: true } : {}),
            ...(accessStatus === 'reconnect_required' ? { reconnectRequired: true } : {}),
            ...(accessStatus === 'destination_changed' ? { destinationChanged: true } : {}),
        }
    }
    const response = {
        200: publicationCommentsResponseSchema,
        400: errorResponse,
        401: errorResponse,
        403: errorResponse,
        404: errorResponse,
        422: errorResponse,
    }
    return app
        .get(
            '/api/projects/:projectId/publications/:publicationId/comments',
            {
                auth: true,
                params: publicationParams,
                response,
                detail: {
                    operationId: 'getPublicationComments',
                    summary: 'Read the stored comment snapshot',
                    tags: ['Publications'],
                },
            },
            async ({ params, user, status }) => {
                const input = await identity(params.projectId, params.publicationId, user.id)
                const result = input === null ? null : await stored(input)
                return (
                    result ??
                    status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Supported published publication not found',
                        },
                    })
                )
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/comments/refresh',
            {
                auth: true,
                params: publicationParams,
                body: Type.Object({}),
                response,
                detail: {
                    operationId: 'refreshPublicationComments',
                    summary: 'Refresh the latest public comment snapshot',
                    tags: ['Publications'],
                },
            },
            async ({ params, user, authMethod, status }) => {
                if (
                    !(await canAccessProjectRole({
                        access: options.access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                )
                    return status(403, forbiddenProjectMutation())
                const input = await identity(params.projectId, params.publicationId, user.id)
                if (input === null)
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Supported published publication not found',
                        },
                    })
                const accessStatus = input.accessStatus ? await input.accessStatus() : 'ok'
                if (accessStatus !== 'ok') {
                    const current = await stored(input)
                    return (
                        current ??
                        status(404, {
                            error: {
                                code: 'not_found',
                                message: 'Supported published publication not found',
                            },
                        })
                    )
                }
                const attemptedAt = now()
                const previousIds = new Set<string>()
                if (options.onCommentReceived !== undefined) {
                    const previous = await options.store.read(input).catch(() => undefined)
                    if (
                        previous !== undefined &&
                        previous !== null &&
                        previous.snapshotJson !== null
                    ) {
                        try {
                            const decoded: unknown = JSON.parse(previous.snapshotJson)
                            if (
                                decoded !== null &&
                                typeof decoded === 'object' &&
                                Value.Check(publicationCommentSnapshotSchema, decoded)
                            ) {
                                for (const comment of decoded.comments) previousIds.add(comment.id)
                            }
                        } catch {
                            // An unreadable previous snapshot just means every
                            // readable comment looks new; duplicate suppression still applies.
                        }
                    }
                }
                const refreshed = await input.refresh(attemptedAt)
                const { read, snapshot } = refreshed
                const keepSnapshot =
                    read.kind === 'unavailable' &&
                    !['blocked', 'not_found', 'disabled'].includes(read.availability)
                const saved = await options.store.saveAttempt({
                    ...input,
                    lastAttemptAt: attemptedAt,
                    snapshotJson: keepSnapshot ? null : JSON.stringify(snapshot),
                    lastError:
                        keepSnapshot && read.kind === 'unavailable' ? read.availability : null,
                })
                if (saved && !keepSnapshot && options.onCommentReceived !== undefined) {
                    for (const comment of snapshot.comments) {
                        if (previousIds.has(comment.id)) continue
                        if (comment.availability !== 'available') continue
                        // What was said before a past post was brought is not news (SPEC-030).
                        if (
                            input.importedAt !== null &&
                            (comment.createdAt ?? 0) < input.importedAt
                        )
                            continue
                        const text = comment.text?.trim() ?? ''
                        if (text.length === 0) continue
                        try {
                            await options.onCommentReceived({
                                projectId: params.projectId,
                                publicationId: params.publicationId,
                                commentId: comment.id,
                                authorHandle: comment.authorHandle,
                                text,
                                externalUrl: comment.externalUrl,
                                publishedAt: comment.createdAt,
                            })
                        } catch {
                            // Automation dispatch must never fail the refresh.
                        }
                    }
                }
                const result = saved ? await stored(input) : null
                return (
                    result ??
                    status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Supported published publication not found',
                        },
                    })
                )
            }
        )
}
