import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native'
import * as Haptics from 'expo-haptics'
import { Image, type ImageSource } from 'expo-image'
import { useFocusEffect } from 'expo-router'
import { memo, useCallback, useEffect, useMemo, useState } from 'react'
import { Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native'

import {
    approvalCardText,
    approvalInspectorTarget,
    approvalMediaCount,
    approvalThumbnail,
    approvalTimePassed,
    hasApprovalThumbnail,
} from '../components/approvals/approval-card'
import { ApprovalDecision } from '../components/approvals/ApprovalDecision'
import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { SolarIcon } from '../components/Icon'
import { cardThumbnailSource } from '../components/queue/publication-card'
import { ErrorBanner, LoadingRow, Screen, StateChip } from '../components/ui'
import { actedBy } from '../lib/activity'
import {
    isAuthenticationError,
    isTimeoutError,
    listApprovalRequests,
    channelImageUrl,
    listChannels,
    listPublicationsPage,
    type PendingApprovalRequest,
    type PublicationsPage,
} from '../lib/api'
import { formatScheduledDateTime } from '../lib/dates'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import type { QueuePublication } from '../lib/queue'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useOpenPublication } from '../lib/use-open-publication'
import { useCachedQuery } from '../lib/use-query'

interface ApprovalRow {
    readonly kind: 'approval'
    readonly key: string
    readonly request: PendingApprovalRequest
    readonly publication: QueuePublication | undefined
}

export function ApprovalsScreen() {
    const { locale, t, client, projectId, theme, connection, expireSession } = useApp()
    const openPost = useOpenPublication()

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

    const openInspector = useCallback((item: QueuePublication) => {
        openPost({ lead: item })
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
    const { say, t, projectId, theme, locale, projectTimeZone, connection } = useApp()
    const [imageFailed, setImageFailed] = useState(false)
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

    useEffect(() => {
        setImageFailed(false)
    }, [request.id, thumbnailUri])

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
    const proposedPassed = approvalTimePassed(request.proposedScheduledAt)
    const proposedText = `${t('approval_proposed_for')} ${formatScheduledDateTime(locale, request.proposedScheduledAt, projectTimeZone)}`
    const askedBy = request.requestedByName
        ? say('approval_requests_asked_by_label', {
              name: actedBy(say, request.requestedByName, request.requestedVia),
          })
        : null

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
                    ...(askedBy === null ? [] : [askedBy]),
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
                        {askedBy === null ? null : (
                            <Text
                                numberOfLines={2}
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                    ...contentTextStyle(askedBy),
                                }}>
                                {askedBy}
                            </Text>
                        )}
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
                                borderRadius: RADIUS,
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
                                        borderRadius: RADIUS,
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

            <ApprovalDecision
                key={request.id}
                request={request}
                channelName={channelName}
                subjectDetail={title ?? excerpt ?? undefined}
                onDecided={onDecided}
            />
        </View>
    )
})
