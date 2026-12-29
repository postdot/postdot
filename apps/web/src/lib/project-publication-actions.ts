import { toast } from '@postdot/ui/components/toast'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useCallback } from 'react'

import { api, type Publication, type PublicationSummary } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectDateTime } from '@/lib/date-time'
import { useProjectAction } from '@/lib/project-action'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { refreshPublicationResources } from '@/lib/project-resources'
import * as m from '@/paraglide/messages.js'
import { getLocale } from '@/paraglide/runtime.js'

/**
 * The publication actions of the open project. A failure is announced, so an action started
 * from a list or a menu never fails in silence. A surface that shows `error` beside the
 * action itself passes `showsErrors`.
 */
export function useProjectPublicationActions({
    showsErrors = false,
}: { readonly showsErrors?: boolean } = {}) {
    const { project } = useProjectDashboard()
    const queryClient = useQueryClient()
    const { clearError, error, pending, runAction: runInPlace } = useProjectAction()
    const runAction = useCallback(
        (action: () => Promise<void>) =>
            runInPlace(
                action,
                showsErrors ? undefined : message => toast.add({ title: message, type: 'error' })
            ),
        [runInPlace, showsErrors]
    )
    /** For an Undo in a toast: the place the action started from may be gone. */
    const runAnnounced = useCallback(
        (action: () => Promise<void>) =>
            runInPlace(action, message => toast.add({ title: message, type: 'error' })),
        [runInPlace]
    )
    const refreshProject = useCallback(
        () => refreshPublicationResources(queryClient, project.id),
        [queryClient, project.id]
    )
    const handleUndoPublish = useCallback(
        async (publicationId: string, fromToast = false): Promise<boolean> => {
            const undone = await (fromToast ? runAnnounced : runAction)(async () => {
                await api.undoManualPublication(project.id, publicationId)
                await refreshProject()
            })
            if (undone) toast.add({ title: m.publication_publish_undone(), type: 'info' })
            return undone
        },
        [project.id, refreshProject, runAction, runAnnounced]
    )
    const handlePublish = useCallback(
        async (
            publicationId: string,
            externalUrl?: string,
            /** The confirmation shows a refusal itself. */
            confirmed = false
        ): Promise<boolean> => {
            const published = await (confirmed ? runInPlace : runAction)(async () => {
                await api.publishManualPublication(project.id, publicationId, externalUrl)
                await refreshProject()
            })
            // ADR-103 §6: a one-click state change from a list offers undo.
            if (published) {
                toast.add({
                    actionProps: {
                        children: m.common_undo(),
                        onClick: () => void handleUndoPublish(publicationId, true),
                    },
                    timeout: 10_000,
                    title: m.publication_marked_published(),
                    type: 'success',
                })
            }
            return published
        },
        [handleUndoPublish, project.id, refreshProject, runAction, runInPlace]
    )
    const handleRetryPublication = useCallback(
        async (publicationId: string): Promise<boolean> => {
            return runAction(async () => {
                await api.retryFailedPublication(project.id, publicationId)
                await refreshProject()
            })
        },
        [project.id, refreshProject, runAction]
    )
    // Confirming a planned channel promotes it to scheduled: the same draft promote the
    // composer uses, with the planned flag omitted. The summary carries the revision and
    // the updatedAt the endpoint guards on, so a stale list refuses instead of confirming
    // over somebody else's change (QA N4). No toast: the row loses its Planned word, which
    // is the confirmation (the retry handler stays quiet for the same reason).
    const handleConfirmPlanned = useCallback(
        async (publication: PublicationSummary): Promise<boolean> => {
            return runAction(async () => {
                await api.promotePublicationDraft(
                    project.id,
                    publication.id,
                    publication.draftRevision,
                    publication.scheduledAt,
                    undefined,
                    { expectedPublicationUpdatedAt: publication.updatedAt }
                )
                await refreshProject()
            })
        },
        [project.id, refreshProject, runAction]
    )
    const handleDeleteDraftPublication = useCallback(
        async (publicationId: string): Promise<boolean> => {
            return runAction(async () => {
                await api.deleteDraftPublication(project.id, publicationId)
                await refreshProject()
            })
        },
        [project.id, refreshProject, runAction]
    )

    const handleDuplicateDraftPublication = useCallback(
        async (publicationId: string): Promise<Publication | null> => {
            let duplicatedPublication: Publication | null = null
            const succeeded = await runAction(async () => {
                const response = await api.duplicateDraftPublication(project.id, publicationId)
                duplicatedPublication = response.publication
                await refreshProject()
            })
            return succeeded ? duplicatedPublication : null
        },
        [project.id, refreshProject, runAction]
    )
    const handleReschedulePublications = useCallback(
        async (
            publicationIds: readonly string[],
            scheduledAt: number,
            scheduledTimes?: Record<string, number>,
            recurrenceScope?: 'occurrence' | 'following',
            /** The publications as they were, for an action that has no place of its own to undo. */
            options?: { readonly undo: readonly PublicationSummary[] }
        ): Promise<boolean> => {
            const moved = await runAction(async () => {
                await api.reschedulePublications(
                    project.id,
                    publicationIds,
                    scheduledAt,
                    scheduledTimes,
                    undefined,
                    undefined,
                    recurrenceScope
                )
                await refreshProject()
            })
            if (moved && options !== undefined) {
                const previous = Object.fromEntries(
                    options.undo.flatMap(({ id, scheduledAt: before, state }) =>
                        before !== null && before > Date.now() && state !== 'draft'
                            ? [[id, before] as const]
                            : []
                    )
                )
                // Only a move whose every step can be taken back offers to take it back.
                const reversible = Object.keys(previous).length === publicationIds.length
                let notice: string | null = toast.add({
                    ...(reversible
                        ? {
                              actionProps: {
                                  children: m.common_undo(),
                                  onClick: () => {
                                      // A second activation can arrive during the closing animation.
                                      if (notice === null) return
                                      toast.close(notice)
                                      notice = null
                                      void handleReschedulePublications(
                                          publicationIds,
                                          Math.min(...Object.values(previous)),
                                          previous
                                      )
                                  },
                              },
                          }
                        : {}),
                    timeout: 10_000,
                    title: m.calendar_moved({
                        time: formatProjectDateTime(
                            Math.min(scheduledAt, ...Object.values(scheduledTimes ?? {})),
                            project.timeZone,
                            getLocale()
                        ),
                    }),
                    type: 'success',
                })
            }
            return moved
        },
        [project.id, project.timeZone, refreshProject, runAction]
    )
    const handleBulkEditPublications = useCallback(
        async (input: {
            readonly postIds: readonly string[]
            readonly addTagIds?: readonly string[]
            readonly removeTagIds?: readonly string[]
            readonly addChannelIds?: readonly string[]
            readonly removeChannelIds?: readonly string[]
            readonly shift?: { readonly amount: number; readonly unit: 'hours' | 'days' }
        }): Promise<{
            readonly appliedPostIds: readonly string[]
            readonly refused: readonly { readonly postId: string; readonly code: string }[]
        } | null> => {
            let result: {
                readonly appliedPostIds: readonly string[]
                readonly refused: readonly { readonly postId: string; readonly code: string }[]
            } | null = null
            const succeeded = await runAction(async () => {
                result = await api.bulkEditPublications(project.id, input)
                await refreshProject()
            })
            return succeeded ? result : null
        },
        [project.id, refreshProject, runAction]
    )
    const handleRestorePublications = useCallback(
        async (publicationIds: readonly string[]): Promise<boolean> => {
            const restored = await runAction(async () => {
                await api.restorePublications(project.id, publicationIds)
                await refreshProject()
            })
            if (restored) toast.add({ title: m.publication_restored(), type: 'success' })
            return restored
        },
        [project.id, refreshProject, runAction]
    )
    /** The way back stays at hand, in its own words: the former time is not kept. */
    const announceCancelled = useCallback(
        (publicationIds: readonly string[], onRestored?: () => Promise<unknown>) => {
            toast.add({
                title: m.post_cancel_all_done({ count: publicationIds.length }),
                type: 'success',
                timeout: 10_000,
                actionProps: {
                    children: m.publication_restore(),
                    onClick: () =>
                        void handleRestorePublications(publicationIds).then(restored =>
                            restored ? onRestored?.() : undefined
                        ),
                },
            })
        },
        [handleRestorePublications]
    )
    const handleCancelPublications = useCallback(
        async (
            publicationIds: readonly string[],
            onRestored?: () => Promise<unknown>
        ): Promise<boolean> => {
            const cancelled = await runAction(async () => {
                await api.cancelPublications(project.id, publicationIds)
                await refreshProject()
            })
            if (cancelled) announceCancelled(publicationIds, onRestored)
            return cancelled
        },
        [announceCancelled, project.id, refreshProject, runAction]
    )
    // From here to the trash, the confirmation or the list shows the failure itself.
    /** One step for the whole post (UX-743); the dialog named exactly these channels. */
    const handleCancelPost = useCallback(
        async (
            postId: string,
            publicationIds: readonly string[],
            onRestored?: () => Promise<unknown>
        ): Promise<boolean> => {
            const cancelled = await runInPlace(async () => {
                await api.cancelPost(project.id, postId, publicationIds)
                await refreshProject()
            })
            if (cancelled) announceCancelled(publicationIds, onRestored)
            return cancelled
        },
        [announceCancelled, project.id, refreshProject, runInPlace]
    )
    const handleDuplicatePost = useCallback(
        async (postId: string): Promise<string | null> => {
            let duplicatedPostId: string | null = null
            const succeeded = await runAction(async () => {
                duplicatedPostId = (await api.duplicatePost(project.id, postId)).post.id
                await refreshProject()
            })
            return succeeded ? duplicatedPostId : null
        },
        [project.id, refreshProject, runAction]
    )

    /**
     * Moves a post to the trash (ADR-107). The toast offers Undo, as for any one-click change
     * from a list (ADR-103 §6); the trash keeps it for the retention period after that.
     */
    /**
     * `undone` names what a deletion undone from its toast had stopped. It is never rescheduled by
     * itself: it comes back as drafts, where it is seen, rather than cancelled.
     */
    const handleRestorePost = useCallback(
        async (postId: string, undone?: readonly string[]): Promise<boolean> => {
            const drafts = undone !== undefined && undone.length > 0
            const restored = await (undone === undefined ? runInPlace : runAnnounced)(async () => {
                await api.restorePost(project.id, postId)
                if (drafts) await api.restorePublications(project.id, undone)
                await refreshProject()
            })
            if (restored)
                toast.add({
                    title: drafts ? m.publication_restored() : m.post_restore_done(),
                    type: 'success',
                })
            return restored
        },
        [project.id, refreshProject, runAnnounced, runInPlace]
    )
    const handleDeletePost = useCallback(
        async (
            postId: string,
            publishedPublicationIds: readonly string[],
            scheduledPublicationIds: readonly string[]
        ): Promise<boolean> => {
            const deleted = await runInPlace(async () => {
                await api.deletePost(project.id, postId, publishedPublicationIds)
                await refreshProject()
            })
            if (deleted)
                toast.add({
                    actionProps: {
                        children: m.common_undo(),
                        onClick: () => void handleRestorePost(postId, scheduledPublicationIds),
                    },
                    timeout: 10_000,
                    title: m.post_delete_done(),
                    type: 'success',
                })
            return deleted
        },
        [handleRestorePost, project.id, refreshProject, runInPlace]
    )
    const handlePurgePost = useCallback(
        async (postId: string): Promise<boolean> => {
            const purged = await runInPlace(async () => {
                await api.purgePost(project.id, postId)
                await refreshProject()
            })
            if (purged) toast.add({ title: m.post_purge_done(), type: 'success' })
            return purged
        },
        [project.id, refreshProject, runInPlace]
    )

    return {
        clearError,
        error,
        onCancelPost: handleCancelPost,
        onDeletePost: handleDeletePost,
        onRestorePost: handleRestorePost,
        onPurgePost: handlePurgePost,
        onDuplicatePost: handleDuplicatePost,
        pending,
        onPublish: handlePublish,
        onUndoPublish: handleUndoPublish,
        onRetryPublication: handleRetryPublication,
        onConfirmPlanned: handleConfirmPlanned,
        onDeleteDraftPublication: handleDeleteDraftPublication,
        onDuplicateDraftPublication: handleDuplicateDraftPublication,
        onBulkEditPublications: handleBulkEditPublications,
        onCancelPublications: handleCancelPublications,
        onRestorePublications: handleRestorePublications,
        onReschedulePublications: handleReschedulePublications,
    }
}

/** The project policy and what the person may do with posts under it (ADR-107). */
export function useProjectPostPolicy(projectId: string, enabled = true) {
    return useQuery({
        queryKey: projectQueryKeys.postPolicy(projectId),
        queryFn: () => api.getProjectPolicy(projectId),
        enabled,
        staleTime: 30_000,
    })
}

/** The posts in the trash and how long they stay there (ADR-107). */
export function useTrashedPosts(projectId: string, enabled = true) {
    return useQuery({
        queryKey: projectQueryKeys.trashedPosts(projectId),
        queryFn: () => api.listTrashedPosts(projectId),
        enabled,
        staleTime: 30_000,
    })
}
