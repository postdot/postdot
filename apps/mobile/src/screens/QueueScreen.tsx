import { type LegendListRenderItemProps } from '@legendapp/list/react-native'
// cspell:ignore أيام آخر ديسمبر فاشل فاشلان فاشلات فاشلة فاشلتان مؤكد مؤكدان مؤكدات مجدولة مجدولتان مجدولات منشور منشورات منشوران يوم يومان يومًا
import { AnimatedLegendList } from '@legendapp/list/reanimated'
import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native'
import { LinearTransition } from 'react-native-reanimated'

import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { SolarIcon } from '../components/Icon'
import { IdeaCaptureSheet } from '../components/idea-capture-sheet'
import { ActionButton } from '../components/primitives/ActionButton'
import { hasCardThumbnail } from '../components/queue/publication-card'
import { PublicationCard } from '../components/queue/PublicationCard'
import { ComposerFab, FAB_CLEARANCE } from '../components/tabs/ComposerFab'
import { ErrorBanner, LoadingRow, Screen, TitleRow } from '../components/ui'
import {
    isAuthenticationError,
    isTimeoutError,
    channelImageUrl,
    listAllPublications,
    listChannels,
    listPublicationsPage,
    type PublicationsPage,
} from '../lib/api'
import { parseDateTimeLocal } from '../lib/date-time'
import { formatDay, formatLocaleNumber } from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import { agreedArabicLabel } from '../lib/plural'
import { isQueryCanceled, queryCache, queryKeys } from '../lib/query-cache'
import { dayKey, groupQueue, mergePage, tomorrowDayKey, type QueuePublication } from '../lib/queue'
import {
    flattenQueue,
    overviewCounts,
    queueFilterCounts,
    queueRowType,
    type QueueFilter,
    type QueueRow,
    type QueueSectionId,
} from '../lib/queue-feed'
import { useApp } from '../lib/state'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { PublicationSheet } from './PublicationSheet'

const sectionTitles: Record<QueueSectionId, MessageKey> = {
    attention: 'queue_attention',
    planned: 'state_planned',
    drafts: 'queue_no_date',
    published: 'queue_published',
}

const filterKeys: Record<Exclude<QueueFilter, 'all'>, MessageKey> = {
    scheduled: 'queue_filter_scheduled',
    planned: 'state_planned',
    drafts: 'queue_filter_drafts',
    attention: 'queue_attention',
}

const filterOrder: readonly QueueFilter[] = ['all', 'scheduled', 'planned', 'drafts', 'attention']

/**
 * The list closes a removed row's gap over 200 ms (M10). Module scope so
 * every render shares one transition instance.
 */
const ROW_CLOSE = LinearTransition.duration(200)

function filterLabel(value: QueueFilter, t: (key: MessageKey) => string): string {
    return value === 'all' ? t('queue_filter_all') : t(filterKeys[value])
}

/** Arabic scheduled/failed forms by CLDR category (Studio #514). */
const arabicScheduledForms = {
    zero: 'مجدولة',
    one: 'مجدولة',
    two: 'مجدولتان',
    few: 'مجدولات',
    many: 'مجدولة',
    other: 'مجدولة',
} as const

const arabicFailedForms = {
    zero: 'فاشلة',
    one: 'فاشلة',
    two: 'فاشلتان',
    few: 'فاشلات',
    many: 'فاشلة',
    other: 'فاشلة',
} as const

/**
 * One overview figure: a muted label and its count, opening the matching
 * queue filter. Right-to-left locales put the count first, where Arabic
 * grammar wants it ("4 scheduled").
 */
function OverviewFigure({
    label,
    count,
    danger = false,
    onPress,
}: {
    readonly label: string
    readonly count: number
    readonly danger?: boolean
    readonly onPress: () => void
}) {
    const { theme, locale, rtl } = useApp()
    const shownCount = formatLocaleNumber(locale, count)
    const countText = (
        <Text
            style={{
                color: danger ? theme.danger : theme.ink,
                fontFamily: fontFor(600, locale),
                fontSize: 14,
                fontVariant: ['tabular-nums'],
            }}>
            {shownCount}
        </Text>
    )
    const labelText = (
        <Text
            style={{
                color: theme.muted,
                fontFamily: fontFor(500, locale),
                fontSize: 12,
            }}>
            {label}
        </Text>
    )
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${label} ${shownCount}`}
            onPress={() => {
                if (process.env.EXPO_OS !== 'web') {
                    void Haptics.selectionAsync().catch(() => undefined)
                }
                onPress()
            }}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                minHeight: 44,
                paddingHorizontal: 4,
                opacity: pressed ? 0.7 : 1,
            })}>
            {rtl ? countText : labelText}
            {rtl ? labelText : countText}
        </Pressable>
    )
}

/**
 * One underline tab: the label, its plain count, and a 2 px rule under the
 * active one. Counts stay muted numbers rather than filled badges, so the
 * tab bar reads as one line of text instead of four capsules.
 */
function FilterTab({
    label,
    count,
    selected,
    onPress,
}: {
    readonly label: string
    readonly count: number
    readonly selected: boolean
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    const shownCount = formatLocaleNumber(locale, count)
    return (
        <Pressable
            accessibilityRole="tab"
            accessibilityLabel={count > 0 ? `${label} ${shownCount}` : label}
            accessibilityState={{ selected }}
            onPress={() => {
                if (process.env.EXPO_OS !== 'web') {
                    void Haptics.selectionAsync().catch(() => undefined)
                }
                onPress()
            }}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 5,
                minHeight: 48,
                paddingHorizontal: 14,
                opacity: pressed ? 0.7 : 1,
            })}>
            <Text
                style={{
                    color: selected ? theme.ink : theme.muted,
                    fontFamily: fontFor(selected ? 600 : 500, locale),
                    fontSize: 14,
                }}>
                {label}
            </Text>
            {count > 0 ? (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(500, locale),
                        fontSize: 13,
                        fontVariant: ['tabular-nums'],
                    }}>
                    {shownCount}
                </Text>
            ) : null}
            <View
                style={{
                    position: 'absolute',
                    start: 14,
                    end: 14,
                    bottom: 0,
                    height: 2,
                    backgroundColor: selected ? theme.ink : 'transparent',
                }}
            />
        </Pressable>
    )
}

export function QueueScreen() {
    const {
        t,
        client,
        projectId,
        theme,
        connection,
        locale,
        projectTimeZone,
        expireSession,
        pendingPublication,
        clearPendingPublication,
        deepLinkNotice,
        setDeepLinkNotice,
    } = useApp()
    const router = useRouter()
    const [loadingMore, setLoadingMore] = useState(false)
    const [loadMoreFailed, setLoadMoreFailed] = useState<'error' | 'timeout' | null>(null)
    const [selected, setSelected] = useState<QueuePublication | null>(null)
    const [filter, setFilter] = useState<QueueFilter>('all')
    const [ideaCaptureOpen, setIdeaCaptureOpen] = useState(false)
    // M10: the row playing its handled exit, and the sheet's summoning
    // origin for M11.
    const [exitingId, setExitingId] = useState<string | null>(null)
    const [sheetOriginY, setSheetOriginY] = useState<number | null>(null)
    const exitResolver = useRef<(() => void) | null>(null)
    const exitSafetyTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
    const exitRestoreTimer = useRef<ReturnType<typeof setTimeout> | null>(null)

    const loadPage = useCallback(
        async (signal: AbortSignal): Promise<PublicationsPage> => {
            if (client === null || projectId === null) return { publications: [], nextCursor: null }
            // The queue reads rows only, never the page summary.
            return listPublicationsPage(client, projectId, { signal, includeSummary: false })
        },
        [client, projectId]
    )
    const queue = useCachedQuery(
        projectId === null ? null : queryKeys.publications(projectId),
        loadPage
    )
    // Publication summaries carry no channel image, so the rows take the
    // channel's real profile picture from the channels list, shared with
    // the composer cache. A failed read only costs the initials fallback.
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
    const avatarByChannelId = useMemo(() => {
        const map = new Map(
            (channelList.data ?? []).map(channel => [
                channel.id,
                channelAvatarSource({
                    channelId: channel.id,
                    imageUrl: channelImageUrl(channel),
                    serverUrl: connection?.serverUrl ?? null,
                    credentials: connection?.credentials ?? null,
                }),
            ])
        )
        return map
    }, [channelList.data, connection])
    const { refresh, revalidate, mutate } = queue
    const page = queue.data ?? null
    const items = page === null ? null : page.publications
    const nextCursor = page === null ? null : page.nextCursor
    const error = queue.error === null ? null : isTimeoutError(queue.error) ? 'timeout' : 'error'
    const selectedItem =
        selected === null ? null : (items?.find(item => item.id === selected.id) ?? selected)

    useEffect(() => {
        if (isAuthenticationError(queue.error)) void expireSession()
    }, [queue.error, expireSession])

    // A deep link (push tap or incoming link) asks for one publication by
    // id. It usually sits in the loaded page; when it does not, one sweep
    // of the remaining pages finds it. Either way the request is consumed
    // once decided, and a miss lands on the calm notice above the list
    // instead of an error screen.
    const deepLinkAttempt = useRef<string | null>(null)
    useEffect(() => {
        if (pendingPublication === null || client === null || projectId === null) return
        if (projectId !== pendingPublication.projectId) return
        if (items === null) return
        const found = items.find(item => item.id === pendingPublication.publicationId)
        if (found !== undefined) {
            setSelected(found)
            clearPendingPublication()
            return
        }
        const requestKey = `${pendingPublication.projectId}:${pendingPublication.publicationId}`
        if (deepLinkAttempt.current === requestKey) return
        deepLinkAttempt.current = requestKey
        const controller = new AbortController()
        let decided = false
        void (async () => {
            try {
                const all = await listAllPublications(client, projectId, {
                    signal: controller.signal,
                })
                if (controller.signal.aborted) return
                const hit = all.find(item => item.id === pendingPublication.publicationId)
                if (hit !== undefined) setSelected(hit)
                else setDeepLinkNotice('deep_link_unavailable')
            } catch (caught) {
                if (controller.signal.aborted || isQueryCanceled(caught)) return
                if (isAuthenticationError(caught)) void expireSession()
                else setDeepLinkNotice('deep_link_unavailable')
            } finally {
                if (!controller.signal.aborted) {
                    decided = true
                    clearPendingPublication()
                }
            }
        })()
        return () => {
            controller.abort()
            if (!decided) deepLinkAttempt.current = null
        }
    }, [
        pendingPublication,
        client,
        projectId,
        items,
        clearPendingPublication,
        setDeepLinkNotice,
        expireSession,
    ])

    // A page-two read belongs to the screen and the project that asked for it.
    const loadMoreRequest = useRef<AbortController | null>(null)
    useEffect(() => {
        return () => {
            loadMoreRequest.current?.abort()
        }
    }, [client, projectId])

    const loadMore = useCallback(async () => {
        if (client === null || projectId === null) return
        const current = queue.data
        if (current === undefined || current.nextCursor === null) return
        loadMoreRequest.current?.abort()
        const controller = new AbortController()
        loadMoreRequest.current = controller
        const key = queryKeys.publications(projectId)
        // A mutation makes this page stale while it is in flight, so the read
        // stops instead of merging into an answer that moved on.
        const stopOnInvalidate = queryCache.subscribe(prefix => {
            if (prefix !== '' && key.startsWith(prefix)) controller.abort()
        })
        setLoadingMore(true)
        setLoadMoreFailed(null)
        try {
            const next = await listPublicationsPage(client, projectId, {
                cursor: current.nextCursor,
                signal: controller.signal,
                // The merged page keeps the first page's shape; the phone
                // never reads the summary, so the cursor page skips it.
                includeSummary: false,
            })
            if (controller.signal.aborted) return
            // Merge only into the page this request started from. A mutation,
            // a revalidation or a project switch owns the key now, and its
            // answer is newer than this one.
            if (queryCache.peek<PublicationsPage>(key) !== current) return
            if (!queryCache.isFresh(key)) return
            stopOnInvalidate()
            mutate(mergePage(current, next))
        } catch (caught) {
            if (controller.signal.aborted || isQueryCanceled(caught)) return
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setLoadMoreFailed(isTimeoutError(caught) ? 'timeout' : 'error')
        } finally {
            stopOnInvalidate()
            if (loadMoreRequest.current === controller) loadMoreRequest.current = null
            setLoadingMore(false)
        }
    }, [client, projectId, queue.data, mutate, expireSession])

    const groups = useMemo(
        () => (items === null ? null : groupQueue(items, Date.now(), projectTimeZone)),
        [items, projectTimeZone]
    )
    const counts = useMemo(
        () =>
            groups === null
                ? { all: 0, scheduled: 0, planned: 0, drafts: 0, attention: 0 }
                : queueFilterCounts(groups),
        [groups]
    )
    const rows = useMemo(
        () => (groups === null ? [] : flattenQueue(groups, filter)),
        [groups, filter]
    )
    const overview = useMemo(
        () => (groups === null ? { scheduled: 0, planned: 0, failed: 0 } : overviewCounts(groups)),
        [groups]
    )
    const showOverview = overview.scheduled > 0 || overview.planned > 0 || overview.failed > 0
    const isEmptyAll = groups !== null && counts.all === 0
    const isFilterEmpty = groups !== null && !isEmptyAll && rows.length === 0

    const openPublication = useCallback((item: QueuePublication, originY: number | null) => {
        setSelected(item)
        setSheetOriginY(originY)
    }, [])

    const closePublication = useCallback(() => {
        setSelected(null)
        setSheetOriginY(null)
    }, [])

    /** Resolves the pending exit wait; safe to call with none pending. */
    const handleExitComplete = useCallback(() => {
        if (exitSafetyTimer.current !== null) {
            clearTimeout(exitSafetyTimer.current)
            exitSafetyTimer.current = null
        }
        const resolve = exitResolver.current
        exitResolver.current = null
        resolve?.()
    }, [])

    /**
     * Waits for the exiting row's completion callback. The safety timer
     * keeps a lost callback (an unmounted row, an interrupted animation)
     * from stranding the action chain.
     */
    const waitForExit = useCallback(
        () =>
            new Promise<void>(resolve => {
                exitResolver.current = resolve
                exitSafetyTimer.current = setTimeout(() => {
                    exitSafetyTimer.current = null
                    exitResolver.current = null
                    resolve()
                }, 500)
            }),
        []
    )

    /**
     * M10: a cancelled publication leaves the list it came from. The
     * sheet closes first (the same instant close as before), the row
     * settles toward the trailing edge and fades while it is still in
     * the data, and only then does the action's list refresh drop the
     * row so the list closes the gap under its layout transition.
     */
    const handleHandled = useCallback(
        async (item: QueuePublication) => {
            closePublication()
            setExitingId(item.id)
            await waitForExit()
            // If the refresh does not drop the row (a failed
            // revalidate), the card comes back rather than stranding an
            // invisible row. Cleared early when the row does leave.
            exitRestoreTimer.current = setTimeout(() => setExitingId(null), 2000)
        },
        [closePublication, waitForExit]
    )

    // The row left the data: the exit served its purpose, clear it and
    // disarm the restore timer.
    useEffect(() => {
        if (exitingId === null) return
        const stillListed = rows.some(row => row.kind === 'item' && row.item.id === exitingId)
        if (stillListed) return
        if (exitRestoreTimer.current !== null) {
            clearTimeout(exitRestoreTimer.current)
            exitRestoreTimer.current = null
        }
        setExitingId(null)
    }, [rows, exitingId])

    useEffect(
        () => () => {
            if (exitSafetyTimer.current !== null) clearTimeout(exitSafetyTimer.current)
            if (exitRestoreTimer.current !== null) clearTimeout(exitRestoreTimer.current)
        },
        []
    )

    const renderRow = useCallback(
        ({ item: row }: LegendListRenderItemProps<QueueRow>) => {
            if (row.kind === 'header') {
                const nowDay = dayKey(Date.now(), projectTimeZone)
                const tomorrow = tomorrowDayKey(Date.now(), projectTimeZone)
                const parsed =
                    row.section === 'day'
                        ? parseDateTimeLocal(`${row.dayKey}T12:00`, projectTimeZone)
                        : null
                const heading =
                    row.section === 'day'
                        ? row.dayKey === nowDay
                            ? t('calendar_today')
                            : row.dayKey === tomorrow
                              ? t('queue_tomorrow')
                              : typeof parsed === 'number'
                                ? formatDay(locale, parsed, projectTimeZone)
                                : row.dayKey
                        : t(sectionTitles[row.section])
                return (
                    <Text
                        key={row.key}
                        accessibilityRole="header"
                        style={{
                            backgroundColor: theme.background,
                            color: theme.muted,
                            fontFamily: fontFor(600, locale),
                            fontSize: 12,
                            paddingHorizontal: 16,
                            paddingTop: 16,
                            paddingBottom: 8,
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: theme.border,
                        }}>
                        {heading}
                    </Text>
                )
            }
            return (
                <PublicationCard
                    item={row.item}
                    onPress={openPublication}
                    channelImageSource={avatarByChannelId.get(row.item.channelId) ?? null}
                    exiting={exitingId === row.item.id}
                    onExitComplete={handleExitComplete}
                />
            )
        },
        [
            theme.background,
            theme.muted,
            theme.border,
            t,
            openPublication,
            avatarByChannelId,
            projectTimeZone,
            locale,
            exitingId,
            handleExitComplete,
        ]
    )

    const renderEmpty = useCallback(() => {
        if (isEmptyAll) {
            return (
                <View
                    style={{
                        alignItems: 'center',
                        paddingVertical: 48,
                        paddingHorizontal: 24,
                        gap: 12,
                    }}>
                    <SolarIcon name="inbox" color={theme.muted} size={32} />
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 17,
                            textAlign: 'center',
                        }}>
                        {t('queue_empty_title')}
                    </Text>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            textAlign: 'center',
                        }}>
                        {t('queue_empty_description')}
                    </Text>
                    <ActionButton
                        label={t('queue_empty_cta')}
                        icon="pen"
                        onPress={() => router.push('/compose')}
                    />
                </View>
            )
        }
        if (isFilterEmpty) {
            return (
                <View
                    style={{
                        alignItems: 'center',
                        paddingVertical: 48,
                        paddingHorizontal: 24,
                        gap: 12,
                    }}>
                    <SolarIcon name="inbox" color={theme.muted} size={32} />
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 17,
                            textAlign: 'center',
                        }}>
                        {t('queue_filter_empty_title')}
                    </Text>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            textAlign: 'center',
                        }}>
                        {t('queue_filter_empty_description')}
                    </Text>
                    <ActionButton
                        label={t('queue_filter_all')}
                        variant="ghost"
                        onPress={() => setFilter('all')}
                    />
                </View>
            )
        }
        return null
    }, [isEmptyAll, isFilterEmpty, theme, t, router])

    const renderFooter = useCallback(() => {
        if (nextCursor === null && loadMoreFailed === null) return null
        return (
            <View style={{ paddingHorizontal: 16, paddingTop: 16, gap: 12 }}>
                {loadMoreFailed !== null ? (
                    <ErrorBanner
                        message={
                            loadMoreFailed === 'timeout'
                                ? t('request_timeout')
                                : t('queue_load_failed')
                        }
                        onRetry={() => void loadMore()}
                    />
                ) : null}
                {nextCursor !== null ? (
                    <ActionButton
                        label={loadingMore ? t('common_loading') : t('common_load_more')}
                        variant="secondary"
                        loading={loadingMore}
                        disabled={loadingMore}
                        onPress={() => void loadMore()}
                    />
                ) : null}
            </View>
        )
    }, [nextCursor, loadMoreFailed, loadingMore, t, loadMore])

    return (
        <Screen>
            <View style={{ flex: 1 }}>
                <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
                    <TitleRow
                        title={t('queue_title')}
                        action={
                            <Pressable
                                accessibilityRole="button"
                                accessibilityLabel={t('ideas_capture_label')}
                                hitSlop={8}
                                onPress={() => setIdeaCaptureOpen(true)}
                                style={{ padding: 4 }}>
                                <SolarIcon name="lightbulb" color={theme.ink} size={24} />
                            </Pressable>
                        }
                    />
                </View>
                {showOverview ? (
                    <View
                        accessibilityLabel={t('overview_summary_aria')}
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 20,
                            paddingHorizontal: 16,
                            paddingTop: 4,
                            paddingBottom: 2,
                        }}>
                        {overview.scheduled > 0 ? (
                            <OverviewFigure
                                label={
                                    locale === 'ar'
                                        ? agreedArabicLabel(
                                              overview.scheduled,
                                              arabicScheduledForms
                                          )
                                        : t('overview_status_scheduled')
                                }
                                count={overview.scheduled}
                                onPress={() => setFilter('scheduled')}
                            />
                        ) : null}
                        {overview.planned > 0 ? (
                            <OverviewFigure
                                label={t('state_planned')}
                                count={overview.planned}
                                onPress={() => setFilter('planned')}
                            />
                        ) : null}
                        {overview.failed > 0 ? (
                            <OverviewFigure
                                label={
                                    locale === 'ar'
                                        ? agreedArabicLabel(overview.failed, arabicFailedForms)
                                        : t('overview_status_failed')
                                }
                                count={overview.failed}
                                danger
                                onPress={() => setFilter('attention')}
                            />
                        ) : null}
                        <View style={{ flex: 1 }} />
                    </View>
                ) : null}
                <View
                    style={{
                        backgroundColor: theme.surface,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                    }}>
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={{ paddingHorizontal: 2 }}>
                        {filterOrder.map(value => (
                            <FilterTab
                                key={value}
                                label={filterLabel(value, t)}
                                count={counts[value]}
                                selected={filter === value}
                                onPress={() => setFilter(value)}
                            />
                        ))}
                    </ScrollView>
                </View>

                {deepLinkNotice !== null ? (
                    <View
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            marginHorizontal: 16,
                            marginTop: 12,
                            paddingHorizontal: 12,
                            paddingVertical: 10,
                            borderRadius: RADIUS_SM,
                            borderCurve: 'continuous',
                            backgroundColor: theme.recessed,
                        }}>
                        <Text
                            accessibilityLiveRegion="polite"
                            style={{
                                flex: 1,
                                color: theme.ink,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                                lineHeight: 19,
                            }}>
                            {t(deepLinkNotice)}
                        </Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={t('common_close')}
                            onPress={() => setDeepLinkNotice(null)}
                            hitSlop={8}
                            style={({ pressed }) => ({
                                minHeight: 36,
                                justifyContent: 'center',
                                paddingHorizontal: 8,
                                borderRadius: RADIUS_SM,
                                opacity: pressed ? 0.6 : 1,
                            })}>
                            <SolarIcon name="close" color={theme.muted} size={16} />
                        </Pressable>
                    </View>
                ) : null}

                {error !== null && items !== null ? (
                    <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
                        <ErrorBanner
                            message={
                                error === 'timeout' ? t('request_timeout') : t('queue_load_failed')
                            }
                            onRetry={() => void refresh()}
                        />
                    </View>
                ) : null}

                {items === null ? (
                    <View style={{ paddingHorizontal: 16, paddingTop: 24 }}>
                        {queue.isLoading ? (
                            <LoadingRow label={t('common_loading')} />
                        ) : error !== null ? (
                            <ErrorBanner
                                message={
                                    error === 'timeout'
                                        ? t('request_timeout')
                                        : t('queue_load_failed')
                                }
                                onRetry={() => void refresh()}
                            />
                        ) : (
                            <LoadingRow label={t('common_loading')} />
                        )}
                    </View>
                ) : (
                    // Recycled cells keep headers worded in the first-render
                    // locale; remount the list per locale.
                    <AnimatedLegendList
                        key={locale}
                        data={rows}
                        keyExtractor={(row: QueueRow) => row.key}
                        getItemType={(row: QueueRow) => queueRowType(row, hasCardThumbnail)}
                        recycleItems
                        estimatedItemSize={68}
                        renderItem={renderRow}
                        itemLayoutAnimation={ROW_CLOSE}
                        ListEmptyComponent={renderEmpty}
                        ListFooterComponent={renderFooter}
                        contentContainerStyle={{ paddingBottom: FAB_CLEARANCE }}
                        refreshControl={
                            <RefreshControl
                                refreshing={queue.isRefreshing}
                                onRefresh={() => void refresh()}
                                tintColor={theme.action}
                            />
                        }
                    />
                )}
            </View>

            <ComposerFab />

            <IdeaCaptureSheet visible={ideaCaptureOpen} onClose={() => setIdeaCaptureOpen(false)} />

            {selectedItem !== null ? (
                <PublicationSheet
                    key={selectedItem.id}
                    item={selectedItem}
                    onClose={closePublication}
                    onChanged={revalidate}
                    onHandled={handleHandled}
                    originY={sheetOriginY}
                />
            ) : null}
        </Screen>
    )
}
