import {
    adaptSourceContentToProfile,
    applyTargetFieldValues,
    createSubmissionNames,
} from '@postdot/core'
import { toast } from '@postdot/ui/components/toast'
import { useQueryClient } from '@tanstack/react-query'
import {
    createContext,
    useContext,
    useEffect,
    useRef,
    type Context,
    type FormEvent,
    type ReactNode,
} from 'react'

import { usePostComposition } from '@/components/post-composer/use-post-composition'
import { api, type Publication } from '@/lib/api'
import { withThreadMessages } from '@/lib/composer-thread'
import { useDashboardGlobal, useProjectDashboard } from '@/lib/dashboard-context'
import {
    dateTimeLocalErrorMessage,
    parseDateTimeLocal,
    type DateTimeLocalError,
} from '@/lib/date-time'
import { useProjectAction } from '@/lib/project-action'
import { useProjectChannelActions } from '@/lib/project-channel-actions'
import { refreshPublicationResources } from '@/lib/project-resources'
import { useProjectTagActions } from '@/lib/project-tags'
import { createPublicationTarget } from '@/lib/publication-authoring'
import { randomId } from '@/lib/random-id'
import * as m from '@/paraglide/messages.js'
import { preservesEmptyHeadline } from '@/providers/preserve-empty-headline'

export type PublicationCreationMode = 'draft' | 'planned' | 'schedule' | 'now'

export interface ComposerDraftConsumption {
    readonly expectedRevision: number
    readonly expectedDraftId: string
}

function useComposerSession() {
    const { project, channels, activeChannels, access } = useProjectDashboard()
    const userId = useDashboardGlobal().session.user.id
    const queryClient = useQueryClient()
    const { error, pending, setError, runAction } = useProjectAction()
    const tagActions = useProjectTagActions(project.id)
    const composition = usePostComposition(() => ({
        publicationTargets: [createPublicationTarget(activeChannels[0], project.timeZone)],
    }))
    const {
        postTitle,
        postContent,
        sourceMedia,
        publicationTargets,
        publicationTagIds,
        onPostTitleChange: setPostTitle,
        onPostContentChange: setPostContent,
        onSourceMediaChange: setSourceMedia,
        onSourceGifChange: setSourceGif,
        onPublicationTargetsChange: setPublicationTargets,
        onPublicationTagIdsChange: setPublicationTagIds,
        sourceGif,
    } = composition
    const channelActions = useProjectChannelActions(channelId => {
        setPublicationTargets(current =>
            current.map((target, index) =>
                index === 0 && target.channelId === '' ? { ...target, channelId } : target
            )
        )
    })
    const previousChannels = useRef(channels)
    const submissions = useRef(createSubmissionNames(randomId))
    useEffect(() => {
        if (previousChannels.current === channels) return
        const before = new Map(previousChannels.current.map(channel => [channel.id, channel]))
        previousChannels.current = channels
        const nextActiveChannel = channels.find(channel => channel.state === 'active')
        setPublicationTargets(current => {
            const repaired = current.map(target => {
                const channel = channels.find(candidate => candidate.id === target.channelId)
                if (target.channelId === '') return target
                if (channel?.state === 'active') {
                    // An account connected while the post is being written takes over its delivery.
                    return channel.defaultDeliveryMode === 'automatic' &&
                        before.get(channel.id)?.defaultDeliveryMode !== 'automatic'
                        ? { ...target, deliveryMode: 'automatic' as const }
                        : target
                }
                if (channel?.state === 'archived') return { ...target, channelId: '' }
                return {
                    ...target,
                    channelId: nextActiveChannel?.id ?? '',
                    deliveryMode: nextActiveChannel?.defaultDeliveryMode ?? 'manual',
                }
            })
            return repaired.length === 0
                ? [createPublicationTarget(nextActiveChannel, project.timeZone)]
                : repaired
        })
    }, [channels, project.timeZone])
    const refreshProject = () => refreshPublicationResources(queryClient, project.id)
    async function handleCreatePost(
        event: FormEvent<HTMLFormElement>,
        mode: PublicationCreationMode = 'schedule',
        onFailure?: (error: unknown) => void,
        composerDraft?: ComposerDraftConsumption
    ): Promise<Publication[] | null> {
        event.preventDefault()
        const hasSharedText = postContent.trim() !== ''
        if (
            !hasSharedText &&
            sourceMedia.length === 0 &&
            sourceGif == null &&
            (publicationTargets.length === 0 ||
                publicationTargets.some(target => target.content.trim() === ''))
        ) {
            setError(m.publication_new_source_required())
            return null
        }
        // A channel-only draft still needs a source body in the persistence contract.
        // Every text-only destination has its own explicit content in this case.
        const sourceBody = hasSharedText
            ? postContent
            : sourceMedia.length > 0 || sourceGif != null
              ? ''
              : (publicationTargets[0]?.content ?? '')
        if (
            publicationTargets.length === 0 ||
            publicationTargets.some(target => target.channelId === '')
        ) {
            setError(m.publication_new_channel_required())
            return null
        }
        if (
            new Set(publicationTargets.map(target => target.channelId)).size !==
            publicationTargets.length
        ) {
            setError(m.publication_new_duplicate_channel())
            return null
        }

        let scheduleError: DateTimeLocalError | null = null
        const publicationInputs = publicationTargets.map(target => {
            let scheduledTimestamp: number | null = null
            if (mode === 'schedule' || mode === 'planned') {
                const parsedSchedule = parseDateTimeLocal(target.scheduledAt, project.timeZone)
                if (typeof parsedSchedule !== 'number') {
                    if (typeof parsedSchedule === 'string') scheduleError = parsedSchedule
                    return null
                }
                if (parsedSchedule < Date.now()) {
                    scheduleError = 'past'
                    return null
                }
                scheduledTimestamp = parsedSchedule
            }

            const selectedChannel = activeChannels.find(channel => channel.id === target.channelId)
            if (selectedChannel === undefined) return null

            return {
                channelId: target.channelId,
                deliveryMode: target.deliveryMode,
                scheduledAt: scheduledTimestamp,
                // The server's clock says when now is: this one's now is already past on arrival.
                ...(mode === 'now' ? { publishNow: true } : {}),
                ...(mode === 'planned' ? { planned: true } : {}),
            }
        })

        if (publicationInputs.some(input => input === null)) {
            setError(
                scheduleError === null
                    ? m.publication_new_invalid_destination()
                    : dateTimeLocalErrorMessage(scheduleError, { timeZone: project.timeZone })
            )
            return null
        }
        const validPublicationInputs = publicationInputs.filter(
            (input): input is NonNullable<typeof input> => input !== null
        )

        const accessEpoch = access.captureEpoch()
        let createdPublications: Publication[] | null = null
        const succeeded = await runAction(async () => {
            try {
                // Read at submission, not from a potentially stale profile cache.
                // Unmodified destinations retain server-owned source projection.
                const publications = await Promise.all(
                    validPublicationInputs.map(async input => {
                        const target = publicationTargets.find(
                            item => item.channelId === input.channelId
                        )!
                        const channel = activeChannels.find(item => item.id === input.channelId)!
                        const copy = target.content.trim()
                        // The replies the split wrote while composing belong to this channel
                        // as much as its first message does (QA N2).
                        const thread = (target.thread ?? [])
                            .map(message => ({ text: message.text }))
                            .filter(message => message.text.trim() !== '')
                        // Preserve the existing article override, including title-only drafts.
                        const preserveEmptyHeadline = await preservesEmptyHeadline(
                            channel.execution
                        )
                        if (
                            copy === '' &&
                            thread.length === 0 &&
                            target.fields === undefined &&
                            !preserveEmptyHeadline
                        )
                            return input
                        const { active } = await api.getChannelProfileState(
                            project.id,
                            input.channelId
                        )
                        const adapted = adaptSourceContentToProfile(
                            {
                                ...(postTitle.trim() === '' && !preserveEmptyHeadline
                                    ? {}
                                    : { headline: postTitle.trim() }),
                                body: {
                                    text: copy === '' ? postContent : copy,
                                    format: 'plain_text',
                                },
                                media: sourceMedia,
                            },
                            active.profile
                        )
                        const projected =
                            target.fields === undefined
                                ? adapted
                                : applyTargetFieldValues(adapted, target.fields)
                        return {
                            ...input,
                            targetContent:
                                thread.length === 0
                                    ? projected
                                    : withThreadMessages(active.profile, projected, thread),
                        }
                    })
                )
                if (!access.isCurrent(accessEpoch) || !access.canWrite()) return
                const post = {
                    title: postTitle,
                    body: sourceBody,
                    media: sourceMedia,
                    gif: sourceGif,
                    publications: publications.map(({ publishNow, ...input }) =>
                        publishNow ? { ...input, scheduledAt: 'now' } : input
                    ),
                }
                const response = await api.createPost(project.id, {
                    // The answer may be lost on the way back: pressing again repeats this name,
                    // and the server returns the post it already made.
                    submissionId: submissions.current.nameFor(post),
                    expectedUserId: userId,
                    composerDraft,
                    title: postTitle.trim() === '' ? undefined : postTitle,
                    sourceContent: {
                        ...(postTitle.trim() === '' ? {} : { headline: postTitle.trim() }),
                        ...(sourceBody.trim() === ''
                            ? {}
                            : { body: { text: sourceBody, format: 'plain_text' as const } }),
                        ...(sourceGif == null ? {} : { gif: sourceGif }),
                        media: sourceMedia,
                    },
                    publications,
                })
                submissions.current.done()
                if (!access.isCurrent(accessEpoch) || !access.canWrite()) return
                let tagAssignmentError: unknown = null
                if (publicationTagIds.length > 0) {
                    try {
                        await Promise.all(
                            response.publications.map(publication =>
                                api.replacePublicationTags(
                                    project.id,
                                    publication.id,
                                    publicationTagIds
                                )
                            )
                        )
                    } catch (caughtError) {
                        tagAssignmentError = caughtError
                    }
                }
                if (!access.isCurrent(accessEpoch) || !access.canWrite()) return
                createdPublications = response.publications
                setPostTitle('')
                setPostContent('')
                setSourceMedia([])
                setSourceGif(null)
                setPublicationTagIds([])
                setPublicationTargets([
                    createPublicationTarget(activeChannels[0], project.timeZone),
                ])
                await refreshProject()
                if (tagAssignmentError !== null) {
                    toast.add({ title: m.taxonomy_assignment_failed(), type: 'warning' })
                }
            } catch (error) {
                onFailure?.(error)
                throw error
            }
        })
        return succeeded ? createdPublications : null
    }

    return {
        composition,
        postTitle,
        postContent,
        sourceMedia,
        publicationTargets,
        publicationTagIds,
        onPostTitleChange: setPostTitle,
        onPostContentChange: setPostContent,
        onSourceMediaChange: setSourceMedia,
        onPublicationTargetsChange: setPublicationTargets,
        onPublicationTagIdsChange: setPublicationTagIds,
        onCreatePost: handleCreatePost,
        onCreateChannel: channelActions.onCreateChannel,
        onCreateProjectTag: tagActions.onCreateProjectTag,
        error: error ?? channelActions.error,
        pending: pending || channelActions.pending,
    }
}

type ComposerSession = ReturnType<typeof useComposerSession>
const PublicationComposerContext =
    (import.meta.hot?.data.publicationComposerContext as
        | Context<ComposerSession | null>
        | undefined) ?? createContext<ComposerSession | null>(null)
if (import.meta.hot) import.meta.hot.data.publicationComposerContext = PublicationComposerContext

/** Preserve the draft across channel setup navigation without putting it in dashboard data. */
export function PublicationComposerProvider({ children }: { readonly children: ReactNode }) {
    const session = useComposerSession()
    return (
        <PublicationComposerContext.Provider value={session}>
            {children}
        </PublicationComposerContext.Provider>
    )
}

export function usePublicationComposer() {
    const session = useContext(PublicationComposerContext)
    if (session === null) throw new Error('Composition requires a publication composer session')
    return session
}
