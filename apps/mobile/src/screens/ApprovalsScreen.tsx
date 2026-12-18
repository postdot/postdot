import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native'
import * as Haptics from 'expo-haptics'
import { Image, type ImageSource } from 'expo-image'
import { useFocusEffect } from 'expo-router'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { ActivityIndicator, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'

import {
    approvalCanDecide,
    approvalCardText,
    approvalInspectorTarget,
    approvalMediaCount,
    approvalNewTimeSeed,
    approvalRequestedByCaller,
    approvalThumbnail,
    approvalTimePassed,
    hasApprovalThumbnail,
} from '../components/approvals/approval-card'
import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { TextField } from '../components/primitives/TextField'
import { cardThumbnailSource } from '../components/queue/publication-card'
import {
    CadenceConfirm,
    ConfirmSubject,
    DateTimePickerFields,
    ErrorBanner,
    LoadingRow,
    Screen,
    StateChip,
    TitleRow,
} from '../components/ui'
import {
    approveRequest,
    isAuthenticationError,
    isCadenceConflict,
    isInsufficientApiKeyError,
    isSelfApprovalForbidden,
    isTimeoutError,
    listApprovalRequests,
    channelImageUrl,
    listChannels,
    listPublicationsPage,
    MobileApiError,
    rejectRequest,
    type CadenceConflictError,
    type PendingApprovalRequest,
    type PublicationsPage,
} from '../lib/api'
import { hasDiscardableInput } from '../lib/compose-draft'
import {
    civilFromTimestamp,
    formatScheduledDateTime,
    scheduleErrorKey,
    timestampFromCivil,
    type CivilDateTime,
} from '../lib/dates'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import type { QueuePublication } from '../lib/queue'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { PublicationSheet } from './PublicationSheet'

interface ApprovalRow {
    readonly kind: 'approval'
    readonly key: string
    readonly request: PendingApprovalRequest
    readonly publication: QueuePublication | undefined
}

function successTick() {
    if (process.env.EXPO_OS !== 'web') {
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(
            () => undefined
        )
    }
}

export function ApprovalsScreen() {
    const { locale, t, client, projectId, theme, connection, expireSession } = useApp()
    const [inspecting, setInspecting] = useState<QueuePublication | null>(null)

    const loadRequests = useCallback(
        async (signal: AbortSignal): Promise<readonly PendingApprovalRequest[]> => {
            if (client === null || projectId === null) return []
            return listApprovalRequests(client, projectId, signal)
        },
        [client, projectId]
    )
    // The same keys the queue and the badge read: one answer per project,
    // shared by every screen that needs it.
    const loadPublications = useCallback(
        async (signal: AbortSignal): Promise<PublicationsPage> => {
            if (client === null || projectId === null) return { publications: [], nextCursor: null }
            return listPublicationsPage(client, projectId, { signal })
        },
        [client, projectId]
    )
    const approvals = useCachedQuery(
        projectId === null ? null : queryKeys.approvalRequests(projectId),
        loadRequests
    )
    const publicationList = useCachedQuery(
        projectId === null ? null : queryKeys.publications(projectId),
        loadPublications
    )
    const publications = useMemo(
        () =>
            new Map(
                (publicationList.data?.publications ?? []).map(item => [item.id, item] as const)
            ),
        [publicationList.data]
    )
    // Summaries carry no channel image: take each channel's real profile
    // picture from the shared channels list for the row avatars.
    const loadChannels = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listChannels(client, projectId, signal)
        },
        [client, projectId]
    )
    const channelList = useCachedQuery(
        projectId === null ? null : queryKeys.channels(projectId),
        loadChannels
    )
    const avatarByChannelId = useMemo(
        () =>
            new Map(
                (channelList.data ?? []).map(channel => [
                    channel.id,
                    channelAvatarSource({
                        channelId: channel.id,
                        imageUrl: channelImageUrl(channel),
                        serverUrl: connection?.serverUrl ?? null,
                        credentials: connection?.credentials ?? null,
                    }),
                ])
            ),
        [channelList.data, connection]
    )
    const failure = approvals.error !== null ? approvals.error : publicationList.error
    const error = failure === null ? null : isTimeoutError(failure) ? 'timeout' : 'error'
    const requests = approvals.data ?? null
    const refreshing = approvals.isRefreshing || publicationList.isRefreshing
    const refreshApprovals = approvals.refresh
    const refreshPublications = publicationList.refresh

    const refresh = useCallback(() => {
        void refreshApprovals()
        void refreshPublications()
    }, [refreshApprovals, refreshPublications])

    // Opening the Approvals tab revalidates against the freshness window,
    // so the list and the tab badge stay current without a manual pull.
    // A fresh cache entry still paints without a request.
    const revalidateApprovals = approvals.revalidate
    const revalidatePublications = publicationList.revalidate
    useFocusEffect(
        useCallback(() => {
            void revalidateApprovals()
            void revalidatePublications()
        }, [revalidateApprovals, revalidatePublications])
    )

    useEffect(() => {
        if (
            isAuthenticationError(approvals.error) ||
            isAuthenticationError(publicationList.error)
        ) {
            void expireSession()
        }
    }, [approvals.error, publicationList.error, expireSession])

    // A decision changes the queue, the calendar and the badge as well, so the
    // whole project scope goes stale and every reader asks again.
    const onDecided = useCallback(() => {
        if (projectId !== null) invalidateProjectQueries(projectId)
    }, [projectId])

    const rows = useMemo<readonly ApprovalRow[]>(
        () =>
            (requests ?? []).map(request => ({
                kind: 'approval',
                key: request.id,
                request,
                publication: publications.get(request.publicationId),
            })),
        [requests, publications]
    )

    const inspectItem = inspecting === null ? null : (publications.get(inspecting.id) ?? inspecting)
    const openInspector = useCallback((item: QueuePublication) => {
        setInspecting(item)
    }, [])

    const renderRow = useCallback(
        ({ item: row }: LegendListRenderItemProps<ApprovalRow>) => (
            <ApprovalCard
                key={row.request.id}
                request={row.request}
                publication={row.publication}
                channelImageSource={
                    row.publication === undefined
                        ? null
                        : (avatarByChannelId.get(row.publication.channelId) ?? null)
                }
                onDecided={onDecided}
                onInspect={openInspector}
            />
        ),
        [onDecided, openInspector, avatarByChannelId]
    )

    const renderHeader = useCallback(() => {
        return (
            <View style={{ gap: 12, paddingHorizontal: 16, paddingTop: 8, paddingBottom: 12 }}>
                <TitleRow title={t('approvals_title')} />
                {approvals.isLoading && !error ? <LoadingRow label={t('common_loading')} /> : null}
                {error ? (
                    <ErrorBanner
                        message={
                            error === 'timeout' ? t('request_timeout') : t('approvals_load_failed')
                        }
                        onRetry={refresh}
                    />
                ) : null}
            </View>
        )
    }, [t, approvals.isLoading, error, refresh])

    const renderEmpty = useCallback(() => {
        if (requests === null || requests.length > 0 || approvals.isLoading) return null
        return (
            <View
                style={{
                    alignItems: 'center',
                    paddingVertical: 48,
                    paddingHorizontal: 24,
                    gap: 12,
                }}>
                <SolarIcon name="check" color={theme.muted} size={32} />
                <Text
                    accessibilityRole="header"
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 17,
                        textAlign: 'center',
                    }}>
                    {t('approvals_caught_up_title')}
                </Text>
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        textAlign: 'center',
                    }}>
                    {t('approvals_caught_up_description')}
                </Text>
            </View>
        )
    }, [requests, approvals.isLoading, theme, t])

    return (
        <Screen>
            <View style={{ flex: 1 }}>
                <LegendList
                    data={rows}
                    keyExtractor={(row: ApprovalRow) => row.key}
                    getItemType={(row: ApprovalRow) =>
                        hasApprovalThumbnail(row.publication) ? 'media' : 'text'
                    }
                    estimatedItemSize={196}
                    renderItem={renderRow}
                    ListHeaderComponent={renderHeader}
                    ListEmptyComponent={renderEmpty}
                    contentContainerStyle={{ paddingBottom: 24 }}
                    refreshControl={
                        <RefreshControl
                            refreshing={refreshing}
                            onRefresh={refresh}
                            tintColor={theme.action}
                        />
                    }
                />
            </View>
            {inspectItem !== null ? (
                <PublicationSheet
                    key={inspectItem.id}
                    item={inspectItem}
                    onClose={() => setInspecting(null)}
                    onChanged={async () => await revalidatePublications()}
                />
            ) : null}
        </Screen>
    )
}

const ApprovalCard = memo(function ApprovalCard({
    request,
    publication,
    channelImageSource: avatarSource,
    onDecided,
    onInspect,
}: {
    readonly request: PendingApprovalRequest
    readonly publication: QueuePublication | undefined
    readonly channelImageSource: ImageSource | null
    readonly onDecided: () => void
    readonly onInspect: (item: QueuePublication) => void
}) {
    const { t, client, projectId, theme, locale, projectTimeZone, expireSession, connection } =
        useApp()
    const [note, setNote] = useState('')
    const [busy, setBusy] = useState(false)
    const [menuOpen, setMenuOpen] = useState(false)
    const [rejectOpen, setRejectOpen] = useState(false)
    const [noteDiscardOpen, setNoteDiscardOpen] = useState(false)
    const [message, setMessage] = useState<string | null>(null)
    const [failed, setFailed] = useState(false)
    const [selfForbidden, setSelfForbidden] = useState(false)
    const [capabilityBlocked, setCapabilityBlocked] = useState(false)
    const [imageFailed, setImageFailed] = useState(false)
    const [cadence, setCadence] = useState<{
        readonly conflict: CadenceConflictError
        readonly input: {
            readonly scheduledAt?: number
            readonly publishNow?: boolean
        }
    } | null>(null)
    const [civil, setCivil] = useState<CivilDateTime | null>(null)
    const [scheduleError, setScheduleError] = useState<string | null>(null)

    const { title, excerpt } = approvalCardText(publication)
    const thumbnail = approvalThumbnail(publication)
    const mediaCount = approvalMediaCount(publication)
    const thumbnailSource =
        publication !== undefined && connection !== null && projectId !== null
            ? cardThumbnailSource(
                  publication,
                  connection.serverUrl,
                  connection.credentials,
                  projectId
              )
            : null
    const thumbnailUri = thumbnailSource?.uri ?? null
    const showImage = thumbnailSource !== null && !imageFailed

    // LegendList recycles cards: a decision in flight, a typed note, or a
    // thumbnail failure from the previous request must never leak into the
    // next card that lands in this slot.
    useEffect(() => {
        setNote('')
        setBusy(false)
        setMenuOpen(false)
        setRejectOpen(false)
        setNoteDiscardOpen(false)
        setMessage(null)
        setFailed(false)
        setSelfForbidden(false)
        setCapabilityBlocked(false)
        setCadence(null)
        setCivil(null)
        setScheduleError(null)
    }, [request.id])
    useEffect(() => {
        setImageFailed(false)
    }, [request.id, thumbnailUri])

    async function performApprove(input: {
        readonly scheduledAt?: number
        readonly publishNow?: boolean
        readonly cadenceConfirmation?: string
    }): Promise<boolean> {
        if (client === null || projectId === null) return false
        setBusy(true)
        setFailed(false)
        setSelfForbidden(false)
        setCapabilityBlocked(false)
        setMessage(null)
        try {
            await approveRequest(client, projectId, request.publicationId, input)
            successTick()
            setMessage(t('approval_done_approved'))
            setCadence(null)
            setCivil(null)
            setScheduleError(null)
            setMenuOpen(false)
            onDecided()
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return false
            }
            if (isCadenceConflict(caught)) {
                setCadence({ conflict: caught, input })
                return false
            }
            if (caught instanceof MobileApiError && caught.code === 'invalid_time') {
                const nextHour = Math.ceil((Date.now() + 3_600_000) / 60_000) * 60_000
                setCivil(civilFromTimestamp(nextHour, projectTimeZone))
                setScheduleError(t('approval_time_invalid'))
                setMenuOpen(false)
                return false
            }
            if (isInsufficientApiKeyError(caught)) {
                setCapabilityBlocked(true)
                return false
            }
            if (isSelfApprovalForbidden(caught)) {
                setSelfForbidden(true)
                return false
            }
            setFailed(true)
            return false
        } finally {
            setBusy(false)
        }
    }

    async function decide(action: 'approve' | 'publishNow') {
        if (action === 'approve') {
            await performApprove({ scheduledAt: request.proposedScheduledAt })
            return
        }
        await performApprove({ publishNow: true })
    }

    async function submitReject() {
        if (client === null || projectId === null) return
        setBusy(true)
        setFailed(false)
        setSelfForbidden(false)
        setCapabilityBlocked(false)
        setMessage(null)
        try {
            await rejectRequest(client, projectId, request.publicationId, note)
            setMessage(t('approval_done_rejected'))
            setCivil(null)
            setScheduleError(null)
            setNoteDiscardOpen(false)
            setRejectOpen(false)
            setMenuOpen(false)
            onDecided()
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            if (isInsufficientApiKeyError(caught)) {
                setCapabilityBlocked(true)
                return
            }
            if (isSelfApprovalForbidden(caught)) {
                setSelfForbidden(true)
                return
            }
            setFailed(true)
        } finally {
            setBusy(false)
        }
    }

    function closeReject() {
        if (busy) return
        // A typed rejection note is worth asking about before it is lost:
        // Cancel first cancels an open question, then asks.
        if (noteDiscardOpen) {
            setNoteDiscardOpen(false)
            return
        }
        if (hasDiscardableInput(note)) {
            setNoteDiscardOpen(true)
            return
        }
        setRejectOpen(false)
        setFailed(false)
    }

    function discardNoteAndClose() {
        setNoteDiscardOpen(false)
        setNote('')
        setRejectOpen(false)
        setFailed(false)
    }

    function openReject() {
        setMenuOpen(false)
        setFailed(false)
        setCapabilityBlocked(false)
        setRejectOpen(true)
    }

    /**
     * Approving at a new time without waiting for the server to refuse the
     * proposed one: the picker opens on a time that can still be used.
     */
    function openNewTime() {
        setMenuOpen(false)
        setFailed(false)
        setCapabilityBlocked(false)
        setScheduleError(null)
        setCivil(
            civilFromTimestamp(approvalNewTimeSeed(request.proposedScheduledAt), projectTimeZone)
        )
    }

    async function scheduleWithNewTime() {
        if (civil === null) return
        const parsed = timestampFromCivil(civil, projectTimeZone)
        if (typeof parsed !== 'number') {
            setScheduleError(t(scheduleErrorKey(parsed)))
            return
        }
        if (parsed <= Date.now()) {
            setScheduleError(t('schedule_error_past'))
            return
        }
        setScheduleError(null)
        await performApprove({ scheduledAt: parsed })
    }

    async function confirmCadence() {
        if (cadence === null) return
        await performApprove({
            ...cadence.input,
            cadenceConfirmation: cadence.conflict.confirmation,
        })
    }

    function inspect() {
        const target = approvalInspectorTarget(publication)
        if (target === null) return
        if (process.env.EXPO_OS !== 'web') {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined)
        }
        onInspect(target)
    }

    const channelName = publication?.channelName ?? t('approval_requests_title')
    const headline = title ?? excerpt ?? t('approval_requests_title')
    const inspectLabelParts = [
        channelName,
        headline,
        ...(publication !== undefined ? [t('approval_view_publication')] : []),
    ]
    if (publication !== undefined && title !== null && excerpt !== null) {
        inspectLabelParts.splice(1, 0, excerpt)
    }

    // A proposed time that has gone by cannot be approved as it stands, so the
    // card says so and its first action leads to a time that can be used.
    const canDecide = approvalCanDecide(request)
    const proposedPassed = approvalTimePassed(request.proposedScheduledAt)
    const proposedText = `${t('approval_proposed_for')} ${formatScheduledDateTime(locale, request.proposedScheduledAt, projectTimeZone)}`
    const primaryLabel = proposedPassed
        ? t('approval_schedule_new_time')
        : t('approval_requests_approve')
    const subjectDetail = title ?? excerpt ?? undefined

    return (
        <View
            style={{
                backgroundColor: theme.surface,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.border,
                paddingHorizontal: 16,
                paddingVertical: 14,
                gap: 12,
            }}>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={[
                    ...inspectLabelParts,
                    proposedText,
                    ...(proposedPassed ? [t('approval_time_passed')] : []),
                ].join(', ')}
                accessibilityState={{ disabled: publication === undefined }}
                disabled={publication === undefined}
                onPress={inspect}
                style={({ pressed }) => ({
                    gap: 10,
                    opacity: pressed && publication !== undefined ? 0.88 : 1,
                })}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                    <ChannelAvatar
                        name={channelName}
                        imageSource={avatarSource}
                        profileId={publication?.channelProfileId}
                        size={40}
                        showBadge
                        backgroundColor={theme.recessed}
                        foregroundColor={theme.ink}
                    />
                    <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 15,
                                ...contentTextStyle(channelName),
                            }}>
                            {channelName}
                        </Text>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                ...contentTextStyle(proposedText),
                            }}>
                            {proposedText}
                        </Text>
                        {proposedPassed ? (
                            <StateChip label={t('approval_time_passed')} color={theme.attention} />
                        ) : null}
                    </View>
                </View>

                <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                    <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                        <Text
                            numberOfLines={2}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 16,
                                lineHeight: 21,
                                ...contentTextStyle(headline),
                            }}>
                            {headline}
                        </Text>
                        {title !== null && excerpt !== null ? (
                            <Text
                                numberOfLines={3}
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 14,
                                    lineHeight: 19,
                                    ...contentTextStyle(excerpt),
                                }}>
                                {excerpt}
                            </Text>
                        ) : null}
                        {thumbnail === null && mediaCount > 0 ? (
                            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                                <SolarIcon name="gallery" color={theme.muted} size={16} />
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                    }}>
                                    {`${t('media_label')} ${mediaCount}`}
                                </Text>
                            </View>
                        ) : null}
                    </View>

                    {thumbnail !== null ? (
                        <View
                            accessible
                            accessibilityLabel={`${t('media_label')} ${mediaCount}`}
                            style={{
                                width: 64,
                                height: 64,
                                borderRadius: RADIUS_SM,
                                borderCurve: 'continuous',
                                overflow: 'hidden',
                                backgroundColor: theme.recessed,
                                alignItems: 'center',
                                justifyContent: 'center',
                            }}>
                            {showImage ? (
                                <Image
                                    source={thumbnailSource}
                                    contentFit="cover"
                                    cachePolicy="memory-disk"
                                    onError={() => setImageFailed(true)}
                                    style={{ width: 64, height: 64 }}
                                />
                            ) : (
                                <SolarIcon name="gallery" color={theme.muted} size={28} />
                            )}
                            {thumbnail.extraCount > 0 ? (
                                <View
                                    style={{
                                        position: 'absolute',
                                        end: 6,
                                        bottom: 6,
                                        borderRadius: 3,
                                        backgroundColor: 'rgba(0, 0, 0, 0.62)',
                                        paddingHorizontal: 7,
                                        paddingVertical: 2,
                                    }}>
                                    <Text
                                        style={{
                                            color: '#ffffff',
                                            fontFamily: fontFor(600, locale),
                                            fontSize: 12,
                                        }}>
                                        {`+${thumbnail.extraCount}`}
                                    </Text>
                                </View>
                            ) : null}
                        </View>
                    ) : null}
                </View>
            </Pressable>

            {message !== null ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                    }}>
                    {message}
                </Text>
            ) : null}
            {failed && !rejectOpen ? <ErrorBanner message={t('approval_action_failed')} /> : null}
            {selfForbidden && !rejectOpen ? (
                <ErrorBanner message={t('approval_self_forbidden')} />
            ) : null}
            {capabilityBlocked && !rejectOpen ? (
                <ErrorBanner message={t('approval_missing_capability')} />
            ) : null}
            {cadence !== null ? (
                <CadenceConfirm
                    warnings={cadence.conflict.warnings}
                    busy={busy}
                    onConfirm={() => void confirmCadence()}
                    onCancel={() => setCadence(null)}
                />
            ) : null}
            {!canDecide ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {t(
                        approvalRequestedByCaller(request)
                            ? 'approval_self_forbidden'
                            : 'approval_waiting_hint'
                    )}
                </Text>
            ) : civil !== null ? (
                <View style={{ gap: 8 }}>
                    {scheduleError !== null ? <ErrorBanner message={scheduleError} /> : null}
                    <DateTimePickerFields civil={civil} onChange={setCivil} disabled={busy} />
                    <ActionButton
                        label={t('approval_requests_approve')}
                        icon="check"
                        loading={busy}
                        disabled={busy}
                        onPress={() => void scheduleWithNewTime()}
                    />
                    <ActionButton
                        label={t('approval_requests_reject')}
                        variant="secondary"
                        disabled={busy}
                        onPress={openReject}
                    />
                    <ActionButton
                        label={t('common_cancel')}
                        variant="ghost"
                        disabled={busy}
                        onPress={() => {
                            setCivil(null)
                            setScheduleError(null)
                        }}
                    />
                </View>
            ) : (
                <>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <ActionButton
                            label={primaryLabel}
                            icon="check"
                            loading={busy}
                            disabled={busy}
                            fontSize={15}
                            style={{ flex: 1.55, minHeight: 44, paddingHorizontal: 12 }}
                            onPress={() => {
                                if (proposedPassed) openNewTime()
                                else void decide('approve')
                            }}
                        />
                        <ActionButton
                            label={t('approval_requests_reject')}
                            variant="secondary"
                            disabled={busy}
                            style={{ flex: 0.9, minHeight: 44 }}
                            onPress={openReject}
                        />
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('approval_more_actions')}
                            accessibilityState={{ disabled: busy, expanded: menuOpen }}
                            disabled={busy}
                            hitSlop={6}
                            onPress={() => setMenuOpen(open => !open)}
                            style={({ pressed }) => ({
                                width: 40,
                                height: 40,
                                alignItems: 'center',
                                justifyContent: 'center',
                                borderRadius: RADIUS_SM,
                                borderWidth: 1,
                                borderColor: theme.border,
                                backgroundColor: theme.surface,
                                opacity: busy ? 0.45 : pressed ? 0.8 : 1,
                            })}>
                            <SolarIcon name="dots" color={theme.ink} size={20} />
                        </Pressable>
                    </View>
                    {menuOpen ? (
                        <View style={{ gap: 10 }}>
                            <ActionButton
                                label={t('approval_requests_publish_now')}
                                variant="secondary"
                                disabled={busy}
                                style={{ minHeight: 44 }}
                                onPress={() => void decide('publishNow')}
                            />
                            {proposedPassed ? null : (
                                <ActionButton
                                    label={t('approval_change_time')}
                                    variant="secondary"
                                    disabled={busy}
                                    style={{ minHeight: 44 }}
                                    onPress={openNewTime}
                                />
                            )}
                        </View>
                    ) : null}
                </>
            )}

            <BottomSheet
                visible={rejectOpen}
                onClose={closeReject}
                title={t('approval_reject_confirm')}
                canDismiss={() => {
                    // Drag, backdrop and Back pass here first: a typed note
                    // holds the sheet back and asks instead of vanishing.
                    if (busy) return false
                    if (noteDiscardOpen) return false
                    if (hasDiscardableInput(note)) {
                        setNoteDiscardOpen(true)
                        return false
                    }
                    return true
                }}
                onCloseRequest={() => {
                    if (noteDiscardOpen) {
                        setNoteDiscardOpen(false)
                        return true
                    }
                    return false
                }}
                scrollToEndOnOpen={noteDiscardOpen}>
                <ConfirmSubject title={channelName} detail={subjectDetail} />
                <TextField
                    label={t('approval_note_label')}
                    value={note}
                    onChangeText={setNote}
                    hint={t('approval_note_hint')}
                    editable={!busy}
                />
                {failed ? <ErrorBanner message={t('approval_action_failed')} /> : null}
                {selfForbidden ? <ErrorBanner message={t('approval_self_forbidden')} /> : null}
                {capabilityBlocked ? (
                    <ErrorBanner message={t('approval_missing_capability')} />
                ) : null}
                {noteDiscardOpen ? (
                    <View style={{ gap: 8 }}>
                        <ConfirmSubject
                            title={t('approval_discard_note_title')}
                            detail={t('approval_discard_note_detail')}
                        />
                        <View style={{ gap: 10 }}>
                            <ActionButton
                                label={t('common_keep_editing')}
                                variant="secondary"
                                onPress={() => setNoteDiscardOpen(false)}
                            />
                            <ActionButton
                                label={t('common_discard')}
                                variant="destructive"
                                onPress={discardNoteAndClose}
                            />
                        </View>
                    </View>
                ) : null}
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('approval_requests_reject')}
                    accessibilityState={{ disabled: busy }}
                    disabled={busy}
                    onPress={() => void submitReject()}
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        minHeight: 44,
                        justifyContent: 'center',
                        opacity: busy ? 0.5 : 1,
                    }}>
                    {busy ? <ActivityIndicator color={theme.danger} size="small" /> : null}
                    <Text
                        style={{
                            color: theme.danger,
                            fontFamily: fontFor(600, locale),
                            fontSize: 16,
                        }}>
                        {t('approval_requests_reject')}
                    </Text>
                </Pressable>
                <ActionButton
                    label={t('common_cancel')}
                    variant="ghost"
                    disabled={busy}
                    onPress={closeReject}
                />
            </BottomSheet>
        </View>
    )
})
