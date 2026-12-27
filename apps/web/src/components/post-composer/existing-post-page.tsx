import { isLatePost } from '@postdot/core'
import {
    canSharePublicationForReview,
    detectStructuredText,
    plainStructuredText,
    profileSupportsThread,
} from '@postdot/core'
import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Dialog, DialogContent, DialogTitle, DialogFooter } from '@postdot/ui/components/dialog'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { DropdownMenuItem, DropdownMenuSeparator } from '@postdot/ui/components/dropdown-menu'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { toast } from '@postdot/ui/components/toast'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { CalendarMinimalisticIcon } from '@solar-icons/react/linear/calendar-minimalistic'
import { CopyIcon } from '@solar-icons/react/linear/copy'
import { ForbiddenIcon } from '@solar-icons/react/linear/forbidden'
import { ShareIcon } from '@solar-icons/react/linear/share'
import { TrashBinTrashIcon } from '@solar-icons/react/linear/trash-bin-trash'
import { UndoLeftIcon } from '@solar-icons/react/linear/undo-left'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link, useNavigate, useBlocker, useRouterState } from '@tanstack/react-router'
import { lazy, Suspense, useMemo, useState, useEffect, useRef, type SetStateAction } from 'react'

import {
    PublicationStatus,
    formatSchedule,
    publicationMoment,
} from '@/components/dashboard-publication-parts'
import { ChannelAvatar } from '@/components/identity-visuals'
import { LanguageCombobox } from '@/components/language-combobox'
import { PageFrame } from '@/components/page-frame'
import { PageLoadingSkeleton } from '@/components/page-loading-skeleton'
import { PostAssigneePicker } from '@/components/post-assignee-picker'
import { PostCancellationDialog } from '@/components/post-cancellation-dialog'
import { PostCommentThread } from '@/components/post-comment-thread'
import { PostDeletionDialog } from '@/components/post-deletion-dialog'
import { PostSourceReview } from '@/components/post-source-review'
import { PublicationActivityTimeline } from '@/components/publication-activity-timeline'
import { PublicationBulkScheduleDialog } from '@/components/publication-bulk-schedule-dialog'
import { PublicationEditorStatus } from '@/components/publication-editor-status'
import type { ReviewLinkDestination } from '@/components/publication-review-link-dialog'
import { PublicationTargetEditor } from '@/components/publication-target-editor'
import { ReconnectChannelLink } from '@/components/reconnect-channel-link'
import { useProjectLifecycle } from '@/components/resource-lifecycle-section'
import { UnsavedChangesBar } from '@/components/unsaved-changes-bar'
import { api, ApiError, formatApiError } from '@/lib/api'
import { client, unwrap } from '@/lib/api-transport'
import {
    applyPostToChannel,
    channelVersionFollowsSource,
    postFromChannelVersion,
} from '@/lib/channel-version-follow'
import { useDashboardUserId, useProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import { countStaleChannelVersions } from '@/lib/post-source-review'
import {
    useProjectPostPolicy,
    useProjectPublicationActions,
    useTrashedPosts,
} from '@/lib/project-publication-actions'
import type { PublicationCalendarView } from '@/lib/publication-calendar-events'
import { shortExcerpt } from '@/lib/publication-identity'
import { connectionNeedsRepair, publicationErrorText } from '@/lib/publication-lifecycle'
import { isManualPublicationDue } from '@/lib/publication-lifecycle'
import { getTargetPreviewBody } from '@/lib/publication-preview'
import { getTargetEditorFields } from '@/lib/target-editor'
import { type MediaSelection } from '@/lib/target-media'
import * as m from '@/paraglide/messages.js'
import { providerRegistry } from '@/providers/registry'

import { ChannelContinuation } from './channel-options'
import { ExistingPostChannels } from './existing-post-channels'
import {
    compositionChannelContent,
    compositionSource,
    isCompositionChannelLocked,
} from './existing-post-composition'
import { ExistingPostMarketing } from './existing-post-marketing'
import { ExistingPostTags } from './existing-post-tags'
import { loadExistingPost } from './load-existing-post'
import { keepQuotesThenRewrite } from './pending-quote-keeping'
import { PostChannelPreview } from './post-channel-preview'
import { PostComposer } from './post-composer'
import { PostPageMenu } from './post-page-menu'
import { forgetPendingQuotes, keepPendingQuotes, PostPendingQuotes } from './post-pending-quotes'
import { SharedThreadHint } from './thread-split-overview'
import { useExistingPostComposition, type ExistingPostData } from './use-existing-post-composition'
import { usePostEditorAccess } from './use-post-editor-access'

const PostChannelPanel = lazy(() =>
    import('./post-channel-panel').then(module => ({ default: module.PostChannelPanel }))
)
const PublicationReviewLinkDialog = lazy(() =>
    import('@/components/publication-review-link-dialog').then(module => ({
        default: module.PublicationReviewLinkDialog,
    }))
)

export function ExistingPostPage(props: {
    readonly initialData: ExistingPostData
    readonly activePublicationId?: string
    readonly backToCalendar?: { readonly date?: string; readonly view?: PublicationCalendarView }
    readonly queryError?: unknown
    readonly configuredEditor?: boolean
}) {
    const { project } = useProjectDashboard()
    const userId = useDashboardUserId()
    const lifecycle = useProjectLifecycle(project.id)
    // The lifecycle read is part of loading this page: while it is open the page shows
    // its skeleton, never a blank screen that silently swallows clicks. A refetch of
    // an already-loaded lifecycle keeps its data and never brings the skeleton back.
    if (!lifecycle.data)
        return (
            <div className="px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
                <PageLoadingSkeleton rows={4} />
            </div>
        )
    return (
        <ExistingPostEditor key={userId} {...props} archived={lifecycle.data.state !== 'active'} />
    )
}

function ExistingPostEditor({
    initialData,
    activePublicationId,
    backToCalendar,
    queryError,
    configuredEditor = true,
    archived,
}: {
    readonly initialData: ExistingPostData
    readonly activePublicationId?: string
    readonly backToCalendar?: { readonly date?: string; readonly view?: PublicationCalendarView }
    readonly queryError?: unknown
    readonly configuredEditor?: boolean
    readonly archived: boolean
}) {
    const { locale } = useLanguage()
    const { project, channels, connections } = useProjectDashboard()
    // RC-080 pass 2: the existing-post composer never received the project
    // signatures, so Insert signature was unreachable here even when the
    // project has them. Same query the new-post page runs.
    const signaturesQuery = useQuery({
        queryKey: ['project-signatures', project.id],
        queryFn: async () =>
            unwrap(await client.api.projects({ projectId: project.id }).signatures.get()),
    })
    const signatures = signaturesQuery.data?.signatures
    const defaultSignature = signatures?.find(signature => signature.isDefault)?.text
    const access = usePostEditorAccess(project.id)
    const readOnly = access.role === 'viewer' || archived
    const userId = useDashboardUserId()
    const navigate = useNavigate()
    const session = useExistingPostComposition({
        initialData,
        activePublicationId,
        userId,
        projectId: project.id,
        timeZone: project.timeZone,
        readOnly,
        accessStatus: access.status,
        accessEpoch: access.epoch,
        getAccessEpoch: access.getAccessEpoch,
        onAccessRefused: access.onAccessRefused,
        onAccessReconciled: access.onAccessReconciled,
    })
    const { composition, data } = session
    const [mediaPending, setMediaPending] = useState(false)
    const postActions = useProjectPublicationActions({ showsErrors: true })
    const [cancelAllOpen, setCancelAllOpen] = useState(false)
    const [deleteOpen, setDeleteOpen] = useState(false)
    const [scheduleOpen, setScheduleOpen] = useState(false)
    const [reviewLinkOpen, setReviewLinkOpen] = useState(false)
    const [scheduling, setScheduling] = useState(false)
    const policy = useProjectPostPolicy(project.id, !readOnly)
    const trash = useTrashedPosts(project.id, deleteOpen)
    const scheduledEditors = data.editors.filter(editor => editor.publication.state === 'scheduled')
    const draftEditors = data.editors.filter(editor => editor.publication.state === 'draft')
    // Destinations a review link can be shared for: the post's unpublished publications,
    // in project channel order, each with its provider mark.
    const reviewDestinations: ReviewLinkDestination[] = data.editors
        .filter(editor => canSharePublicationForReview(editor.publication.state))
        .map(editor => ({
            publicationId: editor.publication.id,
            channelName: editor.channel.name,
            channel: editor.channel,
        }))
    // Nothing on "All channels" can reach a channel any more: show the post, offer reuse.
    const everyChannelLocked =
        composition.publicationTargets.length > 0 &&
        composition.publicationTargets.every(target => target.locked)
    // Reuse is offered once nothing is pending: an uncertain delivery needs its answer first.
    const everyChannelFinished =
        data.editors.length > 0 &&
        data.editors.every(editor => ['published', 'cancelled'].includes(editor.publication.state))
    const everyChannelCancelled =
        data.editors.length > 0 &&
        data.editors.every(editor => editor.publication.state === 'cancelled')
    // The client decisions the summary carries, by publication: the detail shows a
    // destination's own decision, and a reload refreshes them with the editors.
    const clientReviews = new Map(
        data.publications.map(publication => [publication.id, publication.clientReview] as const)
    )
    const activeEditor = data.editors.find(
        editor => editor.publication.id === composition.activeContentScopeId
    )
    const previewEditor = activeEditor ?? data.editors[0]
    const previewContent = previewEditor
        ? compositionChannelContent(composition, previewEditor)
        : null
    const activeTarget = composition.activeContentTarget
    const source = compositionSource(composition, data.post.sourceContent)
    const ownSource =
        activeEditor && previewContent
            ? postFromChannelVersion(
                  activeTarget?.locked
                      ? (activeEditor.selectedTargetProfile ?? activeEditor.profile).profile
                      : activeEditor.profile.profile,
                  previewContent,
                  source
              )
            : source
    function changeTarget(content: Record<string, unknown>) {
        if (!activeEditor || activeTarget?.locked || access.status !== 'confirmed' || readOnly)
            return
        composition.setTargetDocument(
            activeEditor.publication.id,
            content,
            getTargetPreviewBody(activeEditor.profile.profile, content),
            !channelVersionFollowsSource(activeEditor.profile.profile, source, content)
        )
    }
    const surfaceComposition = {
        ...composition,
        postTitle: ownSource.headline ?? '',
        sourceMedia: [...ownSource.media],
        onPostTitleChange: activeEditor
            ? (value: SetStateAction<string>) => {
                  const next = typeof value === 'function' ? value(ownSource.headline ?? '') : value
                  const { headline: _headline, ...rest } = ownSource
                  changeTarget(
                      applyPostToChannel(
                          activeEditor.profile.profile,
                          { ...rest, ...(next ? { headline: next } : {}) },
                          previewContent!
                      ) ?? previewContent!
                  )
              }
            : composition.onPostTitleChange,
        onSourceMediaChange: activeEditor
            ? (value: SetStateAction<MediaSelection[]>) => {
                  const next = typeof value === 'function' ? value([...ownSource.media]) : value
                  changeTarget(
                      applyPostToChannel(
                          activeEditor.profile.profile,
                          { ...ownSource, media: next },
                          previewContent!
                      ) ?? previewContent!
                  )
              }
            : composition.onSourceMediaChange,
    }
    const blocked = readOnly || session.sessionEnded !== null || access.status !== 'confirmed'
    // UX-774: a channel that is finished, locked or published by hand opens as the platform
    // shows it; Edit switches it to its editor. A draft opens in its editor.
    const [editingIds, setEditingIds] = useState<ReadonlySet<string>>(() => new Set())
    const activeReadsByDefault =
        activeTarget !== undefined &&
        activeEditor !== undefined &&
        (activeTarget.locked === true ||
            activeEditor.publication.state === 'published' ||
            (activeEditor.publication.deliveryMode === 'manual' &&
                activeEditor.publication.state !== 'draft'))
    const activeReading =
        activeReadsByDefault &&
        activeTarget !== undefined &&
        !editingIds.has(activeTarget.id) &&
        !session.pendingIds.has(activeTarget.id)
    const canSwitchReading = activeReadsByDefault && activeTarget?.locked !== true && !blocked
    function changeReading(reading: boolean) {
        if (!activeTarget) return
        const id = activeTarget.id
        setEditingIds(current => {
            const next = new Set(current)
            if (reading) next.delete(id)
            else next.add(id)
            return next
        })
    }
    const queryClient = useQueryClient()
    // GH #155: a split of one channel can also remove the markers from the post text, and
    // "All channels" points to the channels written as a thread.
    const [splitRequest, setSplitRequest] = useState<string | null>(null)
    const postTextDetection = useMemo(
        () => detectStructuredText(composition.postContent),
        [composition.postContent]
    )
    // Read only on "All channels", where the hint names them.
    const markedChannels = activeEditor
        ? []
        : data.editors.flatMap(editor => {
              const target = composition.publicationTargets.find(
                  item => item.id === editor.publication.id
              )
              if (!target || target.locked || !profileSupportsThread(editor.profile.profile))
                  return []
              const text = getTargetPreviewBody(
                  editor.profile.profile,
                  compositionChannelContent(composition, editor)
              )
              return detectStructuredText(text)
                  ? [{ id: editor.publication.id, name: editor.channel.name }]
                  : []
          })
    /** Channels that follow the post text and take threads: cleaning gives them their own text. */
    function threadFollowers(splitId?: string) {
        return data.editors.flatMap(editor => {
            if (editor.publication.id === splitId || !profileSupportsThread(editor.profile.profile))
                return []
            const target = composition.publicationTargets.find(
                item => item.id === editor.publication.id
            )
            if (!target || target.locked || target.customized) return []
            return [{ target, document: compositionChannelContent(composition, editor), editor }]
        })
    }
    /**
     * Removes the markers from the post text. Channels that follow it and take threads keep their
     * text, markers included, so each can still be split; the others follow the clean text.
     * Returns the undo.
     */
    function cleanPostText(splitId?: string): () => void {
        if (!postTextDetection) return () => {}
        const previousText = composition.postContent
        const kept = threadFollowers(splitId)
        for (const { target, document, editor } of kept)
            composition.setTargetDocument(
                target.id,
                document,
                getTargetPreviewBody(editor.profile.profile, document),
                true
            )
        composition.onPostContentChange(plainStructuredText(postTextDetection))
        return () => {
            composition.onPostContentChange(previousText)
            for (const { target, document } of kept)
                composition.setTargetDocument(
                    target.id,
                    target.contentDocument ?? document,
                    target.content,
                    false
                )
        }
    }
    // Read after an await: the post text and channels as they are now, not as they were when
    // the action started (GH #158).
    const latestCleanup = useRef({ postTextDetection, cleanPostText })
    latestCleanup.current = { postTextDetection, cleanPostText }
    const [cleaning, setCleaning] = useState(false)
    async function cleanPostTextFromShared() {
        if (!postTextDetection || cleaning) return
        setCleaning(true)
        let result: { readonly kept: readonly string[]; readonly undo: () => void } | null
        try {
            // The quotes are saved first; the markers then leave the text as it is by then, so
            // typing goes on while they save.
            result = await keepQuotesThenRewrite({
                quotes: () => latestCleanup.current.postTextDetection?.quotes ?? null,
                keep: quotes =>
                    quotes.length > 0
                        ? keepPendingQuotes(queryClient, project.id, data.post.id, quotes)
                        : Promise.resolve([]),
                forget: ids => forgetPendingQuotes(queryClient, project.id, data.post.id, ids),
                rewrite: () => latestCleanup.current.cleanPostText(),
            })
        } catch {
            toast.add({ title: m.thread_split_quote_failed(), type: 'error' })
            return
        } finally {
            setCleaning(false)
        }
        if (result === null) return
        const { kept: keptQuotes, undo } = result
        toast.add({
            title: m.thread_split_post_text_cleaned(),
            description: keptQuotes.length > 0 ? m.thread_split_quote_kept() : undefined,
            type: 'success',
            timeout: 10_000,
            actionProps: {
                children: m.common_undo(),
                onClick: () => {
                    undo()
                    if (keptQuotes.length > 0)
                        forgetPendingQuotes(queryClient, project.id, data.post.id, keptQuotes)
                },
            },
        })
    }
    async function restoreCancelledPost() {
        const epoch = access.getAccessEpoch()
        const restored = await postActions.onRestorePublications(
            data.editors.map(editor => editor.publication.id)
        )
        if (restored && epoch === access.getAccessEpoch()) await session.reload()
    }
    function requestSplit(publicationId: string) {
        setEditingIds(current => new Set(current).add(publicationId))
        setSplitRequest(publicationId)
        select(publicationId)
    }
    const publishedLinks = data.editors.flatMap(editor =>
        editor.publication.state === 'published' &&
        editor.publication.externalUrl &&
        /^https?:\/\//i.test(editor.publication.externalUrl)
            ? [{ channel: editor.channel.name, url: editor.publication.externalUrl }]
            : []
    )
    const staleCount = countStaleChannelVersions(
        data.publications,
        channels,
        data.post.sourceRevision
    )
    useEffect(() => {
        const keydown = (event: KeyboardEvent) => {
            if (!event.isComposing && (event.metaKey || event.ctrlKey) && event.key === 'Enter') {
                const button = document.querySelector<HTMLButtonElement>('[data-post-save]')
                if (button && !button.disabled) {
                    event.preventDefault()
                    button.click()
                }
            }
        }
        window.addEventListener('keydown', keydown)
        return () => window.removeEventListener('keydown', keydown)
    }, [])
    useEffect(() => {
        if (queryError instanceof ApiError && [403, 404].includes(queryError.status))
            access.onAccessRefused()
    }, [queryError, access.onAccessRefused])
    // Without confirmed access there is nothing to save here and the local work stays in its
    // recovery copy, so leaving is never blocked (the denial page has no dialog to answer).
    // Guard only edits the server does not hold yet: a version saved but not applied
    // (pendingIds) survives leaving and shows again in the bar on return.
    const leaveGuarded = access.status === 'confirmed' && !session.sessionEnded && session.dirty
    // The blocker may keep its first callback; read the current guard through a ref.
    const leaveGuardedRef = useRef(leaveGuarded)
    leaveGuardedRef.current = leaveGuarded
    const blocker = useBlocker({
        shouldBlockFn: ({ next }) =>
            leaveGuardedRef.current &&
            !data.editors.some(editor =>
                next.pathname.endsWith(`/publications/${editor.publication.id}`)
            ),
        enableBeforeUnload: leaveGuarded,
        withResolver: true,
    })
    const pathname = useRouterState({ select: state => state.location.pathname })
    const onPublicationRoute = pathname.includes('/publications/')
    // The selected channel is the URL, not reducer state alone: a reload or a cold open must
    // land on the same tab with the same sections (QA2A-2). While edits are unsaved the URL
    // stays put, because crossing routes would remount the page and lose them; the local
    // recovery copy keeps the scope instead.
    const select = (id: string) => {
        composition.selectContentScope(id)
        if (session.dirty || session.pendingIds.size > 0) return
        if (onPublicationRoute) {
            if (id === 'shared')
                void navigate({
                    to: '/dashboard/projects/$projectId/posts/$postId',
                    params: { projectId: project.id, postId: data.post.id },
                    search: backToCalendar ? { ...backToCalendar, from: 'calendar' } : undefined,
                    replace: true,
                })
            else if (id !== activePublicationId)
                void navigate({
                    to: '/dashboard/projects/$projectId/publications/$publicationId',
                    params: { projectId: project.id, publicationId: id },
                    search: backToCalendar ? { ...backToCalendar, from: 'calendar' } : undefined,
                    replace: true,
                })
            return
        }
        void navigate({
            to: '/dashboard/projects/$projectId/posts/$postId',
            params: { projectId: project.id, postId: data.post.id },
            search: {
                ...(!configuredEditor ? { editor: 'legacy' as const } : {}),
                ...(backToCalendar ? { ...backToCalendar, from: 'calendar' as const } : {}),
                ...(id === 'shared' ? {} : { publicationId: id }),
            },
            replace: true,
        })
    }
    if (access.status === 'denied')
        return <main className="px-4 py-8 page-sm:px-6 page-lg:px-8">{access.notice}</main>
    const pendingCount = session.pendingIds.size
    const postChangesPending =
        session.dirty || pendingCount > 0 || mediaPending || session.saving || session.applying
    async function duplicatePost() {
        const epoch = access.getAccessEpoch()
        const postId = await postActions.onDuplicatePost(data.post.id)
        if (postId === null || epoch !== access.getAccessEpoch()) return
        await navigate({
            to: '/dashboard/projects/$projectId/posts/$postId',
            params: { projectId: project.id, postId },
        })
    }
    // One schedule for every draft channel (PUB-11): the per-channel popovers
    // stay for individual times, but a saved draft must offer scheduling the
    // whole post without opening each channel in turn.
    async function scheduleAllDrafts(scheduledAt: number): Promise<boolean> {
        if (scheduling) return false
        setScheduling(true)
        try {
            if (!(await session.flush())) {
                toast.add({ title: m.post_schedule_save_failed(), type: 'error' })
                return false
            }
            // Flush may have bumped draft revisions: promote against a fresh read.
            const fresh = await loadExistingPost(project.id, data.post.id, undefined, userId)
            const drafts = fresh.editors.filter(editor => editor.publication.state === 'draft')
            let scheduled = 0
            let firstFailure: unknown = null
            for (const editor of drafts) {
                try {
                    await api.promotePublicationDraft(
                        project.id,
                        editor.publication.id,
                        editor.draft.revision,
                        scheduledAt,
                        userId
                    )
                    scheduled += 1
                } catch (caught) {
                    firstFailure ??= caught
                }
            }
            await session.reload()
            if (scheduled === drafts.length) return true
            if (scheduled > 0) {
                toast.add({
                    title: m.post_schedule_message({
                        scheduled: formatMessageNumber(scheduled),
                        total: formatMessageNumber(drafts.length),
                    }),
                    type: 'error',
                })
                return true
            }
            toast.add({ title: formatApiError(firstFailure), type: 'error' })
            return false
        } finally {
            setScheduling(false)
        }
    }
    const draftStatus = session.draftSaving ? m.editor_saving() : m.editor_saved()
    // The save contract for every editable publication, not only drafts (audit D2):
    // each publication that saves itself while the person writes — a draft channel, or
    // the post text its channels follow — says "Saving…" then "Saved". Changes waiting
    // for the pending-changes bar are not saved yet, so the line stays out of its way.
    const pendingInScope =
        activeEditor === undefined
            ? pendingCount > 0
            : session.pendingIds.has(activeEditor.publication.id)
    const saveStatusVisible =
        !blocked &&
        !pendingInScope &&
        (session.hasDrafts || pendingCount === 0) &&
        session.saveState !== 'conflict' &&
        session.saveState !== 'error' &&
        data.editors.some(editor => !isCompositionChannelLocked(editor))
    // The page frame owns the padding, the header and the column (ADR-103 §2); this page only
    // supplies its four parts.
    const pageTitle =
        // Named as the queue names it (publicationIdentityLabel).
        data.post.title ||
        shortExcerpt(composition.postContent || composition.postTitle) ||
        (composition.sourceMedia.length > 0
            ? m.publication_media_count({
                  count: formatMessageNumber(composition.sourceMedia.length),
              })
            : m.search_untitled_post())
    const pageAction = readOnly ? undefined : (
        <>
            {draftEditors.length > 0 ? (
                <Button
                    variant="outline"
                    data-post-schedule-action
                    disabled={blocked || postActions.pending || scheduling}
                    onClick={() => setScheduleOpen(true)}>
                    <CalendarMinimalisticIcon aria-hidden="true" />
                    {m.publication_new_schedule_settings()}
                </Button>
            ) : null}
            {/* Cancelling, duplicating and deleting live in one overflow menu
                (ADR-103 §5, audit D4). */}
            <PostPageMenu disabled={blocked || postActions.pending || postChangesPending}>
                {everyChannelLocked && everyChannelFinished ? (
                    <>
                        <DropdownMenuItem
                            data-post-duplicate-action
                            disabled={blocked || postActions.pending}
                            onClick={() => void duplicatePost()}>
                            <CopyIcon aria-hidden="true" />
                            {m.post_duplicate_as_draft()}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                    </>
                ) : null}
                {reviewDestinations.length > 0 ? (
                    <>
                        <DropdownMenuItem
                            data-post-share-review-action
                            disabled={blocked || postActions.pending}
                            onClick={() => setReviewLinkOpen(true)}>
                            <ShareIcon aria-hidden="true" />
                            {m.approval_share_for_review()}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                    </>
                ) : null}
                {scheduledEditors.length > 0 ? (
                    <>
                        <DropdownMenuItem
                            data-post-cancel-all-action
                            onClick={() => setCancelAllOpen(true)}>
                            <ForbiddenIcon aria-hidden="true" />
                            {m.post_cancel_all()}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                    </>
                ) : null}
                <DropdownMenuItem
                    variant="destructive"
                    data-post-delete-action
                    onClick={() => setDeleteOpen(true)}>
                    <TrashBinTrashIcon aria-hidden="true" />
                    {/* One name for this action, on this page and in the queue (QA2A-11). */}
                    {m.post_move_to_trash()}
                </DropdownMenuItem>
            </PostPageMenu>
        </>
    )
    const pageBack = (
        <Link
            className={buttonVariants({ size: 'sm', variant: 'ghost' })}
            to={
                backToCalendar
                    ? '/dashboard/projects/$projectId/calendar'
                    : '/dashboard/projects/$projectId/queue'
            }
            params={{ projectId: project.id }}
            search={
                backToCalendar ?? {
                    filter: undefined,
                    sort: undefined,
                    tagIds: undefined,
                }
            }>
            <AltArrowLeftIcon aria-hidden="true" />
            {backToCalendar ? m.editor_back_to_calendar() : m.editor_back_to_queue()}
        </Link>
    )
    return (
        <PageFrame action={pageAction} back={pageBack} column="dashboard" title={pageTitle}>
            {access.notice}
            <Dialog
                open={blocker.status === 'blocked'}
                onOpenChange={open => {
                    if (!open && blocker.status === 'blocked') blocker.reset()
                }}>
                <DialogContent>
                    <DialogTitle>{m.post_source_leave()}</DialogTitle>
                    <DialogFooter>
                        <Button
                            variant="ghost"
                            onClick={() => blocker.status === 'blocked' && blocker.reset()}>
                            {m.common_cancel()}
                        </Button>
                        <Button
                            variant="destructive"
                            onClick={() => blocker.status === 'blocked' && blocker.proceed()}>
                            {m.publication_new_recovery_discard()}
                        </Button>
                    </DialogFooter>
                </DialogContent>
            </Dialog>
            {everyChannelLocked && everyChannelFinished && everyChannelCancelled && !readOnly ? (
                <div
                    data-post-locked-notice
                    className="mb-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm text-muted-foreground">
                    <p>{m.post_all_cancelled_notice()}</p>
                    <Button
                        size="sm"
                        variant="outline"
                        data-post-restore-action
                        disabled={blocked || postActions.pending}
                        onClick={() => void restoreCancelledPost()}>
                        <UndoLeftIcon aria-hidden="true" />
                        {m.publication_restore()}
                    </Button>
                </div>
            ) : null}
            {postActions.error && !cancelAllOpen && !deleteOpen ? (
                <p role="alert" className="mb-3 text-sm text-state-failed">
                    {postActions.error}
                </p>
            ) : null}
            <PublicationBulkScheduleDialog
                open={scheduleOpen}
                onOpenChange={setScheduleOpen}
                onSchedule={scheduleAllDrafts}
                pending={scheduling || postActions.pending}
                selectedCount={draftEditors.length}
                timeZone={project.timeZone}
                title={m.publication_new_schedule_settings()}
            />
            {reviewDestinations.length > 0 ? (
                <Suspense fallback={null}>
                    <PublicationReviewLinkDialog
                        open={reviewLinkOpen}
                        onOpenChange={setReviewLinkOpen}
                        projectId={project.id}
                        destinations={reviewDestinations}
                        requestId={null}
                        timeZone={project.timeZone}
                    />
                </Suspense>
            ) : null}
            <PostCancellationDialog
                open={cancelAllOpen}
                onOpenChange={setCancelAllOpen}
                pending={postActions.pending}
                error={postActions.error}
                channels={scheduledEditors.map(editor => ({
                    publicationId: editor.publication.id,
                    channel: editor.channel,
                }))}
                onConfirm={async () => {
                    const epoch = access.getAccessEpoch()
                    const cancelled = await postActions.onCancelPost(
                        data.post.id,
                        scheduledEditors.map(editor => editor.publication.id),
                        () => session.reload()
                    )
                    if (epoch === access.getAccessEpoch()) await session.reload()
                    return cancelled
                }}
            />
            <PostDeletionDialog
                open={deleteOpen}
                onOpenChange={setDeleteOpen}
                pending={postActions.pending}
                error={postActions.error}
                canRemovePublished={policy.data?.permissions.canRemovePublishedPosts ?? false}
                complete={policy.data !== undefined}
                retentionDays={trash.data?.retentionDays}
                channels={data.editors.map(editor => ({
                    publication: editor.publication,
                    channel: editor.channel,
                }))}
                onConfirm={async (publishedIds, scheduledIds) => {
                    const deleted = await postActions.onDeletePost(
                        data.post.id,
                        publishedIds,
                        scheduledIds
                    )
                    if (deleted)
                        await navigate({
                            to: '/dashboard/projects/$projectId/queue',
                            params: { projectId: project.id },
                            search: { filter: undefined, sort: undefined, tagIds: undefined },
                        })
                    return deleted
                }}
            />
            {/* A background update is told after the work it updated, never above it.
                    A conflict is told once, by the card below with its choices. */}
            {session.passive || session.sessionEnded || session.saveState === 'conflict' ? null : (
                <PublicationEditorStatus
                    message={session.message}
                    passive={session.passive}
                    saveState={session.saveState}
                />
            )}
            {!readOnly ? (
                <PostSourceReview
                    projectId={project.id}
                    postId={data.post.id}
                    staleCount={staleCount}
                    accessEpoch={access.epoch}
                    // The refresh after each updated channel must not stop the review
                    // half way; every update is checked against its expected revision.
                    disabled={blocked || session.dirty}
                    onApplied={() => void session.reload()}
                    onRefresh={() => void session.reload()}
                />
            ) : null}
            {session.sessionEnded ? (
                <div role="alert" className="my-3 flex flex-wrap items-center gap-3 text-sm">
                    <p>
                        {session.sessionEnded === 'session'
                            ? m.composer_session_ended_notice()
                            : m.composer_account_changed_notice()}
                    </p>
                    <Button
                        variant="secondary"
                        onClick={() => {
                            if (session.sessionEnded === 'session')
                                void navigate({
                                    to: '/login',
                                    search: {
                                        continue: window.location.pathname + window.location.search,
                                    },
                                })
                            else window.location.reload()
                        }}>
                        {session.sessionEnded === 'session'
                            ? m.composer_session_ended_sign_in()
                            : m.composer_account_changed_reload()}
                    </Button>
                </div>
            ) : null}
            {session.conflictAt !== null && !session.sessionEnded ? (
                <div className="my-3 flex flex-wrap items-center gap-3 text-sm">
                    <p role="alert">
                        {m.editor_foreign_change({
                            time: formatProjectTime(session.conflictAt, project.timeZone, locale),
                        })}
                    </p>
                    <Button disabled={blocked} onClick={() => session.resolveConflict(true)}>
                        {m.editor_keep_changes()}
                    </Button>
                    <Button
                        variant="secondary"
                        disabled={blocked}
                        onClick={() => session.resolveConflict(false)}>
                        {m.editor_see_their_version()}
                    </Button>
                </div>
            ) : null}
            {saveStatusVisible ? (
                <p role="status" aria-label={draftStatus} className="text-xs text-muted-foreground">
                    {draftStatus}
                </p>
            ) : null}
            <PostComposer
                configuredEditor={configuredEditor}
                composition={surfaceComposition}
                signatures={signatures?.map(signature => signature.text)}
                defaultSignature={defaultSignature}
                headlineVisible={(activeEditor ? [activeEditor] : data.editors).some(editor =>
                    getTargetEditorFields(editor.profile.profile).some(
                        field => field.semantic === 'headline'
                    )
                )}
                preview={
                    previewEditor && previewContent ? (
                        <PostChannelPreview
                            editor={previewEditor}
                            content={previewContent}
                            locked={
                                composition.publicationTargets.find(
                                    target => target.id === previewEditor.publication.id
                                )?.locked === true
                            }
                        />
                    ) : null
                }
                assistRevisionKey={`${data.post.sourceRevision}:${data.editors
                    .map(
                        editor =>
                            `${editor.publication.id}.${editor.draft.revision}.${editor.selectedTarget?.sequence ?? 0}`
                    )
                    .join(',')}`}
                channelTitle={(target, headlineAssist) => {
                    if (!activeEditor || !previewContent) return null
                    const fields = getTargetEditorFields(activeEditor.profile.profile)
                    if (!fields.some(field => field.semantic === 'headline')) return null
                    return (
                        <div className="mb-4" data-channel-title>
                            <PublicationTargetEditor
                                profile={activeEditor.profile.profile}
                                target={previewContent}
                                validationIssues={activeEditor.draft.validationIssues}
                                omitPaths={fields
                                    .filter(field => field.semantic !== 'headline')
                                    .map(field => field.path)}
                                onTargetChange={changeTarget}
                                disabled={blocked || target.locked === true}
                                readOnly={blocked || target.locked === true}
                                compact
                                headlineAssist={headlineAssist}
                            />
                        </div>
                    )
                }}
                channelContinuation={target =>
                    activeEditor && previewContent ? (
                        <ChannelContinuation
                            key={`continuation:${target.id}`}
                            profile={activeEditor.profile.profile}
                            target={previewContent}
                            validationIssues={activeEditor.draft.validationIssues}
                            publicationId={activeEditor.publication.id}
                            context={{
                                projectId: project.id,
                                channelId: activeEditor.channel.id,
                            }}
                            quoteUnavailable={
                                activeEditor.quoteUnavailable
                                    ? providerRegistry
                                          .forExecution(activeEditor.profile.profile.execution)
                                          ?.quote?.unavailable?.(activeEditor.quoteUnavailable)
                                    : undefined
                            }
                            disabled={blocked || target.locked === true}
                            onTargetChange={changeTarget}
                            threadSplit={{
                                postId: data.post.id,
                                postText: postTextDetection
                                    ? {
                                          quotes: postTextDetection.quotes,
                                          keepsOthers: threadFollowers(target.id).length > 0,
                                          clean: () => cleanPostText(target.id),
                                      }
                                    : undefined,
                                openRequested: splitRequest === target.id,
                                onOpenRequestHandled: () => setSplitRequest(null),
                            }}
                        />
                    ) : null
                }
                sharedContinuation={
                    (postTextDetection || markedChannels.length > 0) &&
                    !blocked &&
                    !everyChannelLocked ? (
                        <SharedThreadHint
                            postTextMarked={postTextDetection !== null}
                            channels={markedChannels}
                            disabled={session.applying || cleaning}
                            onSplit={requestSplit}
                            onCleanPostText={() => void cleanPostTextFromShared()}
                        />
                    ) : null
                }
                postPanel={
                    <PostPendingQuotes
                        projectId={project.id}
                        postId={data.post.id}
                        links={publishedLinks}
                        readOnly={blocked}
                    />
                }
                channelTextMode={false}
                channelReadView={target =>
                    activeReading && activeEditor && previewContent ? (
                        <div className="min-w-0" data-channel-read-view>
                            <PostChannelPreview
                                editor={activeEditor}
                                content={previewContent}
                                locked={target.locked === true}
                            />
                        </div>
                    ) : null
                }
                channelStatus={target =>
                    activeEditor ? (
                        <PostChannelPanel
                            part="status"
                            key={`status:${target.id}`}
                            editor={activeEditor}
                            reading={activeReading}
                            onReadingChange={canSwitchReading ? changeReading : undefined}
                            content={previewContent!}
                            locked={target.locked === true}
                            blocked={blocked}
                            pendingChanges={
                                session.dirty || mediaPending || session.saving || session.applying
                            }
                            onContentChange={changeTarget}
                            onRefresh={() => session.reload()}
                            onAccessRefused={access.onAccessRefused}
                            getAccessEpoch={access.getAccessEpoch}
                            timeZone={project.timeZone}
                            clientReview={clientReviews.get(activeEditor.publication.id) ?? null}
                        />
                    ) : null
                }
                channelPanel={target =>
                    activeEditor ? (
                        <Suspense fallback={<p role="status">{m.common_loading()}</p>}>
                            {session.applyResults[target.id] &&
                            !(
                                target.locked &&
                                session.applyResults[target.id]!.state === 'applied'
                            ) ? (
                                <div
                                    data-channel-apply-result={
                                        session.applyResults[target.id]!.state
                                    }
                                    className="mt-4 flex flex-wrap items-center gap-3 text-sm"
                                    role="status">
                                    <p>
                                        {session.applyResults[target.id]!.message ??
                                            m.editor_saved()}
                                    </p>
                                    {session.applyResults[target.id]!.state !== 'applied' ? (
                                        <Button
                                            variant="secondary"
                                            size="sm"
                                            disabled={blocked || session.applying}
                                            onClick={() =>
                                                session.applyResults[target.id]!.state ===
                                                'unconfirmed'
                                                    ? void session.checkApplication(target.id)
                                                    : void session.save(target.id)
                                            }>
                                            {session.applyResults[target.id]!.state ===
                                            'unconfirmed'
                                                ? m.editor_check_server()
                                                : m.common_retry()}
                                        </Button>
                                    ) : null}
                                </div>
                            ) : null}
                            <PostChannelPanel
                                part="details"
                                key={target.id}
                                editor={activeEditor}
                                reading={activeReading}
                                content={previewContent!}
                                locked={target.locked === true}
                                blocked={blocked}
                                pendingChanges={
                                    session.dirty ||
                                    mediaPending ||
                                    session.saving ||
                                    session.applying
                                }
                                onContentChange={changeTarget}
                                onRefresh={() => session.reload()}
                                onAccessRefused={access.onAccessRefused}
                                getAccessEpoch={access.getAccessEpoch}
                                timeZone={project.timeZone}
                            />
                        </Suspense>
                    ) : null
                }
                project={project}
                activeChannels={channels}
                connections={connections}
                pending={session.applying}
                disabled={access.status !== 'confirmed' || session.sessionEnded !== null}
                readOnly={readOnly}
                sharedReadOnly={everyChannelLocked}
                mediaDisabled={blocked}
                mediaReadOnly={readOnly}
                onMediaPreparationChange={setMediaPending}
                onError={session.reportError}
                pickerTags={[]}
                tags={
                    <>
                        <ExistingPostTags
                            session={session}
                            blocked={blocked}
                            projectId={project.id}
                            getAccessEpoch={access.getAccessEpoch}
                        />
                        <ExistingPostMarketing
                            session={session}
                            blocked={blocked}
                            projectId={project.id}
                            postId={data.post.id}
                            getAccessEpoch={access.getAccessEpoch}
                        />
                    </>
                }
                settings={null}
                sharedPanel={
                    <>
                        {session.sourceRequired ? (
                            <p
                                role="alert"
                                data-post-source-required
                                className="mt-2 text-sm text-state-failed">
                                {m.publication_new_source_required()}
                            </p>
                        ) : null}
                        <Disclosure
                            className="mt-4 rounded-lg border border-border px-3"
                            summary={<>{m.editor_content_options()}</>}
                            summaryClassName="cursor-pointer py-3 text-sm font-medium">
                            <div className="grid gap-4 pb-4 page-sm:grid-cols-2">
                                <Field>
                                    <FieldLabel htmlFor="source-format">
                                        {m.editor_source_format()}
                                    </FieldLabel>
                                    <Select
                                        items={{
                                            plain_text: m.editor_plain_text(),
                                            markdown: m.editor_markdown(),
                                        }}
                                        value={composition.sourceFormat ?? 'plain_text'}
                                        onValueChange={value =>
                                            composition.restoreComposition({
                                                ...composition,
                                                sourceFormat: value as 'plain_text' | 'markdown',
                                            })
                                        }>
                                        <SelectTrigger
                                            id="source-format"
                                            disabled={blocked || everyChannelLocked}>
                                            <SelectValue />
                                        </SelectTrigger>
                                        <SelectContent>
                                            <SelectItem value="plain_text">
                                                {m.editor_plain_text()}
                                            </SelectItem>
                                            <SelectItem value="markdown">
                                                {m.editor_markdown()}
                                            </SelectItem>
                                        </SelectContent>
                                    </Select>
                                </Field>
                                <Field>
                                    <FieldLabel htmlFor="source-language">
                                        {m.editor_source_language()}
                                    </FieldLabel>
                                    <LanguageCombobox
                                        id="source-language"
                                        value={composition.sourceLanguage ?? ''}
                                        onValueChange={value =>
                                            composition.restoreComposition({
                                                ...composition,
                                                sourceLanguage: value,
                                            })
                                        }
                                        disabled={blocked || everyChannelLocked}
                                    />
                                </Field>
                            </div>
                        </Disclosure>
                    </>
                }

                channelNavigation={
                    <ExistingPostChannels
                        session={session}
                        blocked={blocked}
                        getAccessEpoch={access.getAccessEpoch}
                        onAccessRefused={access.onAccessRefused}
                        onSelect={select}
                    />
                }
            />
            {session.passive ? (
                <PublicationEditorStatus
                    message={session.message}
                    onDismiss={session.dismissMessage}
                    passive={session.passive}
                    saveState={session.saveState}
                />
            ) : null}
            {!activeEditor ? (
                <section className="mt-6 min-w-0" aria-label={m.post_destinations()}>
                    <h2 className="mb-3 text-sm font-medium">{m.post_destinations()}</h2>
                    {data.editors.map(editor => (
                        <div
                            key={editor.publication.id}
                            className="flex min-w-0 flex-wrap items-center gap-3 py-2">
                            <Link
                                className={buttonVariants({
                                    variant: 'ghost',
                                    className: 'min-w-0 max-w-full shrink',
                                })}
                                data-publication-edit-link="true"
                                to="/dashboard/projects/$projectId/publications/$publicationId"
                                params={{
                                    projectId: project.id,
                                    publicationId: editor.publication.id,
                                }}
                                search={
                                    backToCalendar
                                        ? { ...backToCalendar, from: 'calendar' as const }
                                        : undefined
                                }>
                                <ChannelAvatar channel={editor.channel} size="sm" />
                                <span className="truncate" dir="auto">
                                    {editor.channel.name}
                                </span>
                            </Link>
                            <PublicationStatus
                                due={isManualPublicationDue(editor.publication)}
                                late={isLatePost(editor.publication)}
                                state={editor.publication.state}
                            />
                            <span className="text-xs text-muted-foreground">
                                {formatSchedule(
                                    publicationMoment(editor.publication),
                                    project.timeZone,
                                    locale
                                )}
                            </span>
                            {editor.publication.importedAt == null ? null : (
                                <span className="text-xs text-muted-foreground">
                                    {m.past_posts_imported_label()}
                                </span>
                            )}
                            {editor.publication.state === 'draft' && !blocked ? (
                                <Button
                                    type="button"
                                    variant="ghost"
                                    size="sm"
                                    data-post-draft-schedule={editor.publication.id}
                                    onClick={() => select(editor.publication.id)}>
                                    <CalendarMinimalisticIcon aria-hidden="true" />
                                    {m.publication_new_schedule_settings()}
                                </Button>
                            ) : null}
                            {editor.publication.errorMessage ? (
                                <p data-publication-error className="text-sm text-state-failed">
                                    {publicationErrorText(editor.publication)}
                                </p>
                            ) : null}
                            {!readOnly && connectionNeedsRepair(editor.publication, connections) ? (
                                <ReconnectChannelLink publication={editor.publication} />
                            ) : null}
                            {editor.publication.externalUrl ? (
                                <a
                                    className="text-sm text-link"
                                    href={editor.publication.externalUrl}
                                    target="_blank"
                                    rel="noreferrer">
                                    {m.common_view()}
                                </a>
                            ) : null}
                        </div>
                    ))}
                </section>
            ) : null}
            {!activeEditor ? (
                // The history belongs to the post, so the shared scope shows it too: the page
                // keeps the same sections whichever tab it opens on (QA2A-2).
                <Disclosure
                    className="mt-6 rounded-lg border border-border bg-surface-raised px-3"
                    summary={<>{m.editor_activity_details()}</>}
                    summaryClassName="cursor-pointer py-3 text-sm font-medium">
                    <PublicationActivityTimeline
                        projectId={project.id}
                        postId={data.post.id}
                        publicationIds={data.editors.map(editor => editor.publication.id)}
                        publicationChannels={
                            new Map(
                                data.editors.map(editor => [
                                    editor.publication.id,
                                    editor.channel.name,
                                ])
                            )
                        }
                        refreshKey={Math.max(
                            0,
                            ...data.editors.map(editor => editor.publication.updatedAt)
                        )}
                        timeZone={project.timeZone}
                    />
                </Disclosure>
            ) : null}
            <PostAssigneePicker
                projectId={project.id}
                postId={data.post.id}
                assigneeUserId={data.post.assigneeUserId ?? null}
                readOnly={readOnly}
            />
            <PostCommentThread
                projectId={project.id}
                postId={data.post.id}
                versions={data.editors.map(editor => ({
                    id: editor.publication.id,
                    label: editor.channel.name,
                }))}
                activeVersionId={activeEditor?.publication.id ?? null}
                timeZone={project.timeZone}
            />
            {pendingCount > 0 && !readOnly ? (
                <UnsavedChangesBar
                    message={
                        session.sourceRequired
                            ? m.publication_new_source_required()
                            : m.editor_pending_channels({
                                  count: pendingCount,
                              })
                    }>
                    <Button
                        variant="ghost"
                        data-publication-discard-action
                        disabled={
                            blocked ||
                            session.saving ||
                            session.applying ||
                            session.saveState === 'conflict'
                        }
                        onClick={() => void session.discard()}>
                        {m.editor_discard_changes()}
                    </Button>
                    <Button
                        data-post-save
                        data-publication-promotion-action
                        disabled={
                            blocked ||
                            mediaPending ||
                            session.applying ||
                            session.changingSettings ||
                            session.saveState === 'conflict' ||
                            Object.values(session.applyResults).some(
                                result => result?.state === 'unconfirmed'
                            )
                        }
                        aria-busy={session.applying}
                        onClick={() => void session.save()}>
                        {session.applying ? m.editor_saving() : m.editor_apply_draft()}
                    </Button>
                </UnsavedChangesBar>
            ) : null}
        </PageFrame>
    )
}
