import type { PublicationEditorState, PublicationRemoteRemoval } from '@postdot/client'
import { isRemoteRemovalRunning } from '@postdot/core'
import { isLatePost } from '@postdot/core/late-posts'
import * as Clipboard from 'expo-clipboard'
import * as Haptics from 'expo-haptics'
import { useFocusEffect, useNavigation, useRouter } from 'expo-router'
import { usePreventRemove } from 'expo-router/react-navigation'
import { useCallback, useEffect, useMemo, useRef, useState, type ComponentRef } from 'react'
import { AccessibilityInfo, Linking, Pressable, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView, useKeyboardState } from 'react-native-keyboard-controller'
import { SafeAreaView, useSafeAreaInsets } from 'react-native-safe-area-context'

import { approvalTimePassed } from '../components/approvals/approval-card'
import { ApprovalDecision } from '../components/approvals/ApprovalDecision'
import { ChannelTabs } from '../components/ChannelTabs'
import { FirstCommentPanel } from '../components/first-comment-panel'
import { SolarIcon } from '../components/Icon'
import { LoadError } from '../components/LoadError'
import { PostCampaign } from '../components/marketing'
import { PostResults } from '../components/performance/PostResults'
import { PostAssignee } from '../components/post-assignee'
import { PostCommentField, PostComments } from '../components/post-comments'
import { PostHistory } from '../components/post-history'
import { PostPreview } from '../components/PostPreview'
import { assetPicture } from '../components/preview-pictures'
import { ActionButton } from '../components/primitives/ActionButton'
import { ButtonGroup } from '../components/primitives/ButtonGroup'
import { Menu } from '../components/primitives/Menu'
import type { MenuItem } from '../components/primitives/menu-types'
import { TextField } from '../components/primitives/TextField'
import {
    AmbiguousOutcomePanel,
    MoveChannelPanel,
    SubmitApprovalPanel,
    UncertainPlatformActionsPanel,
} from '../components/publication-actions-panels'
import { RecurrencePanel } from '../components/recurrence-panel'
import { ScreenHeader } from '../components/ScreenHeader'
import { showToast } from '../components/Toast'
import {
    CadenceConfirm,
    ConfirmSubject,
    DateTimePickerFields,
    ErrorBanner,
    IconButton,
    LoadingRow,
} from '../components/ui'
import { actedBy } from '../lib/activity'
import {
    cancelPublication,
    channelImageSource,
    channelImageUrl,
    confirmPlannedPublication,
    deletePost,
    getProjectMembership,
    getProjectPostPolicy,
    getPublicationEditor,
    isAuthenticationError,
    isCadenceConflict,
    isTimeoutError,
    lifecycleErrorKind,
    listApprovalRequests,
    listChannels,
    listProjectTags,
    listPublicationsPage,
    listPublisherConnections,
    MobileApiError,
    publishedUrlDecision,
    publishManualPublication,
    reschedulePublication,
    restorePublications,
    retryPublication,
    undoManualPublication,
    type CadenceConflictError,
} from '../lib/api'
import { askBefore } from '../lib/ask'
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
import { replyRandomByte, replyRequestId } from '../lib/inbox'
import { formatList } from '../lib/list-format'
import { heldPublication } from '../lib/opened-publication'
import {
    cancelPost,
    deleteDraftPublication,
    duplicateDraftPublication,
    duplicatePost,
    getPublicationPlatformPin,
    listUncertainPlatformActions,
    movePublication,
    postDeletionDetail,
    reconcileAmbiguousPublication,
    removePublicationFromPlatform,
    resolveUncertainPlatformAction,
    setPublicationPlatformPin,
    stopsWithPost,
    submitPublicationForApproval,
    undoPostDeletion,
    type ReconcileAmbiguousInput,
    type UncertainPlatformActionKind,
} from '../lib/post-actions-api'
import { profileRemoteTraits } from '../lib/provider-capabilities'
import { publicationSheetActions } from '../lib/publication-actions'
import {
    channelMediaAssetIds,
    channelMessageMedia,
    channelTextBlocks,
    channelVersionText,
    editorDraftRevision,
    profileDefinition,
    type ChannelTextBlock,
} from '../lib/publication-detail'
import { localizedPublicationFailure } from '../lib/publication-failure'
import { invalidateProjectQueries, isQueryCanceled, queryKeys } from '../lib/query-cache'
import { deliveredAt, needsAttention, type QueuePublication } from '../lib/queue'
import { canShareOut, shareOut } from '../lib/share'
import { useApp } from '../lib/state'
import { tagNamesFor } from '../lib/tags'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useConnectAgain } from '../lib/use-connect-again'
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

type ActionKind =
    | 'publish'
    | 'undo'
    | 'retry'
    | 'reschedule'
    | 'cancel'
    | 'cancelAll'
    | 'confirm'
    | 'restore'
    | 'duplicatePost'
    | 'duplicateDraft'
    | 'deleteDraft'
    | 'deletePost'
    | 'pin'
    | 'removeRemote'
    | 'reconcile'
    | 'platformReview'
    | 'approval'
    | 'move'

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

function pinFailureMessage(
    say: ReturnType<typeof useApp>['say'],
    code: string | null | undefined
): string {
    switch (code) {
        case 'authentication_required':
        case 'platform_review_required':
            return say('platform_review_instruction')
        case 'reconnect_required':
            return say('publication_pin_reconnect')
        case 'unsupported':
            return say('publication_pin_unsupported')
        case 'pin_permission_required':
            return say('publication_pin_permission')
        case 'destination_changed':
            return say('publication_pin_destination_changed')
        case 'pin_limit':
            return say('publication_pin_limit')
        case 'profile_unavailable':
            return say('publication_pin_profile')
        case 'profile_changed':
        case 'in_progress':
        case 'write_conflict':
            return say('publication_pin_conflict')
        default:
            return say('publication_pin_failed')
    }
}

function remoteRemovalStatusText(
    say: ReturnType<typeof useApp>['say'],
    removal: PublicationRemoteRemoval,
    options: {
        readonly platformName: string
        readonly unpublish: boolean
        readonly retraction: boolean
        readonly formatDate: (timestamp: number) => string
    }
): string | null {
    const { platformName, unpublish, retraction, formatDate } = options
    if (removal.state === 'removed') {
        if (unpublish) return say('publication_remote_removal_dev_unpublished')
        if (retraction) return say('publication_remote_removal_custom_completed')
        if (removal.removedAt !== null) {
            return removal.removedBy !== null
                ? say('publication_remote_removal_removed_by', {
                      platform: platformName,
                      name: removal.removedBy.displayName,
                      date: formatDate(removal.removedAt),
                  })
                : say('publication_remote_removal_removed_at', {
                      platform: platformName,
                      date: formatDate(removal.removedAt),
                  })
        }
        return say('publication_remote_removal_removed_status', { platform: platformName })
    }
    if (removal.state === 'ambiguous') {
        if (unpublish) return say('publication_remote_removal_dev_ambiguous')
        if (retraction) return say('publication_remote_removal_custom_ambiguous')
        return say('publication_remote_removal_ambiguous', { platform: platformName })
    }
    if (isRemoteRemovalRunning(removal)) {
        if (unpublish) return say('publication_remote_removal_dev_pending')
        if (retraction) return say('publication_remote_removal_custom_pending')
        return say('publication_remote_removal_removing', { platform: platformName })
    }
    if (removal.state === 'failed') {
        if (removal.errorCode === 'removal_window_expired') {
            return say('publication_telegram_removal_unavailable')
        }
        if (removal.requiresReconnect) {
            return removal.errorCode === 'delete_permission_required'
                ? say('publication_remote_removal_reconnect', { platform: platformName })
                : say('publication_remote_removal_reconnect_continue')
        }
        if (unpublish) return say('publication_remote_removal_dev_failed')
        if (retraction) return say('publication_remote_removal_custom_failed')
        return say('publication_remote_removal_failed', { platform: platformName })
    }
    return null
}

/**
 * One post, channel by channel, on a page of its own. The page stays while the channel changes;
 * what it shows starts clean for each one.
 */
export function PublicationScreen({
    publicationId,
    onClose,
}: {
    readonly publicationId: string
    readonly onClose: () => void
}) {
    const { client, projectId, t, theme } = useApp()
    const [shownId, setShownId] = useState(publicationId)
    const held = heldPublication(publicationId)
    // Opened from a link or a notification, the post is known by one of its channels only.
    const found = useCachedQuery(
        client === null || projectId === null || held !== null
            ? null
            : queryKeys.publicationPost(projectId, publicationId),
        async signal =>
            (await getPublicationEditor(client!, projectId!, publicationId, signal)).post.id
    )
    const postId = held?.postId ?? found.data ?? null
    const loadChannels = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null || postId === null) return []
            const page = await listPublicationsPage(client, projectId, {
                signal,
                includeSummary: false,
                limit: 100,
                postId,
            })
            return page.publications
        },
        [client, projectId, postId]
    )
    const post = useCachedQuery(
        projectId === null || postId === null
            ? null
            : queryKeys.postPublications(projectId, postId),
        loadChannels
    )
    const all: readonly QueuePublication[] = post.data ?? (held === null ? [] : [held])
    const item = all.find(({ id }) => id === publicationId) ?? held
    if (item === null) {
        const error = found.error ?? post.error
        const missing =
            (error instanceof MobileApiError && [403, 404].includes(error.status)) ||
            (error === null && post.data !== undefined)
        return (
            <SafeAreaView style={{ flex: 1, backgroundColor: theme.background }}>
                <ScreenHeader title="" onBack={onClose} />
                <View style={{ padding: 16 }}>
                    {missing ? (
                        <ErrorBanner message={t('deep_link_unavailable')} />
                    ) : error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <ErrorBanner
                            message={
                                isTimeoutError(error)
                                    ? t('request_timeout')
                                    : t('pub_detail_load_failed')
                            }
                            onRetry={() =>
                                void (postId === null ? found.refresh() : post.refresh())
                            }
                        />
                    )}
                </View>
            </SafeAreaView>
        )
    }
    // The channel opened stays first, so nothing moves when the others arrive.
    const siblings = [
        item,
        // Cancelled channels stay out of the way, unless one of them is what was opened.
        ...all.filter(
            ({ id, state }) =>
                id !== item.id && (state !== 'cancelled' || item.state === 'cancelled')
        ),
    ]
    const shown = all.find(({ id }) => id === shownId) ?? item
    return (
        <PublicationDetail
            key={shown.id}
            item={shown}
            siblings={siblings}
            allPostPublications={all}
            postLoaded={post.data !== undefined}
            onShow={setShownId}
            onRefreshPost={() => post.refresh()}
            onClose={onClose}
        />
    )
}

/**
 * One channel of a post: the full text to copy by hand, its media, one
 * contextual primary action, and one overflow menu for everything else.
 */
function PublicationDetail({
    item,
    siblings,
    allPostPublications,
    postLoaded,
    onShow,
    onRefreshPost,
    onClose,
}: {
    readonly item: QueuePublication
    readonly siblings: readonly QueuePublication[]
    readonly allPostPublications: readonly QueuePublication[]
    readonly postLoaded: boolean
    readonly onShow: (publicationId: string) => void
    readonly onRefreshPost: () => Promise<boolean>
    readonly onClose: () => void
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
    const router = useRouter()
    const connectAgain = useConnectAgain()
    const navigation = useNavigation()
    const insets = useSafeAreaInsets()
    const typing = useKeyboardState(state => state.isVisible)
    // The page is held while something is asked or sent, so going away takes two steps: the hold
    // is lifted, then the page goes.
    const [leaving, setLeaving] = useState<(() => void) | null>(null)
    const leaveBy = (go: () => void) => setLeaving(() => go)
    const leave = () => leaveBy(onClose)
    useEffect(() => leaving?.(), [leaving])
    const [editor, setEditor] = useState<PublicationEditorState | null>(null)
    const [loadState, setLoadState] = useState<'loading' | 'ready' | 'failed' | 'timeout'>(
        'loading'
    )
    const [busy, setBusy] = useState<ActionKind | null>(null)
    const busyRef = useRef(false)
    const [listRefreshFailed, setListRefreshFailed] = useState(false)
    const [actionError, setActionError] = useState<string | null>(null)
    const [notice, setNotice] = useState<MessageKey | null>(null)
    const [copied, setCopied] = useState<'headline' | 'body' | null>(null)
    const [publishedNow, setPublishedNow] = useState(false)
    const [publishedUrl, setPublishedUrl] = useState('')
    const [urlInvalid, setUrlInvalid] = useState(false)
    const [unsent, setUnsent] = useState(false)
    /** The post was handed to another app: what is left to say is whether it went out. */
    const [handedOver, setHandedOver] = useState(false)
    const [handing, setHanding] = useState(false)
    const [unsavedComment, setUnsavedComment] = useState(false)
    const [unsavedReconcile, setUnsavedReconcile] = useState(false)
    const unsaved =
        unsent || unsavedComment || unsavedReconcile || hasDiscardableInput(publishedUrl)
    const [publishConfirmOpen, setPublishConfirmOpen] = useState(false)
    const [rescheduleOpen, setRescheduleOpen] = useState(false)
    const [approvalOpen, setApprovalOpen] = useState(false)
    const [moveOpen, setMoveOpen] = useState(false)
    const [reviewExpanded, setReviewExpanded] = useState(false)
    const [cadence, setCadence] = useState<{
        readonly kind: 'retry' | 'reschedule' | 'confirm' | 'move'
        readonly conflict: CadenceConflictError
    } | null>(null)
    const [civil, setCivil] = useState<CivilParts>(() =>
        initialCivil(item.scheduledAt, projectTimeZone)
    )
    const [approvalCivil, setApprovalCivil] = useState<CivilParts>(() =>
        initialCivil(null, projectTimeZone)
    )
    const [scheduleError, setScheduleError] = useState<MessageKey | null>(null)

    const loadMembership = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return null
            return getProjectMembership(client, projectId, signal)
        },
        [client, projectId]
    )
    const membershipQuery = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.projectMembership(projectId),
        loadMembership
    )

    const loadPolicy = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return null
            return getProjectPostPolicy(client, projectId, signal)
        },
        [client, projectId]
    )
    const policyQuery = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.projectPolicy(projectId),
        loadPolicy
    )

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

    const loadProjectChannels = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listChannels(client, projectId, signal)
        },
        [client, projectId]
    )
    const channelsQuery = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.channels(projectId),
        loadProjectChannels
    )

    const loadConnections = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listPublisherConnections(client, projectId, signal)
        },
        [client, projectId]
    )
    const connectionsQuery = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.publisherConnections(projectId),
        loadConnections
    )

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

    const activeState = editor?.publication.state ?? item.state
    const loadRequests = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listApprovalRequests(client, projectId, signal)
        },
        [client, projectId]
    )
    const requestsQuery = useCachedQuery(
        client === null || projectId === null || activeState !== 'draft'
            ? null
            : queryKeys.approvalRequests(projectId),
        loadRequests
    )
    const approvalRequest =
        activeState === 'draft'
            ? (requestsQuery.data?.find(request => request.publicationId === item.id) ?? null)
            : null
    const awaitingApproval =
        requestsQuery.data === undefined || requestsQuery.error !== null
            ? null
            : approvalRequest !== null
    const activeDeliveryMode = editor?.publication.deliveryMode ?? item.deliveryMode
    const activeScheduledAt = editor?.publication.scheduledAt ?? item.scheduledAt
    const activePublishedAt = editor?.publication.publishedAt ?? item.publishedAt
    const activeExternalId = editor?.publication.externalId ?? null
    const activeExternalUrl = editor?.publication.externalUrl ?? item.externalUrl
    const activeErrorMessage = editor?.publication.errorMessage ?? item.errorMessage
    // It missed its time: a new one, or now, sends it as planned.
    const late = isLatePost({ state: activeState, errorMessage: activeErrorMessage })
    const activeRemoteRemoval = editor?.publication.remoteRemoval ?? null

    const traits = useMemo(
        () =>
            profileRemoteTraits(
                editor?.selectedTargetProfile ?? editor?.profile,
                editor?.channel.profileId ?? item.channelProfileId
            ),
        [
            editor?.selectedTargetProfile,
            editor?.profile,
            editor?.channel.profileId,
            item.channelProfileId,
        ]
    )

    const channelContent = useMemo(
        () => editor?.selectedTarget?.content ?? editor?.draft.content ?? null,
        [editor]
    )
    const uncertainThread = useMemo(() => {
        const found = editor?.threadMessages?.find(message =>
            ['sending', 'ambiguous'].includes(message.state)
        )
        if (found === undefined) return null
        return {
            position: found.position,
            needsCid: traits.provider?.threadReceiptNeedsCid === true,
        }
    }, [editor?.threadMessages, traits.provider?.threadReceiptNeedsCid])

    const quoteNeedsReview =
        activeState === 'ambiguous' &&
        typeof channelContent?.quoteUrl === 'string' &&
        uncertainThread === null

    const liveOnPlatform =
        activeState === 'published' &&
        activeDeliveryMode === 'automatic' &&
        activeRemoteRemoval?.state !== 'removed'

    const loadPin = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return null
            return getPublicationPlatformPin(client, projectId, item.id, { signal })
        },
        [client, projectId, item.id]
    )
    const pinQuery = useCachedQuery(
        client !== null &&
            projectId !== null &&
            liveOnPlatform &&
            traits.provider?.supportsRemotePin === true
            ? queryKeys.publicationPin(projectId, item.id)
            : null,
        loadPin
    )

    const role = membershipQuery.data?.role ?? null
    const canWriteRole = role === 'owner' || role === 'editor'

    const loadPlatformReview = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listUncertainPlatformActions(client, projectId, item.id, signal)
        },
        [client, projectId, item.id]
    )
    const platformReviewQuery = useCachedQuery(
        client !== null &&
            projectId !== null &&
            canWriteRole &&
            activeDeliveryMode === 'automatic' &&
            (liveOnPlatform || quoteNeedsReview)
            ? queryKeys.publicationPlatformReview(projectId, item.id)
            : null,
        loadPlatformReview
    )

    const announce = useCallback(
        (key: MessageKey) => {
            AccessibilityInfo.announceForAccessibility(t(key))
        },
        [t]
    )

    const refreshAfterAction = useCallback(
        async (reloadEditor = true): Promise<void> => {
            if (projectId !== null) invalidateProjectQueries(projectId)
            if (reloadEditor) await loadEditor(false)
            let refreshed = false
            try {
                refreshed = await onRefreshPost()
            } catch {
                refreshed = false
            }
            setListRefreshFailed(!refreshed)
            if (!refreshed) announce('pub_list_refresh_failed')
        },
        [loadEditor, onRefreshPost, announce, projectId]
    )

    const text = useMemo(() => (editor === null ? null : channelVersionText(editor)), [editor])
    const textBlocks = useMemo(() => (text === null ? [] : channelTextBlocks(text)), [text])
    const headlineBlock = textBlocks.find(block => block.kind === 'headline') ?? null
    const bodyBlock = textBlocks.find(block => block.kind === 'body') ?? null
    const preview = useMemo(() => {
        if (editor === null || text === null || connection === null || projectId === null)
            return null
        const imageUrl = channelImageUrl(editor.channel)
        const [first = [], ...replies] = channelMessageMedia(editor).map(ids =>
            ids.map(id => assetPicture(connection, projectId, id))
        )
        return {
            channel: {
                name: editor.channel.name,
                profileId: item.channelProfileId,
                imageSource:
                    imageUrl === null
                        ? null
                        : channelImageSource(
                              imageUrl,
                              connection.serverUrl,
                              connection.credentials
                          ),
                profile: profileDefinition(editor),
            },
            title: text.headline,
            messages: [text.body, ...text.thread],
            pictures: first,
            threadPictures: replies,
        }
    }, [editor, text, connection, projectId, item.channelProfileId])
    const mediaIds = useMemo(() => (editor === null ? [] : channelMediaAssetIds(editor)), [editor])

    const channelConnection = useMemo(
        () => (connectionsQuery.data ?? []).find(conn => conn.channelId === item.channelId) ?? null,
        [connectionsQuery.data, item.channelId]
    )

    const moveTargets = useMemo(() => {
        const taken = new Set(allPostPublications.map(pub => pub.channelId))
        taken.add(item.channelId)
        return (channelsQuery.data ?? []).filter(
            channel => channel.state === 'active' && !taken.has(channel.id)
        )
    }, [channelsQuery.data, allPostPublications, item.channelId])

    const actions = useMemo(
        () =>
            publicationSheetActions({
                role,
                canRemovePublishedPosts:
                    policyQuery.data?.permissions.canRemovePublishedPosts ?? false,
                postContextComplete: postLoaded && policyQuery.data !== undefined,
                publication: {
                    id: item.id,
                    state: activeState,
                    deliveryMode: activeDeliveryMode,
                    scheduledAt: activeScheduledAt,
                    publishedAt: activePublishedAt,
                    externalId: activeExternalId,
                    reviewState: item.reviewState,
                    remoteRemoval: activeRemoteRemoval,
                },
                postPublications: allPostPublications.map(pub => ({
                    id: pub.id,
                    state: pub.id === item.id ? activeState : pub.state,
                    channelId: pub.channelId,
                })),
                hasHeadline: headlineBlock !== null,
                canShareOut: canShareOut(),
                handedOver,
                canMove: editor?.movement?.canMove === true,
                hasMoveTargets: moveTargets.length > 0,
                traits,
                content: channelContent,
                alreadyEdited: editor?.remoteEditContent != null,
                connectionScopes: channelConnection?.scopes,
                pin: pinQuery.isRefreshing ? null : (pinQuery.data ?? null),
                pinReadFailed: pinQuery.error !== null,
                quoteNeedsReview,
                connectionNeedsRepair:
                    channelConnection !== null && channelConnection.state !== 'active',
                awaitingApproval,
            }),
        [
            role,
            policyQuery.data,
            postLoaded,
            item.id,
            item.reviewState,
            activeState,
            activeDeliveryMode,
            activeScheduledAt,
            activePublishedAt,
            activeExternalId,
            activeRemoteRemoval,
            allPostPublications,
            headlineBlock,
            handedOver,
            editor?.movement?.canMove,
            editor?.remoteEditContent,
            moveTargets.length,
            traits,
            channelContent,
            channelConnection?.scopes,
            pinQuery.data,
            pinQuery.error,
            pinQuery.isRefreshing,
            awaitingApproval,
            quoteNeedsReview,
        ]
    )

    const platformName =
        traits.provider?.name ??
        (traits.isCustomRetraction
            ? say('publication_remote_removal_custom_http')
            : say('publication_pin_platform_fallback'))
    const channelName = editor?.channel.name ?? item.channelName
    const accountLabel =
        channelConnection?.destination?.name ??
        channelConnection?.externalAccountName ??
        channelConnection?.externalAccountId ??
        null
    const channelLabel = accountLabel !== null ? `${channelName} (${accountLabel})` : channelName
    const isThread = (editor?.threadMessages?.length ?? 0) > 1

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
            setActionError(t(key))
            announce(key)
            if (kind === 'changed') void refreshAfterAction()
            return false
        },
        [expireSession, announce, refreshAfterAction, t]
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

    /** What was typed goes with the page or the channel: it is asked first. */
    function leaveTyped(then: () => void): void {
        if (!unsaved) {
            then()
            return
        }
        askBefore(
            {
                title: unsavedComment
                    ? say('first_comment_title')
                    : unsent
                      ? t('post_comment_thread_title')
                      : t('pub_discard_url_title'),
                detail: say('common_unsaved_changes'),
                yes: t('common_discard'),
                no: t('common_keep_editing'),
            },
            then
        )
    }

    async function runAction(
        kind: ActionKind,
        action: () => Promise<unknown>,
        successKey: MessageKey | null,
        options: {
            readonly afterSuccess?: () => Promise<void> | void
            readonly reloadEditor?: boolean
        } = {}
    ): Promise<boolean> {
        if (!beginAction(kind)) return false
        try {
            await action()
            notifySuccess()
            if (successKey !== null) {
                setNotice(successKey)
                announce(successKey)
            }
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
            setActionError(t('pub_copy_failed'))
            announce('pub_copy_failed')
        }
    }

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
        setCivil(initialCivil(activeScheduledAt, projectTimeZone))
        setScheduleError(null)
        setNotice(null)
        setCopied(null)
        setListRefreshFailed(false)
        setApprovalOpen(false)
        setMoveOpen(false)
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

    function offerRestore(project: string, publicationIds: readonly string[], toastText: string) {
        showToast(toastText, {
            label: say('publication_restore'),
            run: () =>
                void restorePublications(client!, project, publicationIds)
                    .then(() => {
                        invalidateProjectQueries(project)
                        showToast(say('publication_restored'))
                    })
                    .catch(() => showToast(t('pub_action_failed'))),
        })
    }

    function askCancelPublication() {
        const detail =
            activeScheduledAt !== null
                ? `${channelName}, ${formatScheduledDateTime(locale, activeScheduledAt, projectTimeZone)}\n${t('pub_cancel_confirm')}`
                : `${channelName}\n${t('pub_cancel_confirm')}`
        askBefore(
            {
                title: say('publication_cancel_submit'),
                detail,
                yes: say('publication_cancel_submit'),
                no: t('pub_keep_publication'),
            },
            () => {
                void runAction(
                    'cancel',
                    () => cancelPublication(client!, projectId!, item.id),
                    null,
                    {
                        afterSuccess: () => {
                            leave()
                            offerRestore(projectId!, [item.id], t('pub_cancelled'))
                        },
                        reloadEditor: false,
                    }
                )
            }
        )
    }

    function askCancelAllScheduled() {
        const ids = actions.scheduledPostPublicationIds
        if (ids.length === 0) return
        askBefore(
            {
                title: say('post_cancel_all_title', { count: ids.length }),
                detail: say('post_cancel_all_description', { count: ids.length }),
                yes: say('post_cancel_all_submit', { count: ids.length }),
                no: say('post_cancel_all_keep'),
            },
            () => {
                void runAction(
                    'cancelAll',
                    () => cancelPost(client!, projectId!, item.postId, ids),
                    null,
                    {
                        afterSuccess: () => {
                            leave()
                            offerRestore(
                                projectId!,
                                ids,
                                say('post_cancel_all_done', { count: ids.length })
                            )
                        },
                        reloadEditor: false,
                    }
                )
            }
        )
    }

    async function doRestore() {
        await runAction(
            'restore',
            () => restorePublications(client!, projectId!, [item.id]),
            null,
            {
                afterSuccess: () => {
                    leave()
                    showToast(say('publication_restored'))
                },
                reloadEditor: false,
            }
        )
    }

    async function doDuplicatePost() {
        if (!beginAction('duplicatePost')) return
        try {
            const created = await duplicatePost(client!, projectId!, item.postId, locale)
            notifySuccess()
            await refreshAfterAction(false)
            leaveBy(() => router.replace(`/compose?postId=${encodeURIComponent(created.post.id)}`))
        } catch (caught) {
            failWith(caught)
        } finally {
            endAction()
        }
    }

    async function doDuplicateDraft() {
        if (!beginAction('duplicateDraft')) return
        try {
            const created = await duplicateDraftPublication(client!, projectId!, item.id, locale)
            notifySuccess()
            await refreshAfterAction(false)
            leaveBy(() => router.replace(`/compose?postId=${encodeURIComponent(created.post.id)}`))
        } catch (caught) {
            failWith(caught)
        } finally {
            endAction()
        }
    }

    function askDeleteDraft() {
        askBefore(
            {
                title: say('queue_delete_draft_title'),
                detail: say('queue_delete_draft_description'),
                yes: say('queue_delete_draft_submit'),
                no: say('common_cancel'),
            },
            () => {
                void (async () => {
                    if (!beginAction('deleteDraft')) return
                    try {
                        const result = await deleteDraftPublication(client!, projectId!, item.id)
                        notifySuccess()
                        const nextSibling = siblings.find(other => other.id !== item.id)
                        await refreshAfterAction(false)
                        if (result.postDeleted || nextSibling === undefined) {
                            leave()
                        } else {
                            await onRefreshPost()
                            onShow(nextSibling.id)
                        }
                    } catch (caught) {
                        failWith(caught)
                    } finally {
                        endAction()
                    }
                })()
            }
        )
    }

    function askDeletePost() {
        const publishedIds = actions.publishedPostPublicationIds
        const scheduledIds = allPostPublications
            .filter(pub => stopsWithPost(pub.state))
            .map(pub => pub.id)
        askBefore(
            {
                title: say('post_delete_title'),
                detail: postDeletionDetail(allPostPublications, publishedIds.length, say),
                yes: say('post_delete_submit'),
                no: say('common_cancel'),
            },
            () => {
                const targetProject = projectId!
                const targetPost = item.postId
                void runAction(
                    'deletePost',
                    () => deletePost(client!, targetProject, targetPost, publishedIds),
                    null,
                    {
                        afterSuccess: () => {
                            leave()
                            showToast(say('post_delete_done'), {
                                label: say('common_undo'),
                                run: () =>
                                    void undoPostDeletion(
                                        client!,
                                        targetProject,
                                        targetPost,
                                        scheduledIds
                                    )
                                        .then(message => {
                                            invalidateProjectQueries(targetProject)
                                            showToast(say(message))
                                        })
                                        .catch(() => showToast(t('pub_action_failed'))),
                            })
                        },
                        reloadEditor: false,
                    }
                )
            }
        )
    }

    function askTogglePin() {
        const pinDetails = pinQuery.data
        if (pinDetails === undefined || pinDetails === null || pinDetails.externalId === null)
            return
        const unpin = pinDetails.pinned
        const title = unpin
            ? say('publication_pin_unpin_action', { platform: platformName })
            : say('publication_pin_action', { platform: platformName })
        const parts = [
            unpin
                ? say('publication_pin_confirm_unpin', { channel: channelLabel })
                : say('publication_pin_confirm_pin', { channel: channelLabel }),
        ]
        if (isThread) parts.push(say('publication_pin_thread'))
        if (!unpin && pinDetails.replacesPrevious) parts.push(say('publication_pin_replace'))
        const requestId = replyRequestId(replyRandomByte)
        askBefore(
            {
                title,
                detail: parts.join('\n\n'),
                yes: title,
                no: say('common_cancel'),
                destructive: false,
            },
            () => {
                void (async () => {
                    if (!beginAction('pin')) return
                    try {
                        const outcome = await setPublicationPlatformPin(
                            client!,
                            projectId!,
                            item.id,
                            {
                                requestId,
                                expectedExternalId: pinDetails.externalId!,
                                expectedRevision: pinDetails.revision,
                                pinned: !unpin,
                            }
                        )
                        if (outcome.state === 'updated') {
                            notifySuccess()
                            showToast(
                                outcome.pinned
                                    ? say('publication_pin_pinned', { platform: platformName })
                                    : say('publication_pin_unpinned', { platform: platformName })
                            )
                        } else {
                            setActionError(
                                outcome.state === 'uncertain'
                                    ? say('publication_pin_uncertain')
                                    : pinFailureMessage(say, outcome.code)
                            )
                        }
                        await refreshAfterAction(true)
                        await Promise.all([pinQuery.refresh(), platformReviewQuery.refresh()])
                    } catch (caught) {
                        if (isAuthenticationError(caught)) {
                            void expireSession()
                            return
                        }
                        setActionError(
                            caught instanceof MobileApiError
                                ? pinFailureMessage(say, caught.code)
                                : say('publication_pin_uncertain')
                        )
                        await pinQuery.refresh()
                    } finally {
                        endAction()
                    }
                })()
            }
        )
    }

    function askRemoveRemote() {
        const unpublish = traits.provider?.unpublishesOnRemoteRemoval === true
        const retraction = traits.isCustomRetraction
        const title = unpublish
            ? say('publication_remote_removal_dev_title')
            : retraction
              ? say('publication_remote_removal_custom_title')
              : say('publication_remote_removal_title', { platform: platformName })
        const description = unpublish
            ? say('publication_remote_removal_dev_description', { channel: channelLabel })
            : retraction
              ? say('publication_remote_removal_custom_description', { channel: channelLabel })
              : say('publication_remote_removal_description', {
                    platform: platformName,
                    channel: channelLabel,
                })
        const yes = unpublish
            ? say('publication_remote_removal_dev_action')
            : retraction
              ? say('publication_remote_removal_custom_action')
              : say('publication_remote_removal_confirm', { platform: platformName })
        const parts = [description]
        if (isThread) {
            parts.push(say('publication_remote_removal_thread_note', { platform: platformName }))
        }
        if (traits.provider?.removalNoteKey !== undefined) {
            parts.push(say(traits.provider.removalNoteKey))
        }
        askBefore(
            {
                title,
                detail: parts.join('\n\n'),
                yes,
                no: say('common_cancel'),
            },
            () => {
                void (async () => {
                    if (!beginAction('removeRemote')) return
                    try {
                        const response = await removePublicationFromPlatform(
                            client!,
                            projectId!,
                            item.id,
                            activeExternalId ?? undefined
                        )
                        await refreshAfterAction(true)
                        await platformReviewQuery.refresh()
                        const removal = response.remoteRemoval
                        if (removal.state === 'removed') {
                            notifySuccess()
                            showToast(
                                unpublish
                                    ? say('publication_remote_removal_dev_unpublished')
                                    : retraction
                                      ? say('publication_remote_removal_custom_completed')
                                      : say('publication_remote_removal_toast_removed', {
                                            platform: platformName,
                                        })
                            )
                            return
                        }
                        const statusText = remoteRemovalStatusText(say, removal, {
                            platformName,
                            unpublish,
                            retraction,
                            formatDate: ts => formatScheduledDateTime(locale, ts, projectTimeZone),
                        })
                        setActionError(statusText ?? t('pub_action_failed'))
                    } catch (caught) {
                        failWith(caught)
                    } finally {
                        endAction()
                    }
                })()
            }
        )
    }

    async function doReconcile(input: ReconcileAmbiguousInput) {
        if (!beginAction('reconcile')) return
        try {
            await reconcileAmbiguousPublication(client!, projectId!, item.id, input)
            notifySuccess()
            setUnsavedReconcile(false)
            await refreshAfterAction(true)
            await onRefreshPost()
        } catch (caught) {
            failWith(caught)
        } finally {
            endAction()
        }
    }

    async function doResolvePlatformAction(input: {
        readonly action: UncertainPlatformActionKind
        readonly attemptId: string
        readonly observed: 'done' | 'not_done'
        readonly externalId?: string
        readonly externalUrl?: string
    }) {
        if (!beginAction('platformReview')) return
        try {
            await resolveUncertainPlatformAction(client!, projectId!, item.id, input)
            notifySuccess()
            await refreshAfterAction(true)
            await Promise.all([platformReviewQuery.refresh(), pinQuery.refresh()])
        } catch (caught) {
            failWith(caught)
        } finally {
            endAction()
        }
    }

    async function doSubmitApproval(proposedScheduledAt: number) {
        if (!beginAction('approval')) return
        try {
            await submitPublicationForApproval(client!, projectId!, item.id, {
                expectedDraftRevision: editorDraftRevision(editor) ?? item.draftRevision ?? 1,
                proposedScheduledAt,
            })
            notifySuccess()
            setApprovalOpen(false)
            showToast(say('notification_approval_title'))
            await refreshAfterAction(true)
        } catch (caught) {
            failWith(caught)
        } finally {
            endAction()
        }
    }

    async function doMoveChannel(
        target: { readonly id: string; readonly profileVersionId?: string },
        deliveryMode: 'manual' | 'automatic',
        cadenceConfirmation?: string
    ) {
        if (editor === null || target.profileVersionId === undefined) {
            setActionError(t('pub_action_failed'))
            return
        }
        if (!beginAction('move')) return
        try {
            const moved = await movePublication(client!, projectId!, item.id, {
                targetChannelId: target.id,
                deliveryMode,
                expectedTargetProfileVersionId: target.profileVersionId,
                expectedPublicationUpdatedAt: editor.publication.updatedAt ?? 0,
                expectedDraftRevision: editorDraftRevision(editor) ?? item.draftRevision ?? 1,
                expectedSourceRevision: editor.post.sourceRevision ?? 1,
                expectedTargetRevisionId: editor.publication.targetRevisionId ?? null,
                expectedScheduledAt: editor.publication.scheduledAt,
                ...(cadenceConfirmation === undefined ? {} : { cadenceConfirmation }),
            })
            notifySuccess()
            setCadence(null)
            setMoveOpen(false)
            showToast(say('publication_move_event'))
            await refreshAfterAction(false)
            await onRefreshPost()
            onShow(moved.publication.id)
        } catch (caught) {
            if (isCadenceConflict(caught)) {
                setCadence({ kind: 'move', conflict: caught })
            } else {
                failWith(caught)
            }
        } finally {
            endAction()
        }
    }

    const stateKey = stateKeys[activeState] ?? 'state_draft'
    const postTitle = item.postTitle || item.sourceExcerpt || t('search_untitled_post')
    const shownAt = deliveredAt({
        ...item,
        state: activeState,
        scheduledAt: activeScheduledAt,
        publishedAt: activePublishedAt,
    })
    const storedLink =
        activeExternalUrl !== null && activeExternalUrl.length > 0
            ? publishedUrlDecision(activeExternalUrl)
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
            setActionError(t('pub_link_open_failed'))
            announce('pub_link_open_failed')
        }
    }

    const needsReviewRow =
        item.reviewState !== 'compatible' &&
        activeState !== 'published' &&
        activeState !== 'cancelled'
    const failedReason =
        activeState === 'failed' || activeState === 'ambiguous'
            ? (localizedPublicationFailure(locale, activeErrorMessage) ?? t(stateKey))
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
        activeState === 'published' && shownAt !== null
            ? `${t('pub_published_on')} ${formatScheduledDateTime(locale, shownAt, projectTimeZone)}`
            : activeState === 'scheduled' && shownAt !== null
              ? `${t('pub_scheduled_for')} ${formatScheduledDateTime(locale, shownAt, projectTimeZone)}`
              : activeState === 'planned' && shownAt !== null
                ? `${t('state_planned')}, ${formatScheduledDateTime(locale, shownAt, projectTimeZone)}`
                : approvalRequest !== null
                  ? t('approval_requests_title')
                  : t(stateKey)
    const undoOffered =
        notice === 'pub_marked_published' &&
        (publishedNow ||
            (actions.canWrite && activeDeliveryMode === 'manual' && activeState === 'published'))

    const remoteRemovalLine =
        activeState === 'published' && activeRemoteRemoval !== null
            ? remoteRemovalStatusText(say, activeRemoteRemoval, {
                  platformName,
                  unpublish: traits.provider?.unpublishesOnRemoteRemoval === true,
                  retraction: traits.isCustomRetraction,
                  formatDate: ts => formatScheduledDateTime(locale, ts, projectTimeZone),
              })
            : null

    const removeMenuLabel =
        traits.provider?.unpublishesOnRemoteRemoval === true
            ? say('publication_remote_removal_dev_action')
            : traits.isCustomRetraction
              ? say('publication_remote_removal_custom_action')
              : activeRemoteRemoval?.state === 'failed'
                ? say('publication_remote_removal_retry_action', { platform: platformName })
                : say('publication_remote_removal_action', { platform: platformName })

    const menuGroups = useMemo<readonly (readonly MenuItem[])[]>(() => {
        const postGroup: MenuItem[] = []
        if (actions.canEditInMenu) {
            postGroup.push({
                id: 'edit-post',
                label: t('compose_edit'),
                icon: 'pen',
                onPress: () => {
                    router.push(`/compose?postId=${encodeURIComponent(item.postId)}`)
                },
            })
        }
        if (actions.canDuplicatePost) {
            postGroup.push({
                id: 'duplicate-post',
                label: say('post_duplicate_as_draft'),
                icon: 'copy',
                onPress: () => void doDuplicatePost(),
            })
        }
        if (actions.canShareForReview) {
            postGroup.push({
                id: 'share-review',
                label: say('approval_share_for_review'),
                icon: 'share',
                onPress: () => {
                    router.push(
                        `/publication-review-links?publicationId=${encodeURIComponent(item.id)}&postId=${encodeURIComponent(item.postId)}`
                    )
                },
            })
        }

        const channelGroup: MenuItem[] = []
        if (actions.canCopyTitle && headlineBlock !== null) {
            channelGroup.push({
                id: 'copy-title',
                label: t('pub_copy_title'),
                icon: 'copy',
                onPress: () => void copyBlock(headlineBlock),
            })
        }
        if (actions.canMarkPublishedInMenu) {
            channelGroup.push({
                id: 'mark-published',
                label: t('pub_mark_published'),
                icon: 'check',
                onPress: () => setHandedOver(true),
            })
        }
        if (actions.canDuplicateDraft) {
            channelGroup.push({
                id: 'duplicate-draft',
                label: say('queue_duplicate_draft'),
                icon: 'copy',
                onPress: () => void doDuplicateDraft(),
            })
        }
        if (actions.canSubmitForApproval) {
            channelGroup.push({
                id: 'submit-approval',
                label: say('assistant_action_submit_for_approval'),
                icon: 'check',
                onPress: () => {
                    setRescheduleOpen(false)
                    setMoveOpen(false)
                    setApprovalCivil(initialCivil(null, projectTimeZone))
                    setApprovalOpen(true)
                },
            })
        }
        if (actions.canMoveChannel) {
            channelGroup.push({
                id: 'move-channel',
                label: say('publication_move_action'),
                icon: 'repeat',
                onPress: () => {
                    setRescheduleOpen(false)
                    setApprovalOpen(false)
                    setCadence(null)
                    setMoveOpen(true)
                },
            })
        }
        if (actions.canRemoteEdit) {
            channelGroup.push({
                id: 'edit-remote',
                label: say('publication_edit_action', { platform: platformName }),
                icon: 'pen',
                onPress: () => {
                    router.push(
                        `/publication-edit?publicationId=${encodeURIComponent(item.id)}&platform=${encodeURIComponent(platformName)}&channel=${encodeURIComponent(channelLabel)}&thread=${isThread ? '1' : '0'}`
                    )
                },
            })
        } else if (actions.editRefusal !== null) {
            channelGroup.push({
                id: 'edit-remote',
                label: say(actions.editRefusal, { platform: platformName }),
                icon: 'pen',
                disabled: true,
            })
        }
        if (actions.canRemotePin) {
            channelGroup.push({
                id: 'pin-remote',
                label: actions.remotePinned
                    ? say('publication_pin_unpin_action', { platform: platformName })
                    : say('publication_pin_action', { platform: platformName }),
                icon: 'pin',
                onPress: askTogglePin,
            })
        } else if (actions.pinRefusal !== null) {
            channelGroup.push({
                id: 'pin-remote',
                label: pinFailureMessage(say, actions.pinRefusal),
                icon: 'pin',
                disabled: true,
            })
        }

        const destructiveGroup: MenuItem[] = []
        if (actions.canCancelPublication) {
            destructiveGroup.push({
                id: 'cancel-publication',
                label: say('publication_cancel_submit'),
                icon: 'close',
                destructive: true,
                onPress: askCancelPublication,
            })
        }
        if (actions.canCancelAllScheduled) {
            destructiveGroup.push({
                id: 'cancel-all',
                label: say('post_cancel_all'),
                icon: 'close',
                destructive: true,
                onPress: askCancelAllScheduled,
            })
        }
        if (actions.canDeleteDraft) {
            destructiveGroup.push({
                id: 'delete-draft',
                label: say('queue_delete_draft_submit'),
                icon: 'trash',
                destructive: true,
                onPress: askDeleteDraft,
            })
        }
        if (actions.canRemoteRemove) {
            destructiveGroup.push({
                id: 'remove-remote',
                label: removeMenuLabel,
                icon: 'trash',
                destructive: true,
                onPress: askRemoveRemote,
            })
        }
        if (actions.canDeletePost) {
            destructiveGroup.push({
                id: 'delete-post',
                label: say('post_move_to_trash'),
                icon: 'trash',
                destructive: true,
                onPress: askDeletePost,
            })
        }

        return [postGroup, channelGroup, destructiveGroup].filter(group => group.length > 0)
    }, [
        actions,
        channelLabel,
        headlineBlock,
        isThread,
        item.id,
        item.postId,
        platformName,
        projectTimeZone,
        removeMenuLabel,
        router,
        say,
        t,
    ])

    const asking =
        publishConfirmOpen || cadence !== null || rescheduleOpen || approvalOpen || moveOpen
    const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
    // A question opens at the end of the page, which has to come into view.
    const toEnd = useRef(false)
    useEffect(() => {
        toEnd.current = asking
    }, [asking])

    function closeQuestion(): void {
        if (cadence !== null) setCadence(null)
        else if (publishConfirmOpen) setPublishConfirmOpen(false)
        else if (rescheduleOpen) setRescheduleOpen(false)
        else if (approvalOpen) setApprovalOpen(false)
        else setMoveOpen(false)
    }

    // Going back closes the open question first, then asks for what was typed. Anything else that
    // takes the page away, such as signing out, is not held.
    usePreventRemove(
        leaving === null && (asking || unsaved || busy !== null),
        ({ data: { action } }) => {
            const go = () => leaveBy(() => navigation.dispatch(action))
            if (!['GO_BACK', 'POP'].includes(action.type)) go()
            else if (busyRef.current) return
            else if (asking) closeQuestion()
            else leaveTyped(go)
        }
    )

    // Back from the composer or another page, the post shows what changed there.
    const seen = useRef(false)
    useFocusEffect(
        useCallback(() => {
            if (seen.current) void loadEditor(false)
            seen.current = true
        }, [loadEditor])
    )

    const platformReviewActions = platformReviewQuery.data ?? []

    const hasNotes =
        failedReason !== null ||
        needsReviewRow ||
        activeDeliveryMode === 'manual' ||
        (pinQuery.data?.pinned === true && liveOnPlatform) ||
        remoteRemovalLine !== null ||
        approvalRequest !== null ||
        (activeState === 'draft' && editor?.movement?.requestedScheduledAt != null)
    const stateColor =
        failedReason !== null
            ? theme.danger
            : activeState === 'published'
              ? theme.published
              : theme.muted

    return (
        <View style={{ flex: 1, backgroundColor: theme.background, paddingTop: insets.top }}>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    disabled={busy !== null}
                    onPress={onClose}
                    hitSlop={4}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon
                        name={rtl ? 'chevronRight' : 'chevronLeft'}
                        color={theme.ink}
                        size={24}
                    />
                </Pressable>
                <View style={{ flex: 1, gap: 1 }}>
                    <Text
                        accessibilityRole="header"
                        numberOfLines={1}
                        style={{
                            // As wide as its words: in the other direction it still starts the row.
                            alignSelf: 'flex-start',
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 17,
                            ...contentTextStyle(postTitle),
                        }}>
                        {postTitle}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
                        {activeState === 'published' ? (
                            <SolarIcon name="check" color={stateColor} size={14} />
                        ) : null}
                        <Text
                            numberOfLines={1}
                            style={{
                                flexShrink: 1,
                                color: stateColor,
                                fontFamily: fontFor(500, locale),
                                fontSize: 13,
                            }}>
                            {late
                                ? say('post_late_label')
                                : failedReason !== null
                                  ? t(stateKey)
                                  : stateLineText}
                        </Text>
                    </View>
                </View>
                {menuGroups.length > 0 ? (
                    <Menu
                        label={t('pub_more_actions')}
                        groups={menuGroups}
                        disabled={busy !== null}
                        style={{
                            width: 48,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: busy !== null ? 0.45 : 1,
                        }}>
                        <SolarIcon name="dots" color={theme.ink} size={22} />
                    </Menu>
                ) : null}
            </View>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <ScrollView
                    ref={scroll}
                    style={{ flex: 1 }}
                    keyboardShouldPersistTaps="handled"
                    onContentSizeChange={() => {
                        if (!toEnd.current) return
                        toEnd.current = false
                        scroll.current?.scrollToEnd({ animated: true })
                    }}
                    contentContainerStyle={{
                        paddingHorizontal: 16,
                        paddingTop: 4,
                        paddingBottom: 24,
                        gap: 16,
                    }}>
                    {siblings.length < 2 ? null : (
                        <ChannelTabs
                            inset={16}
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
                                leaveTyped(() => onShow(id))
                            }}
                        />
                    )}

                    <View style={{ gap: 2, ...(hasNotes ? {} : { display: 'none' }) }}>
                        {failedReason !== null ? (
                            <Text
                                style={{
                                    color: theme.danger,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 14,
                                }}>
                                {failedReason}
                            </Text>
                        ) : needsReviewRow ? (
                            <Text
                                style={{
                                    color: theme.attention,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 14,
                                }}>
                                {t('review_required')}
                            </Text>
                        ) : null}
                        {activeDeliveryMode === 'manual' && failedReason === null ? (
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                }}>
                                {t('pub_delivery_manual')}
                            </Text>
                        ) : null}
                        {approvalRequest === null ? null : (
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                }}>
                                {[
                                    `${t('approval_proposed_for')} ${formatScheduledDateTime(locale, approvalRequest.proposedScheduledAt, projectTimeZone)}`,
                                    ...(approvalTimePassed(approvalRequest.proposedScheduledAt)
                                        ? [t('approval_time_passed')]
                                        : []),
                                    ...(approvalRequest.requestedByName
                                        ? [
                                              say('approval_requests_asked_by_label', {
                                                  name: actedBy(
                                                      say,
                                                      approvalRequest.requestedByName,
                                                      approvalRequest.requestedVia
                                                  ),
                                              }),
                                          ]
                                        : []),
                                ].join('\n')}
                            </Text>
                        )}
                        {pinQuery.data?.pinned === true && liveOnPlatform ? (
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                }}>
                                {say('publication_pin_pinned', { platform: platformName })}
                            </Text>
                        ) : null}
                        {remoteRemovalLine !== null ? (
                            <Text
                                style={{
                                    color:
                                        activeRemoteRemoval?.state === 'failed'
                                            ? theme.danger
                                            : activeRemoteRemoval?.state === 'ambiguous'
                                              ? theme.attention
                                              : theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                }}>
                                {remoteRemovalLine}
                            </Text>
                        ) : null}
                        {activeState === 'draft' &&
                        editor?.movement?.requestedScheduledAt != null ? (
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                }}>
                                {say('publication_move_requested', {
                                    time: formatScheduledDateTime(
                                        locale,
                                        editor.movement.requestedScheduledAt,
                                        projectTimeZone
                                    ),
                                })}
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
                            {formatList(locale, tagNames)}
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
                                    ...contentTextStyle(activeExternalUrl),
                                }}>
                                {activeExternalUrl}
                            </Text>
                        </Pressable>
                    ) : activeExternalUrl !== null && activeExternalUrl.length > 0 ? (
                        <Text
                            numberOfLines={2}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                                ...contentTextStyle(activeExternalUrl),
                            }}>
                            {activeExternalUrl}
                        </Text>
                    ) : null}

                    {editor !== null && preview !== null ? <PostPreview {...preview} /> : null}
                    {editor !== null &&
                    projectId !== null &&
                    activeState === 'published' &&
                    traits.provider !== null ? (
                        <PostResults
                            key={editor.publication.id}
                            projectId={projectId}
                            channelId={editor.channel.id}
                            publicationId={editor.publication.id}
                            provider={traits.provider.id}
                            // The network knows a post published by hand under no name Postdot has.
                            canRefresh={canWriteRole && activeDeliveryMode === 'automatic'}
                        />
                    ) : null}

                    {actions.retryPinRead ? <LoadError query={pinQuery} /> : null}
                    {activeState === 'draft' && requestsQuery.error !== null ? (
                        <ErrorBanner
                            message={t('approvals_load_failed')}
                            onRetry={() => void requestsQuery.refresh()}
                        />
                    ) : null}
                    {actionError !== null ? <ErrorBanner message={actionError} /> : null}
                    {listRefreshFailed ? (
                        <ErrorBanner message={t('pub_list_refresh_failed')} />
                    ) : null}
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
                                loadState === 'timeout'
                                    ? t('request_timeout')
                                    : t('pub_detail_load_failed')
                            }
                            onRetry={() => void loadEditor()}
                        />
                    ) : null}

                    {actions.canReconcileAmbiguous ? (
                        <AmbiguousOutcomePanel
                            busy={busy === 'reconcile'}
                            error={null}
                            threadMessage={uncertainThread}
                            onResolve={doReconcile}
                            onDirtyChange={setUnsavedReconcile}
                        />
                    ) : null}

                    {actions.canWrite && platformReviewActions.length > 0 ? (
                        <UncertainPlatformActionsPanel
                            actions={platformReviewActions}
                            externalUrl={externalUrl}
                            busy={busy === 'platformReview'}
                            error={null}
                            onResolve={doResolvePlatformAction}
                        />
                    ) : null}

                    {handedOver && actions.primary === 'mark_published' ? (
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
                    {actions.primary === 'mark_published' ? (
                        <TextField
                            label={t('pub_published_url_label')}
                            value={publishedUrl}
                            onChangeText={value => {
                                setPublishedUrl(value)
                                setUrlInvalid(false)
                                if (actionError === t('pub_url_invalid')) {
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

                    {publishConfirmOpen && actions.needsMarkConfirm ? (
                        <View style={{ gap: 8 }}>
                            <ConfirmSubject
                                title={channelName}
                                detail={
                                    activeScheduledAt !== null
                                        ? `${t('pub_scheduled_for')} ${formatScheduledDateTime(locale, activeScheduledAt, projectTimeZone)}`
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

                    {actions.canWrite &&
                    item.reviewState !== 'compatible' &&
                    activeDeliveryMode === 'manual' &&
                    activeState === 'scheduled' ? (
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                            }}>
                            {t('pub_review_required_note')}
                        </Text>
                    ) : null}

                    {cadence?.kind === 'retry' ? (
                        <CadenceConfirm
                            warnings={cadence.conflict.warnings}
                            busy={busy !== null}
                            onConfirm={() => void doRetry(cadence.conflict.confirmation)}
                            onCancel={() => setCadence(null)}
                        />
                    ) : null}

                    {(actions.primary === 'reschedule' || late) && rescheduleOpen ? (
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

                    {approvalOpen && actions.canSubmitForApproval ? (
                        <SubmitApprovalPanel
                            channelName={channelName}
                            civil={approvalCivil}
                            onChangeCivil={setApprovalCivil}
                            busy={busy === 'approval'}
                            projectTimeZone={projectTimeZone}
                            onSubmit={doSubmitApproval}
                            onCancel={() => setApprovalOpen(false)}
                        />
                    ) : null}

                    {moveOpen && actions.canMoveChannel ? (
                        <MoveChannelPanel
                            targets={moveTargets}
                            initialMode={activeDeliveryMode}
                            busy={busy === 'move'}
                            cadenceConflict={cadence?.kind === 'move' ? cadence.conflict : null}
                            onMove={doMoveChannel}
                            onDismissCadence={() => setCadence(null)}
                            onCancel={() => {
                                setCadence(null)
                                setMoveOpen(false)
                            }}
                        />
                    ) : null}

                    {/* A question opens at the end of the page: these step aside, and keep what was typed. */}
                    <View style={asking || editor === null ? { display: 'none' } : { gap: 20 }}>
                        {editor === null ? null : (
                            <>
                                <View
                                    style={{
                                        borderRadius: RADIUS,
                                        backgroundColor: theme.surface,
                                    }}>
                                    <PostAssignee
                                        postId={item.postId}
                                        assigneeUserId={item.assigneeUserId}
                                    />
                                    <PostCampaign postId={item.postId} />
                                    <PostHistory postId={item.postId} />
                                </View>
                                <RecurrencePanel
                                    publication={editor.publication}
                                    onSaved={() => void refreshAfterAction(true)}
                                />
                                <FirstCommentPanel
                                    publicationId={item.id}
                                    onUnsaved={setUnsavedComment}
                                />
                                <PostComments postId={item.postId} />
                            </>
                        )}
                    </View>
                </ScrollView>
                <View
                    style={{
                        gap: 8,
                        paddingHorizontal: 16,
                        paddingTop: 10,
                        paddingBottom: (typing ? 0 : insets.bottom) + 10,
                        backgroundColor: theme.surface,
                    }}>
                    {asking || editor === null ? null : (
                        <PostCommentField
                            postId={item.postId}
                            publicationId={item.id}
                            onUnsent={setUnsent}
                            onSent={() => scroll.current?.scrollToEnd({ animated: true })}
                        />
                    )}
                    {approvalRequest === null || editor === null ? null : (
                        <ApprovalDecision
                            key={approvalRequest.id}
                            request={approvalRequest}
                            channelName={item.channelName}
                            subjectDetail={postTitle}
                            onDecided={() => void refreshAfterAction(true)}
                        />
                    )}
                    {actions.primary !== null ||
                    (bodyBlock !== null && approvalRequest === null) ? (
                        <ButtonGroup>
                            {late && actions.primary === 'retry' ? (
                                <ActionButton
                                    label={t('pub_reschedule')}
                                    icon="calendar"
                                    variant="secondary"
                                    disabled={busy !== null}
                                    onPress={() => {
                                        if (rescheduleOpen) setRescheduleOpen(false)
                                        else openReschedule()
                                    }}
                                    style={{ flex: 1 }}
                                />
                            ) : null}
                            {actions.primary === 'edit_post' ? (
                                <ActionButton
                                    label={t('compose_edit')}
                                    icon="pen"
                                    style={{ flex: 1 }}
                                    disabled={busy !== null}
                                    onPress={() => {
                                        router.push(
                                            `/compose?postId=${encodeURIComponent(item.postId)}`
                                        )
                                    }}
                                />
                            ) : actions.primary === 'reconnect' ? (
                                <ActionButton
                                    label={say('publication_reconnect_channel')}
                                    icon="plug"
                                    disabled={busy !== null}
                                    onPress={() => connectAgain(item.channelId)}
                                    style={{ flex: 1 }}
                                />
                            ) : actions.primary === 'retry' ? (
                                <ActionButton
                                    label={
                                        late
                                            ? say('composer_publish_now_label')
                                            : t('pub_retry_delivery')
                                    }
                                    icon="restart"
                                    loading={busy === 'retry'}
                                    disabled={busy !== null}
                                    onPress={() => void doRetry()}
                                    style={{ flex: 1 }}
                                />
                            ) : actions.primary === 'share_manual' ? (
                                <ActionButton
                                    label={say('manual_kit_share')}
                                    icon="share"
                                    loading={handing}
                                    disabled={busy !== null || handing || text === null}
                                    onPress={() => void handOver()}
                                    style={{ flex: 1 }}
                                />
                            ) : actions.primary === 'mark_published' ? (
                                publishConfirmOpen && actions.needsMarkConfirm ? (
                                    <>
                                        <ActionButton
                                            label={t('pub_mark_published')}
                                            icon="check"
                                            loading={busy === 'publish'}
                                            disabled={busy !== null}
                                            onPress={() => void doPublish()}
                                            style={{ flex: 1 }}
                                        />
                                        <ActionButton
                                            label={t('common_cancel')}
                                            variant="ghost"
                                            disabled={busy !== null}
                                            onPress={() => setPublishConfirmOpen(false)}
                                        />
                                    </>
                                ) : (
                                    <ActionButton
                                        label={t('pub_mark_published')}
                                        icon="check"
                                        loading={busy === 'publish'}
                                        disabled={busy !== null}
                                        onPress={() => {
                                            if (actions.needsMarkConfirm) {
                                                if (!publishedUrlRefused())
                                                    setPublishConfirmOpen(true)
                                            } else {
                                                void doPublish()
                                            }
                                        }}
                                        style={{ flex: 1 }}
                                    />
                                )
                            ) : actions.primary === 'confirm_planned' ? (
                                <ActionButton
                                    label={t('pub_confirm_schedule')}
                                    icon="check"
                                    loading={busy === 'confirm'}
                                    disabled={busy !== null}
                                    onPress={() => void doConfirmPlanned()}
                                    style={{ flex: 1 }}
                                />
                            ) : actions.primary === 'reschedule' ? (
                                <ActionButton
                                    label={t('pub_reschedule')}
                                    icon="calendar"
                                    disabled={busy !== null}
                                    onPress={() => {
                                        if (rescheduleOpen) setRescheduleOpen(false)
                                        else openReschedule()
                                    }}
                                    style={{ flex: 1 }}
                                />
                            ) : actions.primary === 'restore' ? (
                                <ActionButton
                                    label={say('publication_restore')}
                                    variant="secondary"
                                    icon="undoLeft"
                                    iconMirrored={rtl}
                                    loading={busy === 'restore'}
                                    disabled={busy !== null}
                                    onPress={() => void doRestore()}
                                    style={{ flex: 1 }}
                                />
                            ) : actions.primary === 'undo_publish' && !undoOffered ? (
                                <ActionButton
                                    label={t('pub_undo_publish')}
                                    variant="secondary"
                                    icon="undoLeft"
                                    iconMirrored={rtl}
                                    loading={busy === 'undo'}
                                    disabled={busy !== null}
                                    onPress={() => void doUndo()}
                                    style={{ flex: 1 }}
                                />
                            ) : null}
                            {bodyBlock === null ? null : actions.primary === null ||
                              (actions.primary === 'undo_publish' && undoOffered) ? (
                                <ActionButton
                                    label={t('pub_copy_text')}
                                    variant="secondary"
                                    icon={copied === 'body' ? 'check' : 'copy'}
                                    disabled={busy !== null}
                                    onPress={() => void copyBlock(bodyBlock)}
                                    style={{ flex: 1 }}
                                />
                            ) : (
                                <IconButton
                                    icon={copied === 'body' ? 'check' : 'copy'}
                                    label={t('pub_copy_text')}
                                    disabled={busy !== null}
                                    onPress={() => void copyBlock(bodyBlock)}
                                />
                            )}
                        </ButtonGroup>
                    ) : null}
                </View>
            </KeyboardAvoidingView>
        </View>
    )
}
