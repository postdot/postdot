import type { PublicationEditorState } from '@postdot/client'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import {
    AccessibilityInfo,
    ActivityIndicator,
    Linking,
    Pressable,
    ScrollView,
    Text,
    View,
} from 'react-native'

import { showcaseMediaSource } from '../components/brand/showcase-media'
import { ChannelTabs } from '../components/ChannelTabs'
import { FirstCommentPanel } from '../components/first-comment-panel'
import { SolarIcon } from '../components/Icon'
import { PostAssignee } from '../components/post-assignee'
import { PostComments } from '../components/post-comments'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { TextField } from '../components/primitives/TextField'
import { RecurrencePanel } from '../components/recurrence-panel'
import { showToast } from '../components/Toast'
import {
    CadenceConfirm,
    ConfirmSubject,
    DateTimePickerFields,
    ErrorBanner,
    IconButton,
    LoadingRow,
} from '../components/ui'
import {
    cancelPublication,
    confirmPlannedPublication,
    getPublicationEditor,
    isAuthenticationError,
    isCadenceConflict,
    isTimeoutError,
    lifecycleErrorKind,
    listProjectTags,
    listPublicationsPage,
    mediaThumbnailSource,
    publishedUrlDecision,
    publishManualPublication,
    reschedulePublication,
    retryPublication,
    undoManualPublication,
    type CadenceConflictError,
    type MobileCredentials,
} from '../lib/api'
import {
    clientReviewCommentIsTruncated,
    clientReviewCommentPreview,
    fillClientReviewTemplate,
} from '../lib/client-review'
import { hasDiscardableInput } from '../lib/compose-draft'
import { getZonedDateTimeParts } from '../lib/date-time'
import {
    formatScheduledDateTime,
    scheduleErrorKey,
    timestampFromCivil,
    type CivilDateTime,
} from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import {
    channelMediaAssetIds,
    channelTextBlocks,
    channelVersionText,
    editorDraftRevision,
    publicationActionFlags,
    type ChannelTextBlock,
} from '../lib/publication-detail'
import { localizedPublicationFailure } from '../lib/publication-failure'
import { invalidateProjectQueries, isQueryCanceled, queryKeys } from '../lib/query-cache'
import { deliveredAt, needsAttention, type QueuePublication } from '../lib/queue'
import { canShareOut, shareOut } from '../lib/share'
import { SHOWCASE_ENABLED } from '../lib/showcase'
import { useApp } from '../lib/state'
import { tagNamesFor } from '../lib/tags'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const stateKeys: Record<string, MessageKey> = {
    draft: 'state_draft',
    planned: 'state_planned',
    scheduled: 'state_scheduled',
    ready: 'state_ready',
    publishing: 'state_publishing',
    published: 'state_published',
    failed: 'state_failed',
    ambiguous: 'state_ambiguous',
    cancelled: 'state_cancelled',
}

type ActionKind = 'publish' | 'undo' | 'retry' | 'reschedule' | 'cancel' | 'confirm'

type CivilParts = CivilDateTime

/** One success haptic at the commit moment of a sheet action. */
function notifySuccess(): void {
    if (process.env.EXPO_OS === 'web') return
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined)
}

function initialCivil(timestamp: number | null, timeZone: string): CivilParts {
    const parts = getZonedDateTimeParts(timestamp ?? Date.now() + 24 * 3_600_000, timeZone)
    return {
        year: parts.year,
        month: parts.month,
        day: parts.day,
        hour: parts.hour,
        minute: parts.minute,
    }
}

interface SheetGuard {
    readonly canDismiss: () => boolean
    readonly onCloseRequest: () => boolean
}

/**
 * One post, channel by channel. The sheet stays while the channel changes;
 * what it shows starts clean for each one.
 */
export function PublicationSheet({
    item,
    onClose,
    onChanged,
    originY,
}: {
    readonly item: QueuePublication
    readonly onClose: () => void
    readonly onChanged: () => Promise<boolean>
    /** Window Y of the row that was touched, so the sheet opens from it. */
    readonly originY?: number | null
}) {
    const [shownId, setShownId] = useState(item.id)
    const [asking, setAsking] = useState(false)
    const guard = useRef<SheetGuard | null>(null)
    const { client, projectId } = useApp()
    // A list shows the channels that belong in it; the sheet has them all.
    const loadChannels = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            const page = await listPublicationsPage(client, projectId, {
                signal,
                includeSummary: false,
                limit: 100,
                postId: item.postId,
            })
            return page.publications
        },
        [client, projectId, item.postId]
    )
    const post = useCachedQuery(
        projectId === null ? null : queryKeys.postPublications(projectId, item.postId),
        loadChannels
    )
    // The channel opened stays first, so nothing moves when the others arrive.
    const siblings = useMemo(() => {
        const loaded: readonly QueuePublication[] = post.data ?? []
        return [
            loaded.find(({ id }) => id === item.id) ?? item,
            ...loaded.filter(({ id, state }) => id !== item.id && state !== 'cancelled'),
        ]
    }, [post.data, item])
    const shown = siblings.find(({ id }) => id === shownId) ?? item
    return (
        <BottomSheet
            visible
            onClose={onClose}
            originY={originY}
            canDismiss={() => guard.current?.canDismiss() ?? true}
            onCloseRequest={() => guard.current?.onCloseRequest() ?? false}
            scrollToEndOnOpen={asking}>
            <PublicationDetail
                key={shown.id}
                item={shown}
                siblings={siblings}
                onShow={setShownId}
                onClose={onClose}
                onChanged={onChanged}
                onAsking={setAsking}
                guard={guard}
            />
        </BottomSheet>
    )
}

/**
 * One channel of a post: the full text to copy by hand, its media, and the
 * actions its state allows.
 */
function PublicationDetail({
    item,
    siblings,
    onShow,
    onClose,
    onChanged,
    onAsking,
    guard,
}: {
    readonly item: QueuePublication
    readonly siblings: readonly QueuePublication[]
    readonly onShow: (publicationId: string) => void
    /** A question opened below the content, which has to come into view. */
    readonly onAsking: (asking: boolean) => void
    readonly guard: RefObject<SheetGuard | null>
    readonly onClose: () => void
    readonly onChanged: () => Promise<boolean>
}) {
    const {
        say,
        t,
        theme,
        client,
        projectId,
        connection,
        locale,
        rtl,
        projectTimeZone,
        expireSession,
    } = useApp()
    const [editor, setEditor] = useState<PublicationEditorState | null>(null)
    const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed' | 'timeout'>(
        'loading'
    )
    const [busy, setBusy] = useState<ActionKind | null>(null)
    const busyRef = useRef(false)
    const [listRefreshFailed, setListRefreshFailed] = useState(false)
    const [actionError, setActionError] = useState<MessageKey | null>(null)
    const [notice, setNotice] = useState<MessageKey | null>(null)
    const [copied, setCopied] = useState<'headline' | 'body' | null>(null)
    const [publishedNow, setPublishedNow] = useState(false)
    const [publishedUrl, setPublishedUrl] = useState('')
    const [urlInvalid, setUrlInvalid] = useState(false)
    const [urlDiscardOpen, setUrlDiscardOpen] = useState(false)
    /** The post was handed to another app: what is left to say is whether it went out. */
    const [handedOver, setHandedOver] = useState(false)
    const [handing, setHanding] = useState(false)
    const [unsavedComment, setUnsavedComment] = useState(false)
    const unsaved = unsavedComment || hasDiscardableInput(publishedUrl)
    const [publishConfirmOpen, setPublishConfirmOpen] = useState(false)
    const [cancelConfirmOpen, setCancelConfirmOpen] = useState(false)
    const [rescheduleOpen, setRescheduleOpen] = useState(false)
    const [overflowOpen, setOverflowOpen] = useState(false)
    const [reviewExpanded, setReviewExpanded] = useState(false)
    const loadTags = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listProjectTags(client, projectId, signal)
        },
        [client, projectId]
    )
    const tagCatalog = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.projectTags(projectId),
        loadTags
    )
    const [cadence, setCadence] = useState<{
        readonly kind: 'retry' | 'reschedule' | 'confirm'
        readonly conflict: CadenceConflictError
    } | null>(null)
    const [civil, setCivil] = useState<CivilParts>(() =>
        initialCivil(item.scheduledAt, projectTimeZone)
    )
    const [scheduleError, setScheduleError] = useState<MessageKey | null>(null)

    // One read at a time: closing the sheet, opening another publication or a
    // reload after an action cancels the previous request instead of leaving
    // it to land on a sheet that moved on.
    const editorRequest = useRef<AbortController | null>(null)
    const loadEditor = useCallback(
        async (showLoading = true) => {
            if (client === null || projectId === null) return
            editorRequest.current?.abort()
            const controller = new AbortController()
            editorRequest.current = controller
            if (showLoading) setLoadState('loading')
            try {
                const loaded = await getPublicationEditor(
                    client,
                    projectId,
                    item.id,
                    controller.signal
                )
                if (controller.signal.aborted) return
                setEditor(loaded)
                setCopied(null)
                setOverflowOpen(false)
                setLoadState('ready')
            } catch (caught) {
                if (controller.signal.aborted || isQueryCanceled(caught)) return
                if (isAuthenticationError(caught)) {
                    void expireSession()
                    return
                }
                setLoadState(isTimeoutError(caught) ? 'timeout' : 'failed')
            }
        },
        [client, projectId, item.id, expireSession]
    )

    useEffect(() => {
        void loadEditor()
        return () => {
            editorRequest.current?.abort()
        }
    }, [loadEditor])

    const announce = useCallback(
        (key: MessageKey) => {
            AccessibilityInfo.announceForAccessibility(t(key))
        },
        [t]
    )

    /**
     * After a successful action the sheet snapshot is stale, so reload it,
     * then refresh the list behind it. A list refresh that fails is named
     * inside the sheet, where the person can see it past the modal.
     */
    const refreshAfterAction = useCallback(
        async (reloadEditor = true): Promise<void> => {
            // This action changed the project's publications, so every cached list
            // that reads them is stale: the queue, the calendar and the badge.
            if (projectId !== null) invalidateProjectQueries(projectId)
            if (reloadEditor) await loadEditor(false)
            let refreshed = false
            try {
                refreshed = await onChanged()
            } catch {
                refreshed = false
            }
            setListRefreshFailed(!refreshed)
            if (!refreshed) announce('pub_list_refresh_failed')
        },
        [loadEditor, onChanged, announce, projectId]
    )

    const text = useMemo(() => (editor === null ? null : channelVersionText(editor)), [editor])
    const textBlocks = useMemo(() => (text === null ? [] : channelTextBlocks(text)), [text])
    const headlineBlock = textBlocks.find(block => block.kind === 'headline') ?? null
    const bodyBlock = textBlocks.find(block => block.kind === 'body') ?? null
    const mediaIds = useMemo(() => (editor === null ? [] : channelMediaAssetIds(editor)), [editor])
    const flags = publicationActionFlags(item, textBlocks.length > 0)
    const router = useRouter()
    // Drafts, scheduled and planned posts open in the composer for editing;
    // published and terminal posts stay read-only here.
    const canEdit = item.state === 'draft' || item.state === 'scheduled' || item.state === 'planned'

    const failWith = useCallback(
        (caught: unknown): boolean => {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return true
            }
            const kind = lifecycleErrorKind(caught)
            const key: MessageKey =
                kind === 'forbidden'
                    ? 'pub_no_permission'
                    : kind === 'changed'
                      ? 'pub_changed'
                      : kind === 'invalidUrl'
                        ? 'pub_url_invalid'
                        : kind === 'timeout'
                          ? 'request_timeout'
                          : 'pub_action_failed'
            setActionError(key)
            announce(key)
            // The publication moved underneath this sheet: reload it and the list.
            if (kind === 'changed') void refreshAfterAction()
            return false
        },
        [expireSession, announce, refreshAfterAction]
    )

    function beginAction(kind: ActionKind): boolean {
        if (client === null || projectId === null || busyRef.current) return false
        busyRef.current = true
        setBusy(kind)
        setActionError(null)
        setNotice(null)
        setCopied(null)
        setListRefreshFailed(false)
        return true
    }

    function endAction(): void {
        busyRef.current = false
        setBusy(null)
    }

    function handleClose(): void {
        if (busyRef.current) return
        // A typed published link is worth asking about before it is lost:
        // the close button cancels an open question first, then asks.
        if (urlDiscardOpen) {
            setUrlDiscardOpen(false)
            return
        }
        if (unsaved) {
            setUrlDiscardOpen(true)
            return
        }
        onClose()
    }

    function discardUrlAndClose(): void {
        setUrlDiscardOpen(false)
        setPublishedUrl('')
        onClose()
    }

    async function runAction(
        kind: ActionKind,
        action: () => Promise<unknown>,
        successKey: MessageKey,
        options: {
            readonly afterSuccess?: () => Promise<void> | void
            /**
             * A cancel closes the sheet, so reloading the editor snapshot it is
             * about to unmount throws the read away. False keeps the cache
             * invalidation and the list refresh without that wasted round trip.
             */
            readonly reloadEditor?: boolean
        } = {}
    ): Promise<boolean> {
        if (!beginAction(kind)) return false
        try {
            await action()
            notifySuccess()
            setNotice(successKey)
            announce(successKey)
            await refreshAfterAction(options.reloadEditor ?? true)
            await options.afterSuccess?.()
            return true
        } catch (caught) {
            failWith(caught)
            return false
        } finally {
            endAction()
        }
    }

    /**
     * One text block at a time, as Studio copies a hand-published channel:
     * the clipboard never carries a headline inside the body.
     */
    async function copyBlock(block: ChannelTextBlock) {
        if (busyRef.current) return
        setNotice(null)
        setActionError(null)
        try {
            if (!(await Clipboard.setStringAsync(block.text))) throw new Error('clipboard')
            notifySuccess()
            setCopied(block.kind)
            announce('pub_copied')
        } catch {
            setActionError('pub_copy_failed')
            announce('pub_copy_failed')
        }
    }

    /**
     * Publishing by hand in two gestures: the text and the media leave together
     * for the app chosen, and coming back asks whether the post is out. Some apps
     * drop the text that comes with a picture, so it is copied as well.
     */
    async function handOver() {
        if (client === null || connection === null || projectId === null || text === null) return
        if (busyRef.current || handing) return
        setHanding(true)
        setActionError(null)
        const words = [text.headline, text.body, ...text.thread]
            .map(part => part.trim())
            .filter(part => part !== '')
            .join('\n\n')
        try {
            if (words !== '') {
                await Clipboard.setStringAsync(words)
                showToast(t('share_text_copied'))
            }
            await shareOut({
                client,
                serverUrl: connection.serverUrl,
                credentials: connection.credentials,
                projectId,
                text: words,
                assetIds: mediaIds,
            })
            setHandedOver(true)
        } catch (caught) {
            failWith(caught)
        } finally {
            setHanding(false)
        }
    }

    /**
     * The shared published-link rule, applied to the typed value as it
     * stands. A refusal marks the field itself and stops before any
     * confirm step or request, so the person fixes the address they typed.
     */
    function publishedUrlRefused(): boolean {
        if (publishedUrlDecision(publishedUrl).kind !== 'refuse') return false
        setUrlInvalid(true)
        announce('pub_url_invalid')
        return true
    }

    async function doPublish() {
        if (publishedUrlRefused()) return
        const ok = await runAction(
            'publish',
            () => publishManualPublication(client!, projectId!, item.id, publishedUrl),
            'pub_marked_published'
        )
        if (ok) {
            setPublishedUrl('')
            setUrlInvalid(false)
            setPublishConfirmOpen(false)
            setPublishedNow(true)
        }
    }

    async function doUndo() {
        const undone = await runAction(
            'undo',
            () => undoManualPublication(client!, projectId!, item.id),
            'pub_publish_undone'
        )
        if (undone) setPublishedNow(false)
    }

    async function doRetry(cadenceConfirmation?: string) {
        if (!beginAction('retry')) return
        try {
            await retryPublication(client!, projectId!, item.id, cadenceConfirmation)
            notifySuccess()
            setCadence(null)
            setNotice('pub_retry_done')
            announce('pub_retry_done')
            await refreshAfterAction()
        } catch (caught) {
            if (isCadenceConflict(caught)) {
                setCadence({ kind: 'retry', conflict: caught })
            } else {
                failWith(caught)
            }
        } finally {
            endAction()
        }
    }

    function openReschedule() {
        setCivil(initialCivil(item.scheduledAt, projectTimeZone))
        setScheduleError(null)
        setNotice(null)
        setCopied(null)
        setListRefreshFailed(false)
        setRescheduleOpen(true)
    }

    async function doReschedule(cadenceConfirmation?: string) {
        if (client === null || projectId === null || busyRef.current) return
        if (cadenceConfirmation === undefined) {
            const parsed = timestampFromCivil(civil, projectTimeZone)
            if (typeof parsed !== 'number') {
                setScheduleError(scheduleErrorKey(parsed))
                return
            }
            if (parsed <= Date.now()) {
                setScheduleError('schedule_error_past')
                return
            }
            await rescheduleAt(parsed)
            return
        }
        await rescheduleAt(undefined, cadenceConfirmation)
    }

    async function rescheduleAt(scheduledAt?: number, cadenceConfirmation?: string) {
        const parsed = timestampFromCivil(civil, projectTimeZone)
        const target = scheduledAt ?? (typeof parsed === 'number' ? parsed : null)
        if (target === null) {
            setScheduleError('schedule_error_invalid')
            return
        }
        if (!beginAction('reschedule')) return
        setScheduleError(null)
        try {
            await reschedulePublication(client!, projectId!, item.id, target, cadenceConfirmation)
            notifySuccess()
            setCadence(null)
            setNotice('pub_rescheduled')
            announce('pub_rescheduled')
            setRescheduleOpen(false)
            await refreshAfterAction()
        } catch (caught) {
            if (isCadenceConflict(caught)) {
                setCadence({ kind: 'reschedule', conflict: caught })
            } else {
                failWith(caught)
            }
        } finally {
            endAction()
        }
    }

    async function doConfirmPlanned(cadenceConfirmation?: string) {
        if (!beginAction('confirm')) return
        try {
            await confirmPlannedPublication(
                client!,
                projectId!,
                item.id,
                editorDraftRevision(editor) ?? item.draftRevision ?? 1,
                cadenceConfirmation
            )
            notifySuccess()
            setCadence(null)
            setNotice('pub_planned_confirmed')
            announce('pub_planned_confirmed')
            await refreshAfterAction()
        } catch (caught) {
            if (isCadenceConflict(caught)) {
                setCadence({ kind: 'confirm', conflict: caught })
            } else {
                failWith(caught)
            }
        } finally {
            endAction()
        }
    }

    async function doCancel() {
        await runAction(
            'cancel',
            () => cancelPublication(client!, projectId!, item.id),
            'pub_cancelled',
            { afterSuccess: onClose, reloadEditor: false }
        )
    }

    const stateKey = stateKeys[item.state] ?? 'state_draft'
    const channelName = editor?.channel.name ?? item.channelName
    const postTitle = item.postTitle || item.sourceExcerpt || t('search_untitled_post')
    const shownAt = deliveredAt(item)
    const storedLink =
        item.externalUrl !== null && item.externalUrl.length > 0
            ? publishedUrlDecision(item.externalUrl)
            : null
    const externalUrl =
        storedLink !== null && storedLink.kind === 'record'
            ? (storedLink.externalUrl ?? null)
            : null

    async function openExternalUrl(url: string): Promise<void> {
        setActionError(null)
        setNotice(null)
        try {
            await Linking.openURL(url)
        } catch {
            setActionError('pub_link_open_failed')
            announce('pub_link_open_failed')
        }
    }

    const needsReviewRow =
        flags.needsReview && item.state !== 'published' && item.state !== 'cancelled'
    const failedReason =
        item.state === 'failed' || item.state === 'ambiguous'
            ? (localizedPublicationFailure(locale, item.errorMessage) ?? t(stateKey))
            : null
    const clientReview = item.clientReview
    const clientReviewLine =
        clientReview === null
            ? null
            : clientReview.decision === 'approved'
              ? fillClientReviewTemplate(t('review_decision_approved_note'), {
                    name: clientReview.reviewerName,
                    date: formatScheduledDateTime(locale, clientReview.decidedAt, projectTimeZone),
                })
              : fillClientReviewTemplate(t('review_decision_changes_note'), {
                    name: clientReview.reviewerName,
                    comment: clientReviewCommentPreview(clientReview.comment ?? ''),
                })
    const clientReviewFullComment = (clientReview?.comment ?? '').trim()
    const tagNames = tagNamesFor(item.tagIds, tagCatalog.data ?? [])
    const stateLineText =
        item.state === 'published' && shownAt !== null
            ? `${t('pub_published_on')} ${formatScheduledDateTime(locale, shownAt, projectTimeZone)}`
            : item.state === 'scheduled' && shownAt !== null
              ? `${t('pub_scheduled_for')} ${formatScheduledDateTime(locale, shownAt, projectTimeZone)}`
              : item.state === 'planned' && shownAt !== null
                ? `${t('state_planned')}, ${formatScheduledDateTime(locale, shownAt, projectTimeZone)}`
                : t(stateKey)
    // Undo sits with the outcome it reverses: marking published is one tap, so
    // taking it back is one tap too, even before the list behind the sheet
    // has caught up (a failed list refresh must not strand the change).
    const undoOffered = notice === 'pub_marked_published' && (publishedNow || flags.canUndoPublish)

    const asking =
        publishConfirmOpen ||
        cancelConfirmOpen ||
        cadence !== null ||
        rescheduleOpen ||
        urlDiscardOpen
    useEffect(() => onAsking(asking), [asking, onAsking])
    useEffect(() => {
        guard.current = {
            canDismiss: () => {
                // Drag and backdrop dismissals pass here before animating
                // away: a typed link holds the sheet back and asks instead.
                if (busyRef.current) return false
                if (urlDiscardOpen) return false
                if (unsaved) {
                    setUrlDiscardOpen(true)
                    return false
                }
                return true
            },
            onCloseRequest: () => {
                // Hardware back steps out of the confirm that is open
                // first; only a back with nothing open closes the sheet.
                if (cadence !== null) {
                    setCadence(null)
                    return true
                }
                if (publishConfirmOpen) {
                    setPublishConfirmOpen(false)
                    return true
                }
                if (cancelConfirmOpen) {
                    setCancelConfirmOpen(false)
                    return true
                }
                if (rescheduleOpen) {
                    setRescheduleOpen(false)
                    return true
                }
                if (overflowOpen) {
                    setOverflowOpen(false)
                    return true
                }
                if (urlDiscardOpen) {
                    setUrlDiscardOpen(false)
                    return true
                }
                if (unsaved) {
                    setUrlDiscardOpen(true)
                    return true
                }
                return false
            },
        }
    })

    return (
        <>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
                <View style={{ flex: 1, minWidth: 0, alignItems: 'flex-start' }}>
                    <Text
                        accessibilityRole="header"
                        numberOfLines={2}
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 18,
                            lineHeight: 24,
                            ...contentTextStyle(postTitle),
                        }}>
                        {postTitle}
                    </Text>
                </View>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    accessibilityState={{ disabled: busy !== null }}
                    disabled={busy !== null}
                    onPress={handleClose}
                    hitSlop={4}
                    style={{
                        minWidth: 48,
                        minHeight: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}>
                    <SolarIcon name="close" color={theme.ink} size={22} />
                </Pressable>
            </View>

            <ChannelTabs
                tabs={siblings.map(
                    ({ id, channelName: label, channelProfileId, state }, index) => ({
                        id,
                        label,
                        profileId: channelProfileId,
                        ...(needsAttention(siblings[index]!, Date.now())
                            ? {
                                  note: t('queue_attention'),
                                  tone:
                                      state === 'failed'
                                          ? ('danger' as const)
                                          : ('attention' as const),
                              }
                            : {}),
                    })
                )}
                selected={item.id}
                disabled={busy !== null}
                onSelect={id => {
                    if (unsaved) setUrlDiscardOpen(true)
                    else onShow(id)
                }}
            />

            <View style={{ gap: 2 }}>
                {failedReason !== null ? (
                    <Text
                        style={{
                            color: theme.danger,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                        }}>
                        {failedReason}
                    </Text>
                ) : (
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 14,
                        }}>
                        {stateLineText}
                        {needsReviewRow ? (
                            <Text style={{ color: theme.attention }}>
                                {` ${t('review_required')}`}
                            </Text>
                        ) : null}
                    </Text>
                )}
                {item.deliveryMode === 'manual' && failedReason === null ? (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                        }}>
                        {t('pub_delivery_manual')}
                    </Text>
                ) : null}
            </View>

            {clientReview !== null && clientReviewLine !== null ? (
                <View style={{ gap: 4 }}>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 18,
                        }}>
                        {clientReviewLine}
                    </Text>
                    {clientReviewCommentIsTruncated(clientReview) && !reviewExpanded ? (
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('review_decision_comment_label')}
                            onPress={() => setReviewExpanded(true)}
                            style={{ minHeight: 44, justifyContent: 'center' }}>
                            <Text
                                style={{
                                    color: theme.accent,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                }}>
                                {t('review_decision_comment_label')}
                            </Text>
                        </Pressable>
                    ) : null}
                    {reviewExpanded && clientReviewFullComment.length > 0 ? (
                        <Text
                            selectable
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                lineHeight: 18,
                                ...contentTextStyle(clientReviewFullComment),
                            }}>
                            {clientReviewFullComment}
                        </Text>
                    ) : null}
                </View>
            ) : null}

            {tagNames.length > 0 ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 18,
                    }}>
                    {tagNames.join(', ')}
                </Text>
            ) : null}

            {externalUrl !== null ? (
                <Pressable
                    accessibilityRole="link"
                    accessibilityLabel={externalUrl}
                    onPress={() => void openExternalUrl(externalUrl)}
                    style={{ minHeight: 44, justifyContent: 'center' }}>
                    <Text
                        numberOfLines={2}
                        style={{
                            color: theme.accent,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            ...contentTextStyle(item.externalUrl),
                        }}>
                        {item.externalUrl}
                    </Text>
                </Pressable>
            ) : item.externalUrl !== null && item.externalUrl.length > 0 ? (
                <Text
                    numberOfLines={2}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        ...contentTextStyle(item.externalUrl),
                    }}>
                    {item.externalUrl}
                </Text>
            ) : null}

            {editor !== null && text !== null ? (
                <>
                    {text.body.length > 0 || text.headline.length > 0 ? (
                        <View style={{ gap: 8 }}>
                            {text.headline.length > 0 ? (
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 15,
                                        ...contentTextStyle(text.headline),
                                    }}>
                                    {text.headline}
                                </Text>
                            ) : null}
                            {text.body.length > 0 ? (
                                <Text
                                    selectable
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 15,
                                        lineHeight: 21,
                                        ...contentTextStyle(text.body),
                                    }}>
                                    {text.body}
                                </Text>
                            ) : null}
                            {text.thread.map((message, index) => (
                                <Text
                                    key={index}
                                    selectable
                                    style={{
                                        paddingTop: 12,
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 15,
                                        lineHeight: 21,
                                        ...contentTextStyle(message),
                                    }}>
                                    {message}
                                </Text>
                            ))}
                        </View>
                    ) : null}

                    {mediaIds.length > 0 && connection !== null && projectId !== null ? (
                        <View style={{ gap: 8 }}>
                            <ScrollView
                                horizontal
                                showsHorizontalScrollIndicator={false}
                                contentContainerStyle={{ gap: 8, paddingEnd: 4 }}>
                                {mediaIds.map((assetId, index) => (
                                    <MediaThumbnail
                                        key={assetId}
                                        assetId={assetId}
                                        index={index}
                                        serverUrl={connection.serverUrl}
                                        credentials={connection.credentials}
                                        projectId={projectId}
                                    />
                                ))}
                            </ScrollView>
                        </View>
                    ) : null}
                </>
            ) : null}

            {actionError !== null ? <ErrorBanner message={t(actionError)} /> : null}
            {listRefreshFailed ? <ErrorBanner message={t('pub_list_refresh_failed')} /> : null}
            {notice !== null ? (
                <View style={{ gap: 8 }}>
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            color: theme.published,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                        }}>
                        {t(notice)}
                    </Text>
                    {undoOffered ? (
                        <ActionButton
                            label={t('common_undo')}
                            variant="secondary"
                            loading={busy === 'undo'}
                            disabled={busy !== null}
                            onPress={() => void doUndo()}
                        />
                    ) : null}
                </View>
            ) : null}

            {loadState === 'loading' ? <LoadingRow label={t('common_loading')} /> : null}
            {loadState === 'failed' || loadState === 'timeout' ? (
                <ErrorBanner
                    message={
                        loadState === 'timeout' ? t('request_timeout') : t('pub_detail_load_failed')
                    }
                    onRetry={() => void loadEditor()}
                />
            ) : null}

            {handedOver && flags.canMarkPublished ? (
                <Text
                    accessibilityRole="header"
                    accessibilityLiveRegion="polite"
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 17,
                    }}>
                    {t('share_is_published')}
                </Text>
            ) : null}
            {flags.canMarkPublished && (handedOver || !canShareOut()) ? (
                <TextField
                    label={t('pub_published_url_label')}
                    value={publishedUrl}
                    onChangeText={value => {
                        setPublishedUrl(value)
                        setUrlInvalid(false)
                        if (actionError === 'pub_url_invalid') {
                            setActionError(null)
                        }
                    }}
                    error={urlInvalid ? t('pub_url_invalid') : undefined}
                    editable={busy === null}
                    keyboardType="url"
                    placeholder="https://…"
                    autoCapitalize="none"
                    ltr
                />
            ) : null}

            {urlDiscardOpen ? (
                <View style={{ gap: 8 }}>
                    <ConfirmSubject
                        title={
                            unsavedComment ? say('first_comment_title') : t('pub_discard_url_title')
                        }
                        detail={
                            unsavedComment
                                ? say('common_unsaved_changes')
                                : t('pub_discard_url_detail')
                        }
                    />
                    <View style={{ gap: 10 }}>
                        <ActionButton
                            label={t('common_keep_editing')}
                            variant="secondary"
                            onPress={() => setUrlDiscardOpen(false)}
                        />
                        <ActionButton
                            label={t('common_discard')}
                            variant="destructive"
                            onPress={discardUrlAndClose}
                        />
                    </View>
                </View>
            ) : null}

            {publishConfirmOpen && flags.needsMarkConfirm ? (
                <View style={{ gap: 8 }}>
                    <ConfirmSubject
                        title={channelName}
                        detail={
                            item.scheduledAt !== null
                                ? `${t('pub_scheduled_for')} ${formatScheduledDateTime(locale, item.scheduledAt, projectTimeZone)}`
                                : undefined
                        }
                    />
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                        }}>
                        {t('pub_future_consequence')}
                    </Text>
                </View>
            ) : null}

            {!flags.canMarkPublished &&
            flags.needsReview &&
            item.deliveryMode === 'manual' &&
            item.state === 'scheduled' ? (
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                    }}>
                    {t('pub_review_required_note')}
                </Text>
            ) : null}

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                {/* A draft has nothing else to do here: editing takes the main place. */}
                {canEdit && item.state === 'draft' ? (
                    <ActionButton
                        label={t('compose_edit')}
                        icon="pen"
                        style={{ flex: 1, minHeight: 44 }}
                        disabled={busy !== null}
                        onPress={() => {
                            onClose()
                            router.push(`/compose?postId=${encodeURIComponent(item.postId)}`)
                        }}
                    />
                ) : null}
                {flags.canRetry ? (
                    <ActionButton
                        label={t('pub_retry_delivery')}
                        icon="restart"
                        loading={busy === 'retry'}
                        disabled={busy !== null}
                        onPress={() => void doRetry()}
                        style={{ flex: 1, minHeight: 44 }}
                    />
                ) : flags.canMarkPublished ? (
                    publishConfirmOpen && flags.needsMarkConfirm ? (
                        <>
                            <ActionButton
                                label={t('pub_mark_published')}
                                icon="check"
                                loading={busy === 'publish'}
                                disabled={busy !== null}
                                onPress={() => void doPublish()}
                                style={{ flex: 1, minHeight: 44 }}
                            />
                            <ActionButton
                                label={t('common_cancel')}
                                variant="ghost"
                                disabled={busy !== null}
                                onPress={() => setPublishConfirmOpen(false)}
                                style={{ minHeight: 44 }}
                            />
                        </>
                    ) : canShareOut() && !handedOver ? (
                        <ActionButton
                            label={say('manual_kit_share')}
                            icon="share"
                            loading={handing}
                            disabled={busy !== null || handing || text === null}
                            onPress={() => void handOver()}
                            style={{ flex: 1, minHeight: 44 }}
                        />
                    ) : (
                        <ActionButton
                            label={t('pub_mark_published')}
                            icon="check"
                            loading={busy === 'publish'}
                            disabled={busy !== null}
                            onPress={() => {
                                if (flags.needsMarkConfirm) {
                                    if (!publishedUrlRefused()) setPublishConfirmOpen(true)
                                } else {
                                    void doPublish()
                                }
                            }}
                            style={{ flex: 1, minHeight: 44 }}
                        />
                    )
                ) : flags.canConfirmPlanned ? (
                    <ActionButton
                        label={t('pub_confirm_schedule')}
                        icon="check"
                        loading={busy === 'confirm'}
                        disabled={busy !== null}
                        onPress={() => void doConfirmPlanned()}
                        style={{ flex: 1, minHeight: 44 }}
                    />
                ) : flags.canReschedule ? (
                    <ActionButton
                        label={t('pub_reschedule')}
                        icon="calendar"
                        disabled={busy !== null}
                        onPress={() => {
                            if (rescheduleOpen) {
                                setRescheduleOpen(false)
                            } else {
                                openReschedule()
                            }
                        }}
                        style={{ flex: 1, minHeight: 44 }}
                    />
                ) : flags.canUndoPublish && !undoOffered ? (
                    <ActionButton
                        label={t('pub_undo_publish')}
                        variant="secondary"
                        icon="undoLeft"
                        iconMirrored={rtl}
                        disabled={busy !== null}
                        onPress={() => void doUndo()}
                        style={{ flex: 1, minHeight: 44 }}
                    />
                ) : null}
                {bodyBlock !== null ? (
                    <IconButton
                        icon={copied === 'body' ? 'check' : 'copy'}
                        label={t('pub_copy_text')}
                        disabled={busy !== null}
                        onPress={() => void copyBlock(bodyBlock)}
                    />
                ) : null}
                {headlineBlock !== null ? (
                    <IconButton
                        icon="dots"
                        label={t('pub_more_actions')}
                        disabled={busy !== null}
                        onPress={() => setOverflowOpen(open => !open)}
                    />
                ) : null}
            </View>

            {/* Published some other way: the same question, without sharing first. */}
            {flags.canMarkPublished && canShareOut() && !handedOver ? (
                <ActionButton
                    label={t('pub_mark_published')}
                    icon="check"
                    variant="ghost"
                    disabled={busy !== null || handing}
                    onPress={() => setHandedOver(true)}
                />
            ) : null}

            {canEdit && item.state !== 'draft' ? (
                <ActionButton
                    label={t('compose_edit')}
                    icon="pen"
                    variant="secondary"
                    disabled={busy !== null}
                    onPress={() => {
                        onClose()
                        router.push(`/compose?postId=${encodeURIComponent(item.postId)}`)
                    }}
                />
            ) : null}

            {overflowOpen && headlineBlock !== null ? (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('pub_copy_title')}
                    accessibilityState={{ disabled: busy !== null }}
                    disabled={busy !== null}
                    onPress={() => {
                        setOverflowOpen(false)
                        void copyBlock(headlineBlock)
                    }}
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 10,
                        minHeight: 44,
                        opacity: busy !== null ? 0.5 : 1,
                    }}>
                    <SolarIcon
                        name={copied === 'headline' ? 'check' : 'copy'}
                        color={theme.ink}
                        size={18}
                    />
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 15,
                        }}>
                        {t('pub_copy_title')}
                    </Text>
                </Pressable>
            ) : null}

            {cadence?.kind === 'retry' ? (
                <CadenceConfirm
                    warnings={cadence.conflict.warnings}
                    busy={busy !== null}
                    onConfirm={() => void doRetry(cadence.conflict.confirmation)}
                    onCancel={() => setCadence(null)}
                />
            ) : null}

            {flags.canReschedule && rescheduleOpen ? (
                <View style={{ gap: 10 }}>
                    <DateTimePickerFields
                        civil={civil}
                        onChange={setCivil}
                        disabled={busy !== null}
                    />
                    {scheduleError !== null ? (
                        <Text
                            accessibilityLiveRegion="polite"
                            style={{
                                color: theme.danger,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                            }}>
                            {t(scheduleError)}
                        </Text>
                    ) : null}
                    <ActionButton
                        label={t('pub_apply_schedule')}
                        loading={busy === 'reschedule'}
                        disabled={busy !== null}
                        onPress={() => void doReschedule()}
                    />
                </View>
            ) : null}

            {cadence?.kind === 'reschedule' ? (
                <CadenceConfirm
                    warnings={cadence.conflict.warnings}
                    busy={busy !== null}
                    onConfirm={() => void doReschedule(cadence.conflict.confirmation)}
                    onCancel={() => setCadence(null)}
                />
            ) : null}

            {cadence?.kind === 'confirm' ? (
                <CadenceConfirm
                    warnings={cadence.conflict.warnings}
                    busy={busy !== null}
                    onConfirm={() => void doConfirmPlanned(cadence.conflict.confirmation)}
                    onCancel={() => setCadence(null)}
                />
            ) : null}

            {flags.canCancel ? (
                cancelConfirmOpen ? (
                    <View style={{ gap: 8 }}>
                        <ConfirmSubject
                            title={channelName}
                            detail={
                                item.scheduledAt !== null
                                    ? formatScheduledDateTime(
                                          locale,
                                          item.scheduledAt,
                                          projectTimeZone
                                      )
                                    : undefined
                            }
                        />
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                            }}>
                            {t('pub_cancel_confirm')}
                        </Text>
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 20,
                            }}>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('pub_cancel_publication')}
                                accessibilityState={{ disabled: busy !== null }}
                                disabled={busy !== null}
                                onPress={() => void doCancel()}
                                style={{
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 8,
                                    minHeight: 48,
                                    justifyContent: 'center',
                                    opacity: busy !== null && busy !== 'cancel' ? 0.5 : 1,
                                }}>
                                {busy === 'cancel' ? (
                                    <ActivityIndicator color={theme.danger} size="small" />
                                ) : null}
                                <Text
                                    style={{
                                        color: theme.danger,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 15,
                                    }}>
                                    {t('pub_cancel_publication')}
                                </Text>
                            </Pressable>
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('pub_keep_publication')}
                                accessibilityState={{ disabled: busy !== null }}
                                disabled={busy !== null}
                                onPress={() => setCancelConfirmOpen(false)}
                                style={{
                                    minHeight: 48,
                                    justifyContent: 'center',
                                    opacity: busy !== null ? 0.5 : 1,
                                }}>
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 15,
                                    }}>
                                    {t('pub_keep_publication')}
                                </Text>
                            </Pressable>
                        </View>
                    </View>
                ) : (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={t('pub_cancel_publication')}
                        accessibilityState={{ disabled: busy !== null }}
                        disabled={busy !== null}
                        onPress={() => setCancelConfirmOpen(true)}
                        style={{
                            minHeight: 44,
                            justifyContent: 'center',
                            opacity: busy !== null ? 0.5 : 1,
                        }}>
                        <Text
                            style={{
                                color: theme.danger,
                                fontFamily: fontFor(500, locale),
                                fontSize: 15,
                            }}>
                            {t('pub_cancel_publication')}
                        </Text>
                    </Pressable>
                )
            ) : null}
            {/* A question opens at the end of the sheet: these step aside, and keep what was typed. */}
            <View style={asking ? { display: 'none' } : { gap: 16 }}>
                {editor !== null ? (
                    <RecurrencePanel
                        publication={editor.publication}
                        onSaved={() => void refreshAfterAction(true)}
                    />
                ) : null}
                {editor !== null ? (
                    <FirstCommentPanel publicationId={item.id} onUnsaved={setUnsavedComment} />
                ) : null}
                {editor !== null ? (
                    <PostAssignee postId={item.postId} assigneeUserId={item.assigneeUserId} />
                ) : null}
                {editor !== null ? (
                    <PostComments postId={item.postId} publicationId={item.id} />
                ) : null}
            </View>
        </>
    )
}

/**
 * One media tile. A thumbnail that cannot be shown as an image (a non-image
 * asset, or the web preview, whose image requests carry no auth headers)
 * falls back to a media icon instead of a broken frame.
 */
function MediaThumbnail({
    assetId,
    index,
    serverUrl,
    credentials,
    projectId,
}: {
    readonly assetId: string
    readonly index: number
    readonly serverUrl: string
    readonly credentials: MobileCredentials
    readonly projectId: string
}) {
    const { t, theme } = useApp()
    const [failed, setFailed] = useState(false)
    const label = `${t('media_label')} ${index + 1}`
    if (failed) {
        return (
            <View
                accessible
                accessibilityLabel={label}
                style={{
                    width: 96,
                    height: 96,
                    borderRadius: RADIUS_SM,
                    borderCurve: 'continuous',
                    backgroundColor: theme.recessed,
                    alignItems: 'center',
                    justifyContent: 'center',
                }}>
                <SolarIcon name="gallery" color={theme.muted} size={28} />
            </View>
        )
    }
    return (
        <Image
            accessibilityLabel={label}
            source={
                SHOWCASE_ENABLED
                    ? (showcaseMediaSource(assetId) ?? {
                          uri: `https://picsum.photos/seed/postdot-${encodeURIComponent(assetId)}/320/320`,
                          headers: {},
                      })
                    : mediaThumbnailSource(serverUrl, credentials, projectId, assetId)
            }
            contentFit="cover"
            cachePolicy="memory-disk"
            onError={() => setFailed(true)}
            style={{
                width: 96,
                height: 96,
                borderRadius: RADIUS_SM,
                backgroundColor: theme.recessed,
            }}
        />
    )
}
