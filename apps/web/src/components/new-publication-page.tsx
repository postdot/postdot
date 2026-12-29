import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Kbd } from '@postdot/ui/components/kbd'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { Tooltip, TooltipTrigger, TooltipContent } from '@postdot/ui/components/tooltip'
import { cn } from '@postdot/ui/lib/utils'
import { AltArrowDownIcon } from '@solar-icons/react/linear/alt-arrow-down'
import { CalendarIcon } from '@solar-icons/react/linear/calendar'
import { CalendarAddIcon } from '@solar-icons/react/linear/calendar-add'
import { FileTextIcon } from '@solar-icons/react/linear/file-text'
import { LightbulbIcon } from '@solar-icons/react/linear/lightbulb'
import { Rocket2Icon } from '@solar-icons/react/linear/rocket-2'
import { useQuery } from '@tanstack/react-query'
import { Link, useNavigate } from '@tanstack/react-router'
import {
    lazy,
    Suspense,
    useCallback,
    useEffect,
    useMemo,
    useRef,
    useState,
    type FormEvent,
    useSyncExternalStore,
} from 'react'

import { ComposerDraftConflict } from '@/components/composer-draft-conflict'
import { DashboardPageHeader } from '@/components/dashboard-page-header'
import { PageColumn } from '@/components/page-column'
import { ComposerThreadContinuation } from '@/components/post-composer/composer-thread'
import { PostComposer } from '@/components/post-composer/post-composer'
import { initialPostComposition } from '@/components/post-composer/use-post-composition'
import { publicationSharedTabId } from '@/components/publication-target-list'
import { QueryErrorState } from '@/components/query-error-state'
import {
    ApiError,
    api,
    formatApiError,
    type Publication,
    type PublicationComposerDraft,
} from '@/lib/api'
import { client, unwrap } from '@/lib/api-transport'
import {
    type ChannelTextConstraint,
    channelTextConstraint,
    contentLimitMessage,
    contentRefusedMessage,
    findContentLimitBreach,
    isContentRefusal,
    useComposerChannelProfiles,
} from '@/lib/composer-content-limits'
import {
    composerChannelIds,
    composerScheduleFor,
    composerSlotQueryKey,
} from '@/lib/composer-schedule'
import { useDashboardGlobal, useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import {
    discardIncomingShare,
    onComposerSeed,
    takeComposerSeed,
    waitingComposerSeed,
    withSharedText,
} from '@/lib/incoming-share'
import { useProjectTagCatalog } from '@/lib/project-tags'
import {
    createPublicationTarget,
    isPastSchedule,
    movePastScheduledSlots,
} from '@/lib/publication-authoring'
import {
    type PublicationCreationMode,
    usePublicationComposer,
} from '@/lib/publication-composer-context'
import {
    clearPublicationRecovery,
    hasChannelDraftContent,
    hasRecoverablePublicationContent,
    readPublicationRecovery,
    recoveredComposerContent,
    composerContentsEqual,
    writePublicationRecovery,
    type PublicationComposerDraftContent,
    type PublicationRecoveryState,
} from '@/lib/publication-recovery'
import { getModifierKey } from '@/lib/shortcuts'
import * as m from '@/paraglide/messages.js'

// Creating a channel from the composer opens a dialog that builds a content preview,
// which reaches the uploader and its media picker. The composer never needs it until
// someone asks for a new channel, so it stays out of this route's chunk.
const ChannelCreationDialog = lazy(() =>
    import('@/components/channel-creation-dialog').then(module => ({
        default: module.ChannelCreationDialog,
    }))
)

/**
 * Whether the server draft for this project and person has landed at least once. A background
 * refetch starts from the ready key, so readiness can only be lost by switching project or
 * person, never by refetching: the composer then cannot fall back into its first-load shape
 * and swallow the input typed meanwhile.
 */
export function serverDraftReadyFor(
    readyKey: string | null,
    projectId: string,
    userId: string
): boolean {
    return readyKey === `${projectId}:${userId}`
}

export function NewPublicationPage({
    calendarDate,
    calendarTime,
    configuredEditor = true,
}: {
    readonly calendarDate?: string
    readonly calendarTime?: string
    readonly configuredEditor?: boolean
}) {
    const navigate = useNavigate({ from: '/dashboard/projects/$projectId/publications/new' })
    const { activeChannels, channels, connections, project, projectRole, access } =
        useProjectDashboard()
    const userId = useDashboardGlobal().session.user.id
    const { locale } = useLanguage()
    const {
        error,
        composition,
        onCreatePost,
        onCreateChannel,
        onCreateProjectTag,
        onPublicationTargetsChange,
        pending: composerPending,
        postContent,
        postTitle,
        publicationTagIds,
        publicationTargets,
        sourceMedia,
    } = usePublicationComposer()
    const [savingIdea, setSavingIdea] = useState(false)
    const pending = composerPending || savingIdea
    const tagCatalogQuery = useProjectTagCatalog(project.id)
    const activeProjectTags = tagCatalogQuery.data?.tags.filter(tag => tag.state === 'active') ?? []
    const pickerTags = tagCatalogQuery.data?.tags ?? activeProjectTags
    const hasCurrentComposerContent = hasRecoverablePublicationContent({
        postTitle,
        postContent,
        publicationTargets,
        sourceGif: composition.sourceGif,
        sourceMedia,
    })
    const formRef = useRef<HTMLFormElement | null>(null)
    /** What a menu item asked for; a submit button names its own action. */
    const requestedAction = useRef<ComposerAction | null>(null)
    function submitAs(action: ComposerAction) {
        requestedAction.current = action
        formRef.current?.requestSubmit()
    }
    const [mediaPreparationPending, setMediaPreparationPending] = useState(false)
    const mediaPreparationPendingRef = useRef(false)
    const currentCreatePost = useRef(onCreatePost)
    currentCreatePost.current = onCreatePost
    const reportMediaPreparation = useCallback((next: boolean) => {
        mediaPreparationPendingRef.current = next
        setMediaPreparationPending(next)
    }, [])
    const canCreateProjectTag = projectRole === 'owner' || projectRole === 'editor'
    const [localRecoveryAtMount] = useState(() => readPublicationRecovery(project.id, userId))
    const appliedCalendarSlot = useRef<string | undefined>(undefined)
    const {
        defaultDeliveryMode,
        defaultScheduledAt,
        publishNow,
        customizedTargetIds,
        customizedContentTargetIds,
        activePublicationTabId,
        activeContentScopeId,
        handleDefaultScheduledAtChange,
        sourceGif,
    } = composition
    const [recovery, setRecovery] = useState<PublicationRecoveryState | null>(() =>
        hasCurrentComposerContent ? null : localRecoveryAtMount
    )
    const channelSetsQuery = useQuery({
        queryKey: ['project-channel-sets', project.id],
        queryFn: async () =>
            unwrap(await client.api.projects({ projectId: project.id })['channel-sets'].get()),
    })
    const signaturesQuery = useQuery({
        queryKey: ['project-signatures', project.id],
        queryFn: async () =>
            unwrap(await client.api.projects({ projectId: project.id }).signatures.get()),
    })
    const channelSets = channelSetsQuery.data?.channelSets
    const signatures = signaturesQuery.data?.signatures
    const defaultSignature = signatures?.find(signature => signature.isDefault)?.text
    const [serverDraft, setServerDraft] = useState<PublicationComposerDraft | null>(null)
    // Ready is keyed by project and person: the first read for a key shows the loading shape,
    // and a background refetch of a key that already landed never brings it back, so input
    // typed meanwhile is never swallowed by an inert form again.
    const [readyServerDraftKey, setReadyServerDraftKey] = useState<string | null>(null)
    const readyServerDraftKeyRef = useRef<string | null>(null)
    const serverDraftReady = serverDraftReadyFor(readyServerDraftKey, project.id, userId)
    // A new post starts with the default signature already in the text, so the preview and
    // the character counts are true and the person can edit it. Once per page visit, and
    // only while the composition is still pristine: recovered or typed text always wins.
    const defaultSignatureApplied = useRef(false)
    useEffect(() => {
        if (defaultSignatureApplied.current || defaultSignature === undefined) return
        if (!serverDraftReady || recovery !== null) return
        defaultSignatureApplied.current = true
        if (hasCurrentComposerContent || postContent !== '') return
        composition.onPostContentChange(defaultSignature)
    }, [
        defaultSignature,
        recovery,
        postContent,
        hasCurrentComposerContent,
        serverDraftReady,
        composition,
    ])
    const [serverDraftLoadFailed, setServerDraftLoadFailed] = useState(false)
    const [serverDraftLoadAttempt, setServerDraftLoadAttempt] = useState(0)
    const [discardingRecovery, setDiscardingRecovery] = useState(false)
    const [discardConfirmOpen, setDiscardConfirmOpen] = useState(false)
    const [discardError, setDiscardError] = useState<string | null>(null)
    const [autosaveState, setAutosaveState] = useState<
        'idle' | 'saving' | 'saved' | 'error' | 'conflict' | 'account' | 'session'
    >('idle')
    const [autosaveError, setAutosaveError] = useState<string | null>(null)
    const [autosaveRetryPending, setAutosaveRetryPending] = useState(false)
    const autosaveConflict = useRef(false)
    const authoringPaused = useRef(false)
    const [conflictBusy, setConflictBusy] = useState(false)
    const [conflictVersionKnown, setConflictVersionKnown] = useState(false)
    const recoveryPromptOpen = useRef(recovery !== null)
    // ADR-103 §6: work comes back without a question; this is what "Start over" returns to.
    const [restoredNotice, setRestoredNotice] = useState(false)
    const [scheduleMovedNotice, setScheduleMovedNotice] = useState(false)
    const blankComposerContent = useRef<PublicationComposerDraftContent | null>(null)
    const currentComposerHasContent = useRef(hasCurrentComposerContent)
    const serverDraftRef = useRef<PublicationComposerDraft | null>(null)
    // The draft creation consumed on the server. It must never be discarded again:
    // clearing the composer after creation would otherwise DELETE a gone draft and
    // latch a false autosave conflict while the page navigates away.
    const consumedDraftIdRef = useRef<string | null>(null)
    const autosaveQueue = useRef(Promise.resolve())
    const autosaveTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined)
    // A message describes the text it was raised for. Two states keep it honest: the one this
    // page raised itself, and the one it has already shown for the content on screen
    // (QA1A-19: a refused submit never leaves a banner that outlives its cause).
    const [composerError, setComposerError] = useState<string | null>(null)
    const [acknowledgedError, setAcknowledgedError] = useState<string | null>(null)
    const refusedError = useRef(error)
    refusedError.current = error
    const selectedTargets = publicationTargets.filter(target => target.channelId !== '')
    const selectedPublicationCount = selectedTargets.length
    const selectedChannels = activeChannels.filter(channel =>
        selectedTargets.some(target => target.channelId === channel.id)
    )
    const channelProfiles = useComposerChannelProfiles(project.id, selectedChannels)
    // What each selected channel will actually receive, so its own limits can be checked before
    // the request instead of after the refusal (QA1A-17).
    const textConstraints = useMemo(() => {
        const constraints = new Map<string, ChannelTextConstraint>()
        for (const channel of selectedChannels) {
            const profile = channelProfiles.get(channel.id)
            if (profile === undefined || profile.failed || profile.profile === undefined) continue
            constraints.set(
                channel.id,
                channelTextConstraint(channel, profile.profile, sourceMedia)
            )
        }
        return constraints
    }, [channelProfiles, selectedChannels, sourceMedia])
    const hasDraftContent =
        postContent.trim() !== '' ||
        sourceMedia.length > 0 ||
        sourceGif != null ||
        publicationTargets.some(target => target.content.trim() !== '')
    const contentBreach = findContentLimitBreach({
        postTitle,
        postContent,
        targets: publicationTargets.map(target => ({
            targetId: target.id,
            channelId: target.channelId,
            content: target.content,
            customized: customizedContentTargetIds.has(target.id),
        })),
        constraints: textConstraints,
    })
    const pastSchedule =
        publicationTargets.find(target => isPastSchedule(target.scheduledAt, project.timeZone)) !==
        undefined
    // Any edit retires both messages about the previous attempt.
    const editToken = useMemo(
        () =>
            JSON.stringify({
                postContent,
                postTitle,
                sourceMedia: sourceMedia.map(selection => selection.assetId),
                tags: publicationTagIds,
                targets: publicationTargets.map(target => [
                    target.id,
                    target.channelId,
                    target.content,
                    target.deliveryMode,
                    target.scheduledAt,
                    target.thread?.map(message => message.text) ?? [],
                ]),
            }),
        [postContent, postTitle, publicationTagIds, publicationTargets, sourceMedia]
    )
    useEffect(() => {
        setComposerError(null)
        setAcknowledgedError(refusedError.current)
    }, [editToken])
    const visibleError =
        composerError ?? (error !== null && error !== acknowledgedError ? error : null)
    const authoringBlocked =
        mediaPreparationPending ||
        pending ||
        autosaveState === 'conflict' ||
        autosaveState === 'account' ||
        autosaveState === 'session'
    // One reason, in the order a person would fix it. A draft keeps text but cannot exist
    // without a channel; a schedule also needs something to send, within its channel's rules,
    // and a time that has not passed (QA1A-20, QA1B-24, QA1A-17, QA1A-18).
    const draftBlockedReason =
        selectedPublicationCount === 0 ? m.publication_new_add_channel() : null
    const contentBlockedReason =
        draftBlockedReason ??
        (!hasDraftContent
            ? m.publication_new_source_required()
            : contentBreach !== null
              ? contentLimitMessage(contentBreach, locale)
              : null)
    const actionBlockedReason =
        contentBlockedReason ?? (pastSchedule ? m.composer_schedule_past() : null)
    // The reason line stays silent when the banner already says the same sentence, so one
    // refusal is never read twice.
    const actionsReason =
        actionBlockedReason !== null && actionBlockedReason !== visibleError
            ? actionBlockedReason
            : null
    const draftDisabled = authoringBlocked || draftBlockedReason !== null
    const scheduleDisabled = authoringBlocked || actionBlockedReason !== null
    // A date that has passed blocks a schedule, never "now". A channel published by hand has
    // nothing to send by itself.
    const publishNowOffered = publicationTargets.some(target => target.deliveryMode === 'automatic')
    const publishNowUnconnected = publicationTargets.some(
        target =>
            target.deliveryMode === 'automatic' &&
            !connections.some(
                connection =>
                    connection.channelId === target.channelId && connection.state === 'active'
            )
    )
    const publishNowDisabled =
        authoringBlocked || contentBlockedReason !== null || publishNowUnconnected

    currentComposerHasContent.current = hasCurrentComposerContent
    // The blank snapshot is what Start over returns to (QA2-01): capturing it while the
    // provider already holds restored text would make discarding reapply that same text.
    if (blankComposerContent.current === null && recovery === null && !hasCurrentComposerContent) {
        blankComposerContent.current = composerDraftContent()
    }
    serverDraftRef.current = serverDraft

    async function handleSubmit(event: FormEvent<HTMLFormElement>) {
        const submitter = (event.nativeEvent as SubmitEvent).submitter
        const action: ComposerAction =
            requestedAction.current ??
            (submitter instanceof HTMLButtonElement && submitter.value === 'draft'
                ? 'draft'
                : 'schedule')
        requestedAction.current = null
        if (!access.canWrite()) {
            event.preventDefault()
            return
        }
        event.preventDefault()
        const accessEpoch = access.captureEpoch()
        if (
            autosaveConflict.current ||
            authoringPaused.current ||
            mediaPreparationPendingRef.current
        )
            return
        if (savingIdea) return
        if (action === 'idea') setSavingIdea(true)
        try {
            await finishComposition(event, action, accessEpoch)
        } finally {
            if (action === 'idea') setSavingIdea(false)
        }
    }

    async function finishComposition(
        event: FormEvent<HTMLFormElement>,
        action: ComposerAction,
        accessEpoch: number
    ) {
        if (autosaveTimer.current !== undefined) clearTimeout(autosaveTimer.current)
        await autosaveQueue.current.catch(() => undefined)
        if (!access.isCurrent(accessEpoch) || !access.canWrite()) return

        // An idea keeps only the shared content. Channel versions still need the draft.
        if (action === 'idea') {
            try {
                await api.createIdea(project.id, {
                    title: postTitle.trim() === '' ? undefined : postTitle,
                    sourceContent: {
                        ...(postTitle.trim() === '' ? {} : { headline: postTitle.trim() }),
                        ...(postContent.trim() === ''
                            ? {}
                            : { body: { text: postContent, format: 'plain_text' as const } }),
                        ...(sourceGif == null ? {} : { gif: sourceGif }),
                        media: sourceMedia,
                    },
                    tagIds: publicationTagIds.length > 0 ? [...publicationTagIds] : undefined,
                })
            } catch (caught) {
                if (access.isCurrent(accessEpoch) && !pauseForSessionError(caught)) {
                    setAutosaveError(formatApiError(caught))
                }
                return
            }
            if (!access.isCurrent(accessEpoch)) return
            if (hasChannelDraftContent(publicationTargets)) {
                const content = composerDraftContent()
                if (!composerContentsEqual(content, serverDraftRef.current?.content))
                    await enqueueAutosave(content)
            } else {
                clearPublicationRecovery(project.id, userId)
                await discardServerDraft()
            }
            await navigate({
                to: '/dashboard/projects/$projectId/ideas',
                params: { projectId: project.id },
            })
            return
        }

        const mode: PublicationCreationMode = action
        if (
            authoringPaused.current ||
            autosaveConflict.current ||
            mediaPreparationPendingRef.current
        )
            return
        // A refusal this page can see before the request says what is wrong in the person's
        // words, at the moment they act (ADR-103 §1, QA1A-17/18).
        const breach = findContentLimitBreach({
            postTitle,
            postContent,
            targets: publicationTargets.map(target => ({
                targetId: target.id,
                channelId: target.channelId,
                content: target.content,
                customized: customizedContentTargetIds.has(target.id),
            })),
            constraints: textConstraints,
        })
        if (mode !== 'draft' && breach !== null) {
            setComposerError(contentLimitMessage(breach, locale))
            return
        }
        if (
            (mode === 'schedule' || mode === 'planned') &&
            publicationTargets.some(target => isPastSchedule(target.scheduledAt, project.timeZone))
        ) {
            setComposerError(m.composer_schedule_past())
            return
        }
        // Creating the post promotes the autosave draft atomically on the server:
        // name the draft being promoted so a stale copy can never survive the save.
        // Clear the local pointer before the await, state included, so the render
        // mirror cannot resurrect it while creation clears the composer; remember
        // the consumed id so nothing discards that draft again. The pointer is
        // restored only when creation did not happen.
        const promotedDraft = serverDraftRef.current
        const composerDraft =
            promotedDraft === null
                ? undefined
                : {
                      expectedRevision: promotedDraft.revision,
                      expectedDraftId: promotedDraft.id,
                  }
        if (composerDraft !== undefined && promotedDraft !== null) {
            consumedDraftIdRef.current = promotedDraft.id
            serverDraftRef.current = null
            setServerDraft(null)
        }
        let publications: Publication[] | null
        try {
            publications = await currentCreatePost.current(
                event,
                mode,
                reportComposerFailure,
                composerDraft
            )
        } catch (caught) {
            if (composerDraft !== undefined && promotedDraft !== null) {
                consumedDraftIdRef.current = null
                serverDraftRef.current = promotedDraft
                setServerDraft(promotedDraft)
            }
            if (access.isCurrent(accessEpoch) && !pauseForSessionError(caught)) {
                setAutosaveError(formatApiError(caught))
            }
            return
        }
        if (!access.isCurrent(accessEpoch)) return
        if (publications !== null) {
            clearPublicationRecovery(project.id, userId)
            if (composerDraft !== undefined) {
                setAutosaveState('idle')
                setAutosaveError(null)
            } else {
                await discardServerDraft()
            }
            recoveryPromptOpen.current = false
            setRecovery(null)
        } else if (composerDraft !== undefined && promotedDraft !== null) {
            consumedDraftIdRef.current = null
            serverDraftRef.current = promotedDraft
            setServerDraft(promotedDraft)
        }
        const publication = publications?.[0]
        if (publication === undefined) return

        await navigate({
            to: '/dashboard/projects/$projectId/posts/$postId',
            params: { projectId: project.id, postId: publication.postId },
        })
    }

    function restoreRecovery() {
        if (recovery === null || !serverDraftReady || discardingRecovery) return

        applyComposerContent(recoveredComposerContent(recovery))
        clearPublicationRecovery(project.id, userId)
        recoveryPromptOpen.current = false
        setRecovery(null)
    }

    function applyComposerContent(recovery: PublicationComposerDraftContent) {
        const restoredScope = resolveRecoveredContentScope(recovery)
        const {
            customizedContentTargetIds: contentIds,
            customizedTargetIds: deliveryIds,
            ...content
        } = recovery
        // A saved slot can be in the past by the time the draft is restored. Move it to the
        // next valid slot and say so; never publish at a silently changed time.
        const slots = movePastScheduledSlots(
            recovery.publicationTargets,
            recovery.defaultScheduledAt,
            project.timeZone
        )
        if (slots.moved) setScheduleMovedNotice(true)
        composition.restoreComposition({
            ...content,
            defaultScheduledAt: slots.defaultScheduledAt,
            publicationTargets: slots.targets.map(target => ({
                ...target,
                customized: contentIds.includes(target.id),
            })),
            customizedTargetIds: new Set(deliveryIds),
            activePublicationTabId: restoredScope,
            activeContentScopeId: restoredScope,
        })
    }

    /**
     * The server refused the composition. A refusal about the text itself is said in the
     * person's words, naming the channel whose rule applied, instead of the storage sentence
     * behind `invalid_content` (ADR-103 §1, QA1A-17).
     */
    function reportComposerFailure(caught: unknown): boolean {
        if (isContentRefusal(caught)) setComposerError(contentRefusedMessage())
        return pauseForSessionError(caught)
    }

    /** A refused session cannot keep using the mounted author's composition. */
    function pauseForSessionError(error: unknown): boolean {
        if (!(error instanceof ApiError)) return false
        if (error.status !== 401 && error.code !== 'account_changed') return false
        authoringPaused.current = true
        autosaveConflict.current = true
        // Any open comparison or recovery choice was built from this page's account.
        recoveryPromptOpen.current = false
        setRecovery(null)
        setAutosaveState(error.status === 401 ? 'session' : 'account')
        return true
    }

    async function discardServerDraft() {
        if (!access.canWrite()) return false
        const draft = serverDraftRef.current
        if (draft === null) return true
        // A draft consumed by creating its post is already gone on the server:
        // never DELETE it again, or the refusal would latch a false conflict.
        if (consumedDraftIdRef.current !== null && draft.id === consumedDraftIdRef.current) {
            serverDraftRef.current = null
            setServerDraft(null)
            setAutosaveState('idle')
            setAutosaveError(null)
            return true
        }
        const accessEpoch = access.captureEpoch()

        try {
            await api.deletePublicationComposerDraft(project.id, draft.revision, draft.id, userId)
            if (!access.isCurrent(accessEpoch)) return false
            serverDraftRef.current = null
            setServerDraft(null)
            setAutosaveState('idle')
            setAutosaveError(null)
            return true
        } catch (caughtError) {
            if (!access.isCurrent(accessEpoch)) return false
            access.reportRefusal(caughtError)
            setAutosaveError(formatApiError(caughtError))
            if (pauseForSessionError(caughtError)) return false
            if (caughtError instanceof ApiError && caughtError.code === 'write_conflict') {
                autosaveConflict.current = true
                setAutosaveState('conflict')
            } else setAutosaveState('error')
            return false
        }
    }

    async function startOver(): Promise<boolean> {
        if (discardingRecovery) return false
        if (!serverDraftReady) {
            // The saved draft could not be loaded, so discarding is refused out loud
            // instead of silently doing nothing behind the button that was pressed.
            setDiscardError(m.publication_new_draft_read_failed())
            return false
        }
        setDiscardError(null)
        setDiscardingRecovery(true)
        try {
            if (!(await discardServerDraft())) return false
            clearPublicationRecovery(project.id, userId)
            // Discarding removes the draft copy itself, restored or freshly typed alike:
            // fall back to a constructed blank when no clean snapshot was ever captured.
            applyComposerContent(blankComposerContent.current ?? blankComposerContentFallback())
            setRestoredNotice(false)
            setScheduleMovedNotice(false)
            return true
        } finally {
            setDiscardingRecovery(false)
        }
    }

    function compositionDraftTargets() {
        return publicationTargets.map(
            ({ id, channelId, content, deliveryMode, scheduledAt, thread, fields }) => ({
                id,
                channelId,
                content,
                deliveryMode,
                scheduledAt,
                ...(thread !== undefined && thread.length > 0 ? { thread } : {}),
                ...(fields === undefined ? {} : { fields }),
            })
        )
    }

    function composerDraftContent(): PublicationComposerDraftContent {
        return {
            activeContentScopeId,
            activePublicationTabId,
            customizedContentTargetIds: [...customizedContentTargetIds],
            customizedTargetIds: [...customizedTargetIds],
            defaultDeliveryMode,
            defaultScheduledAt,
            ...(publishNow ? { publishNow: true } : {}),
            postContent,
            postTitle,
            publicationTagIds: [...publicationTagIds],
            publicationTargets: compositionDraftTargets(),
            sourceMedia: sourceMedia.map(selection => ({ ...selection })),
            ...(sourceGif == null ? {} : { sourceGif }),
        }
    }

    // The queue slot the "Next free slot" choice offers, read here as well so a
    // fresh composer can propose it as its default (QA 0.8.0 N7). The key is the
    // field's own, so one read feeds both and neither pays for a second request.
    const composerSlotChannels = composerChannelIds(publicationTargets)
    const freeSlotQuery = useQuery({
        queryKey: composerSlotQueryKey(project.id, composerSlotChannels),
        queryFn: () => api.findFreeChannelSlots(project.id, composerSlotChannels),
        enabled: composerSlotChannels.length > 0,
    })
    // Start over returns to the provider's own initial composition (its delivery mode
    // and schedule slot included), never to hand-picked constants (QA2-publishing-01).
    function blankComposerContentFallback(): PublicationComposerDraftContent {
        const initial = initialPostComposition({
            publicationTargets: [createPublicationTarget(activeChannels[0], project.timeZone)],
        })
        return {
            postTitle: initial.postTitle,
            postContent: initial.postContent,
            sourceMedia: initial.sourceMedia.map(selection => ({ ...selection })),
            publicationTagIds: [...initial.publicationTagIds],
            defaultDeliveryMode: initial.defaultDeliveryMode,
            defaultScheduledAt: initial.defaultScheduledAt,
            publicationTargets: initial.publicationTargets.map(
                ({ id, channelId, content, deliveryMode, scheduledAt }) => ({
                    id,
                    channelId,
                    content,
                    deliveryMode,
                    scheduledAt,
                })
            ),
            customizedTargetIds: [...initial.customizedTargetIds],
            customizedContentTargetIds: initial.publicationTargets
                .filter(target => target.customized)
                .map(target => target.id),
            activeContentScopeId: initial.activeContentScopeId,
            activePublicationTabId: initial.activePublicationTabId,
        }
    }

    function enqueueAutosave(content: PublicationComposerDraftContent | null) {
        autosaveQueue.current = autosaveQueue.current
            .catch(() => undefined)
            .then(async () => {
                if (
                    !access.canWrite() ||
                    !serverDraftReady ||
                    recoveryPromptOpen.current ||
                    autosaveConflict.current ||
                    authoringPaused.current
                )
                    return
                const accessEpoch = access.captureEpoch()
                setAutosaveState('saving')
                setAutosaveError(null)
                if (content === null) {
                    if (serverDraftRef.current === null) setAutosaveState('idle')
                    else await discardServerDraft()
                    return
                }
                try {
                    const response = await api.savePublicationComposerDraft(
                        project.id,
                        serverDraftRef.current?.revision ?? 0,
                        content,
                        serverDraftRef.current?.id,
                        userId
                    )
                    if (!access.isCurrent(accessEpoch)) return
                    serverDraftRef.current = response.draft
                    setServerDraft(response.draft)
                    setAutosaveState('saved')
                } catch (caughtError) {
                    if (!access.isCurrent(accessEpoch)) return
                    access.reportRefusal(caughtError)
                    setAutosaveError(formatApiError(caughtError))
                    if (pauseForSessionError(caughtError)) return
                    if (caughtError instanceof ApiError && caughtError.code === 'write_conflict') {
                        autosaveConflict.current = true
                        setAutosaveState('conflict')
                    } else setAutosaveState('error')
                }
            })
        return autosaveQueue.current
    }

    function retryAutosave() {
        if (
            autosaveState !== 'error' ||
            autosaveRetryPending ||
            pending ||
            !access.canWrite() ||
            !serverDraftReady ||
            recoveryPromptOpen.current ||
            autosaveConflict.current ||
            authoringPaused.current
        )
            return
        if (autosaveTimer.current !== undefined) clearTimeout(autosaveTimer.current)
        autosaveTimer.current = undefined
        setAutosaveRetryPending(true)
        void enqueueAutosave(hasCurrentComposerContent ? composerDraftContent() : null).finally(
            () => setAutosaveRetryPending(false)
        )
        setAutosaveState('saving')
    }

    async function reviewConflict() {
        recoveryPromptOpen.current = true
        if (recovery === null)
            setRecovery({
                ...composerDraftContent(),
                version: 1,
                savedAt: Date.now(),
                conflict: true,
            })
        setConflictBusy(true)
        setConflictVersionKnown(false)
        setAutosaveError(null)
        try {
            const { draft } = await api.getPublicationComposerDraft(project.id, userId)
            serverDraftRef.current = draft
            setServerDraft(draft)
            setConflictVersionKnown(true)
        } catch (caught) {
            pauseForSessionError(caught)
            setAutosaveError(formatApiError(caught))
        } finally {
            setConflictBusy(false)
        }
    }

    async function resolveConflict(useLocal: boolean) {
        if (!access.canWrite() || recovery === null || conflictBusy || !conflictVersionKnown) return
        setConflictBusy(true)
        setAutosaveError(null)
        try {
            let chosen: PublicationComposerDraftContent
            if (useLocal) {
                chosen = recoveredComposerContent(recovery)
                const { draft } = await api.savePublicationComposerDraft(
                    project.id,
                    serverDraftRef.current?.revision ?? 0,
                    chosen,
                    serverDraftRef.current?.id,
                    userId
                )
                serverDraftRef.current = draft
                setServerDraft(draft)
            } else {
                const { draft } = await api.getPublicationComposerDraft(project.id, userId)
                serverDraftRef.current = draft
                setServerDraft(draft)
                chosen = draft?.content ?? {
                    ...recoveredComposerContent(recovery),
                    postTitle: '',
                    postContent: '',
                    sourceMedia: [],
                    publicationTagIds: [],
                    defaultDeliveryMode: activeChannels[0]?.defaultDeliveryMode ?? 'manual',
                    defaultScheduledAt: '',
                    publicationTargets: [
                        createPublicationTarget(activeChannels[0], project.timeZone),
                    ],
                    customizedTargetIds: [],
                    customizedContentTargetIds: [],
                    activeContentScopeId: publicationSharedTabId,
                    activePublicationTabId: publicationSharedTabId,
                }
            }
            applyComposerContent(chosen)
            autosaveConflict.current = false
            recoveryPromptOpen.current = false
            setRecovery(null)
            setAutosaveState('saved')
        } catch (caught) {
            setAutosaveError(formatApiError(caught))
            if (pauseForSessionError(caught)) {
                return
            }
            // A refused replacement must show the latest version before another choice.
            try {
                const { draft } = await api.getPublicationComposerDraft(project.id, userId)
                serverDraftRef.current = draft
                setServerDraft(draft)
                setConflictVersionKnown(true)
            } catch (refreshError) {
                pauseForSessionError(refreshError)
                setConflictVersionKnown(false)
            }
        } finally {
            setConflictBusy(false)
        }
    }

    const autosaveStatus =
        autosaveState === 'saving'
            ? m.publication_new_autosave_saving()
            : autosaveState === 'saved'
              ? m.publication_new_autosave_saved()
              : null

    useEffect(() => {
        let cancelled = false
        const draftKey = `${project.id}:${userId}`
        // Only a key that never landed is a first load again; a refetch of a ready key keeps
        // the composer editable and its input intact.
        if (readyServerDraftKeyRef.current !== draftKey) setServerDraftLoadFailed(false)

        void api
            .getPublicationComposerDraft(project.id, userId)
            .then(({ draft }) => {
                if (cancelled) return
                serverDraftRef.current = draft
                setServerDraft(draft)
                readyServerDraftKeyRef.current = draftKey
                setReadyServerDraftKey(draftKey)

                const localRecovery = readPublicationRecovery(project.id, userId)
                if (
                    localRecovery !== null &&
                    !(
                        draft !== null &&
                        composerContentsEqual(
                            recoveredComposerContent(localRecovery),
                            draft.content
                        )
                    ) &&
                    (localRecovery.conflict ||
                        (localRecovery.serverDraftRevision !== undefined &&
                            (localRecovery.serverDraftRevision !== (draft?.revision ?? 0) ||
                                (localRecovery.serverDraftId !== undefined &&
                                    localRecovery.serverDraftId !== draft?.id))))
                ) {
                    autosaveConflict.current = true
                    setConflictVersionKnown(true)
                    setAutosaveState('conflict')
                    recoveryPromptOpen.current = true
                    setRecovery(localRecovery)
                    return
                }
                if (currentComposerHasContent.current || draft === null) return

                const serverRecovery: PublicationRecoveryState = {
                    ...draft.content,
                    savedAt: draft.updatedAt,
                    version: 1,
                }
                if (localRecovery === null || draft.updatedAt >= localRecovery.savedAt) {
                    recoveryPromptOpen.current = true
                    setRecovery(serverRecovery)
                }
            })
            .catch(caught => {
                if (cancelled) return
                if (pauseForSessionError(caught)) {
                    return
                }
                // A failed background refetch of a ready draft changes nothing on screen.
                if (readyServerDraftKeyRef.current !== draftKey) setServerDraftLoadFailed(true)
            })

        return () => {
            cancelled = true
        }
    }, [project.id, serverDraftLoadAttempt, userId])

    useEffect(() => {
        if (
            !access.canWrite() ||
            !serverDraftReady ||
            recoveryPromptOpen.current ||
            autosaveConflict.current
        )
            return

        if (!hasCurrentComposerContent) {
            if (serverDraftRef.current === null) return
            enqueueAutosave(null)
            return
        }

        if (autosaveTimer.current !== undefined) clearTimeout(autosaveTimer.current)
        const content = composerDraftContent()
        autosaveTimer.current = setTimeout(() => {
            autosaveTimer.current = undefined
            enqueueAutosave(content)
        }, 900)

        return () => {
            if (autosaveTimer.current !== undefined) clearTimeout(autosaveTimer.current)
            autosaveTimer.current = undefined
        }
    }, [
        access.status,
        activeContentScopeId,
        activePublicationTabId,
        customizedContentTargetIds,
        customizedTargetIds,
        defaultDeliveryMode,
        defaultScheduledAt,
        publishNow,
        hasCurrentComposerContent,
        postContent,
        postTitle,
        project.id,
        publicationTagIds,
        publicationTargets,
        recovery,
        serverDraftReady,
        sourceGif,
        sourceMedia,
    ])

    useEffect(() => {
        // Closing a refused recovery choice must not replace its snapshot with the empty form.
        if (recoveryPromptOpen.current || authoringPaused.current) return
        writePublicationRecovery(project.id, userId, {
            serverDraftId: serverDraftReady
                ? serverDraftRef.current?.id
                : localRecoveryAtMount?.serverDraftId,
            serverDraftRevision: serverDraftReady
                ? (serverDraftRef.current?.revision ?? 0)
                : localRecoveryAtMount?.serverDraftRevision,
            conflict:
                autosaveConflict.current || (!serverDraftReady && localRecoveryAtMount?.conflict),
            activeContentScopeId,
            activePublicationTabId,
            customizedContentTargetIds,
            customizedTargetIds,
            defaultDeliveryMode,
            defaultScheduledAt,
            ...(publishNow ? { publishNow: true } : {}),
            postContent,
            postTitle,
            publicationTagIds,
            publicationTargets: compositionDraftTargets(),
            sourceGif,
            sourceMedia,
        })
    }, [
        activeContentScopeId,
        activePublicationTabId,
        customizedContentTargetIds,
        customizedTargetIds,
        defaultDeliveryMode,
        defaultScheduledAt,
        publishNow,
        postContent,
        postTitle,
        project.id,
        publicationTagIds,
        publicationTargets,
        sourceGif,
        sourceMedia,
        userId,
        serverDraft,
        serverDraftReady,
        localRecoveryAtMount,
        autosaveState,
    ])

    useEffect(() => {
        const firstTarget = publicationTargets[0]
        const firstActiveChannel = activeChannels[0]
        if (
            publicationTargets.length !== 1 ||
            firstTarget === undefined ||
            firstTarget.channelId !== '' ||
            firstActiveChannel === undefined
        ) {
            return
        }

        onPublicationTargetsChange(currentTargets =>
            currentTargets.map(target =>
                target.id === firstTarget.id
                    ? { ...target, channelId: firstActiveChannel.id }
                    : target
            )
        )
    }, [activeChannels, onPublicationTargetsChange, publicationTargets])

    useEffect(() => {
        if (
            calendarDate === undefined ||
            // The queue-slot read settles the default: proposing a quarter hour
            // first and a free slot a moment later would move the field under the
            // person's hands (QA 0.8.0 N7). A composer with no channel has no read
            // to wait for.
            (composerSlotChannels.length > 0 && freeSlotQuery.isPending) ||
            appliedCalendarSlot.current === `${calendarDate}:${calendarTime ?? ''}` ||
            publicationTargets.length === 0
        ) {
            return
        }

        const scheduledAt = composerScheduleFor({
            calendarDate,
            calendarTime,
            freeSlotAt: freeSlotQuery.data?.slots[0]?.at,
            timeZone: project.timeZone,
        })

        appliedCalendarSlot.current = `${calendarDate}:${calendarTime ?? ''}`
        handleDefaultScheduledAtChange(scheduledAt)
    }, [
        calendarDate,
        calendarTime,
        customizedTargetIds,
        composerSlotChannels.length,
        freeSlotQuery.data,
        freeSlotQuery.isPending,
        onPublicationTargetsChange,
        project.timeZone,
        publicationTargets.length,
    ])

    useEffect(() => {
        const onKeyDown = (event: KeyboardEvent) => {
            if (event.isComposing) return
            const hasMod = event.metaKey || event.ctrlKey
            if (hasMod && event.key === 'Enter') {
                const form = formRef.current
                if (!form) return
                const scheduleBtn = form.querySelector<HTMLButtonElement>(
                    'button[name="publication-action"][value="schedule"]'
                )
                const draftBtn = form.querySelector<HTMLButtonElement>(
                    'button[name="publication-action"][value="draft"]'
                )
                const targetBtn =
                    scheduleBtn && !scheduleBtn.disabled
                        ? scheduleBtn
                        : draftBtn && !draftBtn.disabled
                          ? draftBtn
                          : null
                if (targetBtn) {
                    event.preventDefault()
                    targetBtn.click()
                }
            } else if (hasMod && event.shiftKey && event.key.toLowerCase() === 'm') {
                const form = formRef.current
                if (!form) return
                const mediaBtn = form.querySelector<HTMLButtonElement>(
                    'button[data-media-picker-trigger="true"]'
                )
                if (mediaBtn && !mediaBtn.disabled) {
                    event.preventDefault()
                    mediaBtn.click()
                }
            }
        }
        window.addEventListener('keydown', onKeyDown)
        return () => window.removeEventListener('keydown', onKeyDown)
    }, [])

    useEffect(() => {
        if (
            recovery === null ||
            autosaveState === 'conflict' ||
            !serverDraftReady ||
            serverDraftLoadFailed ||
            discardingRecovery
        )
            return
        if (blankComposerContent.current === null && !hasCurrentComposerContent) {
            blankComposerContent.current = composerDraftContent()
        }
        restoreRecovery()
        setRestoredNotice(true)
        // restoreRecovery reads the same state this effect depends on.
    }, [recovery, autosaveState, serverDraftReady, serverDraftLoadFailed, discardingRecovery])

    const waitingSeed = useSyncExternalStore(onComposerSeed, waitingComposerSeed)
    // Last: the saved draft and the default signature are in place, and what another app
    // shared joins them instead of replacing them or being replaced.
    useEffect(() => {
        if (
            !serverDraftReady ||
            recovery !== null ||
            signaturesQuery.isPending ||
            autosaveState === 'conflict' ||
            autosaveState === 'account' ||
            autosaveState === 'session'
        )
            return
        if (waitingSeed === null) return
        const shared = takeComposerSeed(project.id)
        if (shared === null) return
        composition.onPostContentChange(current =>
            withSharedText(current, shared.text, defaultSignature)
        )
        composition.onSourceMediaChange(current => [
            ...current,
            ...shared.media.filter(
                ({ assetId }) => !current.some(selection => selection.assetId === assetId)
            ),
        ])
        composition.selectContentScope(publicationSharedTabId)
        void discardIncomingShare(shared.sharedAt)
    }, [
        autosaveState,
        composition,
        defaultSignature,
        project.id,
        recovery,
        serverDraftReady,
        signaturesQuery.isPending,
        waitingSeed,
    ])

    return (
        <main className="min-w-0 px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
            <PageColumn variant="dashboard">
                {/* ADR-103 §2: "New post" is a sidebar destination, so it has no return control. */}
                <div className="mb-3">
                    <DashboardPageHeader
                        title={m.publication_new_title()}
                        action={
                            <Link
                                className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                                params={{ projectId: project.id }}
                                search={{ filter: 'draft', sort: undefined, tagIds: undefined }}
                                to="/dashboard/projects/$projectId/queue">
                                {m.publication_new_saved_drafts_label()}
                            </Link>
                        }
                    />
                </div>

                {recovery !== null && autosaveState === 'conflict' ? (
                    <ComposerDraftConflict
                        projectId={project.id}
                        tagCatalog={tagCatalogQuery}
                        local={recoveredComposerContent(recovery)}
                        saved={serverDraft?.content ?? null}
                        channels={channels}
                        timeZone={project.timeZone}
                        busy={conflictBusy}
                        savedKnown={conflictVersionKnown}
                        error={autosaveError}
                        onRefresh={() => void reviewConflict()}
                        onUseSaved={() => void resolveConflict(false)}
                        onSaveLocal={() => void resolveConflict(true)}
                        onClose={() => {
                            applyComposerContent(recoveredComposerContent(recovery))
                            recoveryPromptOpen.current = false
                            setRecovery(null)
                        }}
                    />
                ) : null}
                {recovery !== null && autosaveState !== 'conflict' && serverDraftLoadFailed ? (
                    <div className="mb-4" data-new-publication-recovery="true">
                        <QueryErrorState
                            title={m.publication_new_draft_read_failed()}
                            description={m.publication_new_draft_read_retry()}
                            onRetry={() => setServerDraftLoadAttempt(attempt => attempt + 1)}
                        />
                    </div>
                ) : null}
                {restoredNotice || scheduleMovedNotice ? (
                    <div
                        className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-border bg-surface-raised px-3 py-2 text-sm"
                        data-new-publication-restored="true"
                        role="status">
                        {restoredNotice ? (
                            <span className="flex min-w-0 items-center gap-2 text-muted-foreground">
                                <FileTextIcon aria-hidden="true" className="size-4 shrink-0" />
                                {m.publication_new_recovery_restored()}
                            </span>
                        ) : null}
                        <span className="flex items-center gap-1">
                            {restoredNotice ? (
                                // One Start over story: the banner asks for confirmation
                                // through the same dialog as the toolbar button (PUB-10),
                                // so a stray click cannot throw the saved copy away.
                                <Button
                                    disabled={discardingRecovery || pending}
                                    onClick={() => setDiscardConfirmOpen(true)}
                                    size="sm"
                                    type="button"
                                    variant="ghost">
                                    {m.publication_new_recovery_start_over()}
                                </Button>
                            ) : null}
                            {/* Text actions only: no lone icon beside a text button (pattern 8). */}
                            <Button
                                onClick={() => {
                                    setRestoredNotice(false)
                                    setScheduleMovedNotice(false)
                                    setDiscardError(null)
                                }}
                                size="sm"
                                type="button"
                                variant="ghost">
                                {m.common_dismiss()}
                            </Button>
                        </span>
                        {scheduleMovedNotice ? (
                            <span
                                className="w-full text-muted-foreground"
                                data-new-publication-schedule-moved="true">
                                {m.publication_new_schedule_moved()}
                            </span>
                        ) : null}
                        {visibleError || autosaveError ? (
                            <p
                                role="alert"
                                className="w-full break-words text-sm text-state-failed">
                                {visibleError ?? autosaveError}
                            </p>
                        ) : null}
                    </div>
                ) : null}
                {autosaveState === 'account' || autosaveState === 'session' ? (
                    <Alert className="mb-6" role="alert">
                        <AlertTitle>
                            {autosaveState === 'session'
                                ? m.composer_session_ended_title()
                                : m.composer_account_changed_title()}
                        </AlertTitle>
                        <AlertDescription>
                            {autosaveState === 'session'
                                ? m.composer_session_ended_notice()
                                : m.composer_account_changed_notice()}
                        </AlertDescription>
                        <Button
                            className="mt-3"
                            onClick={() => {
                                if (autosaveState === 'session')
                                    void navigate({
                                        to: '/login',
                                        search: {
                                            continue:
                                                window.location.pathname + window.location.search,
                                        },
                                    })
                                else window.location.reload()
                            }}
                            type="button"
                            variant="outline">
                            {autosaveState === 'session'
                                ? m.composer_session_ended_sign_in()
                                : m.composer_account_changed_reload()}
                        </Button>
                    </Alert>
                ) : null}
                {recovery === null && autosaveState === 'conflict' ? (
                    <Alert className="mb-6">
                        <AlertTitle>{m.composer_conflict_title()}</AlertTitle>
                        <AlertDescription>{m.composer_conflict_notice()}</AlertDescription>
                        <Button
                            className="mt-3"
                            onClick={() => void reviewConflict()}
                            type="button"
                            variant="outline">
                            {m.composer_conflict_review()}
                        </Button>
                    </Alert>
                ) : null}
                {!serverDraftReady && autosaveState !== 'account' && autosaveState !== 'session' ? (
                    serverDraftLoadFailed ? (
                        // With a recovery copy the failure already stands above in its own
                        // notice; without one it stands here. Either way no second error.
                        recovery === null ? (
                            <QueryErrorState
                                className="mb-6"
                                title={m.publication_new_draft_read_failed()}
                                description={m.publication_new_draft_read_retry()}
                                onRetry={() => setServerDraftLoadAttempt(attempt => attempt + 1)}
                            />
                        ) : null
                    ) : (
                        // First load only: a skeleton in the composer's shape, never a bare
                        // "Loading" line, and never again once this draft has landed (S19).
                        <SkeletonRegion
                            className="mb-6 space-y-3"
                            label={m.common_loading()}
                            data-new-publication-loading="true">
                            <Skeleton className="h-9 w-72 max-w-full rounded-full" />
                            <Skeleton className="h-10 w-full max-w-md" />
                            <Skeleton className="h-56 w-full" />
                            <div className="flex items-center justify-between gap-3">
                                <Skeleton className="h-4 w-36" />
                                <Skeleton className="h-9 w-44" />
                            </div>
                        </SkeletonRegion>
                    )
                ) : null}
                {visibleError !== null &&
                recovery === null &&
                autosaveState !== 'session' &&
                autosaveState !== 'account' ? (
                    <Alert
                        variant="destructive"
                        className="mb-6 rounded-md border-state-failed/35 bg-state-failed/10">
                        <AlertTitle>{m.publication_new_action_failed()}</AlertTitle>
                        <AlertDescription>{visibleError}</AlertDescription>
                    </Alert>
                ) : null}

                <form
                    ref={formRef}
                    // While the first read is in flight the skeleton above stands in for the
                    // composer, recovery copy included: an inert blank form below it would
                    // only look like an empty composer that ignores every click.
                    hidden={
                        !serverDraftReady &&
                        autosaveState !== 'account' &&
                        autosaveState !== 'session'
                    }
                    aria-busy={
                        !serverDraftReady &&
                        autosaveState !== 'account' &&
                        autosaveState !== 'session'
                    }
                    className={cn(recovery !== null && 'opacity-55')}
                    data-new-publication-form="true"
                    inert={
                        !serverDraftReady ||
                        recovery !== null ||
                        autosaveState === 'account' ||
                        autosaveState === 'session'
                    }
                    onKeyDown={event => {
                        // Escape asks before anything is thrown away (PUB-10). A popover or
                        // dialog inside the composer keeps its own Escape: only the bare
                        // composer asks here.
                        if (event.key !== 'Escape' || event.nativeEvent.isComposing) return
                        if (!hasCurrentComposerContent || discardConfirmOpen) return
                        const target = event.target
                        if (
                            target instanceof HTMLElement &&
                            target.closest(
                                '[data-slot="popover-content"], [data-slot="dialog-content"], [role="dialog"], [data-slot="select-content"], [data-slot="combobox-popup"], [role="listbox"]'
                            )
                        )
                            return
                        event.preventDefault()
                        // The same Escape must not reach the dialog layer and close the
                        // confirmation it just opened.
                        event.stopPropagation()
                        setDiscardConfirmOpen(true)
                    }}
                    onSubmit={event => void handleSubmit(event)}>
                    <section data-new-publication-workspace="true">
                        <PostComposer
                            composition={composition}
                            project={project}
                            activeChannels={activeChannels}
                            channelSets={channelSets}
                            signatures={signatures?.map(signature => signature.text)}
                            defaultSignature={defaultSignature}
                            connections={connections}
                            pending={pending}
                            disabled={recovery !== null}
                            configuredEditor={configuredEditor}
                            createChannel={
                                projectRole === 'owner' || projectRole === 'editor' ? (
                                    <Suspense fallback={null}>
                                        <ChannelCreationDialog
                                            projectId={project.id}
                                            targetLabel={m.channel_create_in_project({
                                                project: project.name,
                                            })}
                                            compact={activeChannels.length > 0}
                                            channels={channels}
                                            onCreate={onCreateChannel}
                                            pending={pending}
                                        />
                                    </Suspense>
                                ) : undefined
                            }
                            pickerTags={pickerTags}
                            onCreateProjectTag={
                                canCreateProjectTag ? onCreateProjectTag : undefined
                            }
                            mediaDisabled={pending || access.status !== 'confirmed'}
                            mediaReadOnly={!access.canWrite()}
                            onMediaPreparationChange={reportMediaPreparation}
                            onError={pauseForSessionError}
                            // Split into a thread while writing it, under the same rule the saved
                            // post uses: the channel's own counting decides when it no longer fits
                            // one message (QA N2).
                            channelContinuation={target => (
                                <ComposerThreadContinuation
                                    channelId={target.channelId}
                                    disabled={pending || authoringBlocked}
                                    document={{
                                        text: composition.activeText,
                                        ...(target.thread !== undefined
                                            ? { thread: target.thread }
                                            : {}),
                                    }}
                                    onChange={document => {
                                        composition.setTargetDocument(
                                            target.id,
                                            document,
                                            typeof document.text === 'string'
                                                ? document.text
                                                : composition.activeText
                                        )
                                        // The split is the channel's own text: show where it lives.
                                        composition.selectContentScope(target.id)
                                    }}
                                    profile={channelProfiles.get(target.channelId)?.profile}
                                    projectId={project.id}
                                />
                            )}
                            footer={
                                <div className="flex w-full flex-wrap items-center justify-between gap-3">
                                    {(autosaveState === 'error' ||
                                        (autosaveState === 'saving' && autosaveRetryPending)) &&
                                    recovery === null ? (
                                        <div
                                            role="alert"
                                            data-composer-autosave-error="true"
                                            className="w-full rounded-md bg-state-failed/10 p-3 text-sm text-state-failed">
                                            <div className="flex flex-wrap items-center justify-between gap-3">
                                                <p className="min-w-0 flex-1">
                                                    {m.publication_new_autosave_unavailable()}
                                                </p>
                                                <Tooltip>
                                                    <TooltipTrigger
                                                        render={
                                                            <Button
                                                                type="button"
                                                                size="sm"
                                                                variant="outline"
                                                                disabled={
                                                                    pending || autosaveRetryPending
                                                                }
                                                                focusableWhenDisabled
                                                                aria-describedby={
                                                                    autosaveRetryPending
                                                                        ? 'new-publication-autosave-status'
                                                                        : undefined
                                                                }

                                                                onClick={retryAutosave}>
                                                                {m.common_retry()}
                                                            </Button>
                                                        }
                                                    />
                                                    <TooltipContent>
                                                        {autosaveRetryPending
                                                            ? m.publication_new_autosave_saving()
                                                            : pending
                                                              ? m.common_loading()
                                                              : undefined}
                                                    </TooltipContent>
                                                </Tooltip>
                                            </div>
                                            {autosaveError ? (
                                                <p className="mt-1 break-words text-xs">
                                                    {autosaveError}
                                                </p>
                                            ) : null}
                                        </div>
                                    ) : null}
                                    {mediaPreparationPending ? (
                                        <p
                                            id="new-publication-media-preparation"
                                            role="status"
                                            className="w-full text-sm text-muted-foreground">
                                            {m.publication_new_media_preparation_pending()}
                                        </p>
                                    ) : null}
                                    <span className="flex items-center gap-2">
                                        <span
                                            id="new-publication-autosave-status"
                                            aria-live="polite"
                                            className="min-h-4 text-xs text-muted-foreground">
                                            {autosaveStatus}
                                        </span>
                                        {hasCurrentComposerContent ? (
                                            <Button
                                                type="button"
                                                size="sm"
                                                variant="ghost"
                                                disabled={discardingRecovery || pending}
                                                onClick={() => setDiscardConfirmOpen(true)}>
                                                {m.publication_new_recovery_start_over()}
                                            </Button>
                                        ) : null}
                                    </span>
                                    {/* The committing actions never leave the screen: with no channel
                                    chosen they stay, disabled, beside the reason (QA1A-20). */}
                                    <div className="flex w-full flex-col items-stretch gap-1.5 page-sm:w-auto page-sm:items-end">
                                        {actionsReason !== null ? (
                                            <p
                                                id="new-publication-actions-reason"
                                                className="text-xs text-muted-foreground page-sm:text-end">
                                                {actionsReason}
                                            </p>
                                        ) : null}
                                        <div className="flex flex-wrap justify-end gap-2">
                                            <Button
                                                name="publication-action"
                                                type="submit"
                                                value="draft"
                                                variant="ghost"
                                                aria-describedby={
                                                    actionsReason !== null
                                                        ? 'new-publication-actions-reason'
                                                        : mediaPreparationPending
                                                          ? 'new-publication-media-preparation'
                                                          : undefined
                                                }
                                                disabled={draftDisabled}>
                                                <FileTextIcon aria-hidden="true" />
                                                {m.publication_new_create_draft()}
                                            </Button>
                                            <div className="flex gap-px">
                                                <Button
                                                    name="publication-action"
                                                    type="submit"
                                                    value="schedule"
                                                    className="rounded-e-none"
                                                    aria-describedby={
                                                        actionsReason !== null
                                                            ? 'new-publication-actions-reason'
                                                            : mediaPreparationPending
                                                              ? 'new-publication-media-preparation'
                                                              : undefined
                                                    }
                                                    disabled={scheduleDisabled}>
                                                    <CalendarAddIcon aria-hidden="true" />
                                                    <span>
                                                        {selectedPublicationCount > 0
                                                            ? m.publication_new_schedule_count({
                                                                  count: selectedPublicationCount,
                                                              })
                                                            : m.publication_new_schedule_manual()}
                                                    </span>
                                                    <Kbd className="ms-1 hidden font-mono text-[10px] opacity-75 page-sm:inline-flex">
                                                        {getModifierKey()}↵
                                                    </Kbd>
                                                </Button>
                                                <ComposerMoreActions
                                                    ideaDisabled={draftDisabled}
                                                    onAction={submitAs}
                                                    planDisabled={scheduleDisabled}
                                                    publishNow={
                                                        publishNowOffered
                                                            ? {
                                                                  disabled: publishNowDisabled,
                                                                  unconnected:
                                                                      publishNowUnconnected,
                                                              }
                                                            : null
                                                    }
                                                />
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            }
                        />
                    </section>
                </form>
                <Dialog
                    open={discardConfirmOpen}
                    onOpenChange={open => {
                        setDiscardConfirmOpen(open)
                        if (!open) setDiscardError(null)
                    }}>
                    <DialogContent>
                        <DialogHeader>
                            <DialogTitle>{m.publication_new_discard_title()}</DialogTitle>
                            <DialogDescription>
                                {m.publication_new_discard_description()}
                            </DialogDescription>
                        </DialogHeader>
                        {/* The refusal belongs where the person acted: a draft that could not be
                        read, or the save error the delete raised, said inside the panel. */}
                        {discardError !== null || autosaveError !== null ? (
                            <p
                                role="alert"
                                className="text-sm text-state-failed"
                                data-discard-error="true">
                                {discardError ?? autosaveError}
                                {discardError === null
                                    ? null
                                    : ` ${m.publication_new_draft_read_retry()}`}
                            </p>
                        ) : null}
                        {/* Long locale labels wrap instead of clipping at the dialog edge (QA2-01). */}
                        <DialogFooter className="flex-wrap">
                            <Button
                                type="button"
                                variant="ghost"
                                className="whitespace-normal"
                                disabled={discardingRecovery}
                                onClick={() => setDiscardConfirmOpen(false)}>
                                {m.editor_keep_changes()}
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                className="whitespace-normal"
                                disabled={discardingRecovery}
                                onClick={() => {
                                    void startOver().then(discarded => {
                                        if (discarded) setDiscardConfirmOpen(false)
                                    })
                                }}>
                                {m.editor_discard_changes()}
                            </Button>
                        </DialogFooter>
                    </DialogContent>
                </Dialog>
            </PageColumn>
        </main>
    )
}

type ComposerAction = PublicationCreationMode | 'idea'

/** The less common ways to finish a post, each saying what it does. */
function ComposerMoreActions({
    ideaDisabled,
    onAction,
    planDisabled,
    publishNow,
}: {
    readonly ideaDisabled: boolean
    readonly onAction: (action: ComposerAction) => void
    readonly planDisabled: boolean
    /** Null when no channel of the post publishes by itself. */
    readonly publishNow: { readonly disabled: boolean; readonly unconnected: boolean } | null
}) {
    const actions = [
        publishNow === null
            ? null
            : {
                  action: 'now' as const,
                  disabled: publishNow.disabled,
                  Icon: Rocket2Icon,
                  label: m.composer_publish_now_label(),
                  hint: publishNow.unconnected
                      ? m.publication_new_automatic_connection_required()
                      : m.composer_publish_now_hint(),
              },
        {
            action: 'planned' as const,
            disabled: planDisabled,
            Icon: CalendarIcon,
            label: m.publication_new_plan_button(),
            hint: m.composer_plan_hint(),
        },
        {
            action: 'idea' as const,
            disabled: ideaDisabled,
            Icon: LightbulbIcon,
            label: m.composer_save_as_idea_label(),
            hint: m.composer_idea_hint(),
        },
    ].filter(item => item !== null)
    return (
        <DropdownMenu>
            <DropdownMenuTrigger
                render={
                    <IconButton
                        className="h-auto self-stretch rounded-s-none"
                        label={m.composer_more_actions_label()}
                        type="button"
                        variant="default"
                    />
                }>
                <AltArrowDownIcon aria-hidden="true" />
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-80" side="top">
                {actions.map(({ action, disabled, Icon, label, hint }) => (
                    <DropdownMenuItem
                        key={action}
                        className="items-start gap-3 py-2.5"
                        disabled={disabled}
                        onClick={() => onAction(action)}>
                        <Icon aria-hidden="true" className="mt-0.5" />
                        <span className="grid min-w-0 gap-0.5">
                            <span className="font-medium">{label}</span>
                            <span className="text-xs text-muted-foreground">{hint}</span>
                        </span>
                    </DropdownMenuItem>
                ))}
            </DropdownMenuContent>
        </DropdownMenu>
    )
}

function resolveRecoveredContentScope(recovery: PublicationComposerDraftContent) {
    if (recovery.activeContentScopeId === publicationSharedTabId) return publicationSharedTabId
    if (
        recovery.activeContentScopeId !== undefined &&
        recovery.publicationTargets.some(target => target.id === recovery.activeContentScopeId)
    ) {
        return recovery.activeContentScopeId
    }

    return recovery.customizedContentTargetIds.includes(recovery.activePublicationTabId)
        ? recovery.activePublicationTabId
        : publicationSharedTabId
}
