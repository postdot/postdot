import { type LegendListRenderItemProps } from '@legendapp/list/react-native'
// cspell:ignore أيام آخر ديسمبر فاشل فاشلان فاشلات فاشلة فاشلتان مؤكد مؤكدان مؤكدات مجدولة مجدولتان مجدولات منشور منشورات منشوران يوم يومان يومًا
import { AnimatedLegendList } from '@legendapp/list/reanimated'
import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    BackHandler,
    Pressable,
    RefreshControl,
    ScrollView,
    StyleSheet,
    Text,
    View,
} from 'react-native'
import { LinearTransition } from 'react-native-reanimated'

import { SolarIcon } from '../components/Icon'
import { PostRowItem } from '../components/PostRowItem'
import { ActionButton } from '../components/primitives/ActionButton'
import { Menu } from '../components/primitives/Menu'
import { PlanActions } from '../components/queue/PlanActions'
import { hasCardThumbnail } from '../components/queue/publication-card'
import { LIST_END } from '../components/tabs/list-end'
import { ErrorBanner, LoadingRow, Screen } from '../components/ui'
import {
    isAuthenticationError,
    isTimeoutError,
    listAllPublications,
    listChannels,
    listProjectMembers,
    listProjectTags,
    listPublicationsPage,
    type PublicationsPage,
} from '../lib/api'
import { parseDateTimeLocal } from '../lib/date-time'
import { formatDay, formatLocaleNumber } from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import { formatList } from '../lib/list-format'
import { readCampaigns } from '../lib/marketing'
import { selectionOf } from '../lib/plan-selection'
import type { PostRow } from '../lib/post-rows'
import { isQueryCanceled, queryCache, queryKeys } from '../lib/query-cache'
import { dayKey, groupQueue, mergePage, tomorrowDayKey, type QueuePublication } from '../lib/queue'
import {
    flattenQueue,
    flattenSortedQueue,
    queueFilterCounts,
    queueRowType,
    type QueueFilter,
    type QueueRow,
    type QueueSectionId,
} from '../lib/queue-feed'
import {
    applyClientQueueFilters,
    buildQueueFilterMenu,
    clearQueueRefinements,
    DEFAULT_QUEUE_FILTERS,
    hasQueueNarrowingFilters,
    hasQueueRefinements,
    queueFilterSummary,
    queueQueryScopeKey,
    queueServerParams,
    readQueueFilters,
    writeQueueFilters,
    type QueueFilterCatalog,
    type QueueFilterState,
} from '../lib/queue-filters'
import { useApp } from '../lib/state'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { PublicationSheet } from './PublicationSheet'

const sectionTitles: Record<QueueSectionId, MessageKey> = {
    attention: 'queue_attention',
    planned: 'state_planned',
    drafts: 'queue_no_date',
    published: 'queue_published',
    cancelled: 'publication_state_cancelled',
}

const filterKeys: Record<Exclude<QueueFilter, 'all'>, MessageKey> = {
    scheduled: 'queue_filter_scheduled',
    planned: 'state_planned',
    drafts: 'queue_filter_drafts',
    attention: 'queue_attention',
    published: 'queue_published',
    cancelled: 'publication_state_cancelled',
}

const filterOrder: readonly QueueFilter[] = [
    'all',
    'scheduled',
    'planned',
    'drafts',
    'attention',
    'published',
    'cancelled',
]

/**
 * The list closes a removed row's gap over 200 ms (M10). Module scope so
 * every render shares one transition instance.
 */
const ROW_CLOSE = LinearTransition.duration(200)

function filterLabel(value: QueueFilter, t: (key: MessageKey) => string): string {
    return value === 'all' ? t('queue_filter_all') : t(filterKeys[value])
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

export function QueueScreen({
    filter: initialFilter = 'all',
}: {
    readonly filter?: QueueFilter | undefined
}) {
    const {
        t,
        say,
        client,
        projectId,
        theme,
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
    const [filterState, setFilterState] = useState<QueueFilterState>(() =>
        readQueueFilters(projectId, initialFilter)
    )
    useEffect(() => {
        setFilterState(readQueueFilters(projectId, initialFilter))
    }, [projectId, initialFilter])
    const updateFilters = useCallback(
        (next: QueueFilterState) => {
            setFilterState(next)
            writeQueueFilters(projectId, next)
        },
        [projectId]
    )
    const filter = filterState.tab
    const setFilter = useCallback(
        (tab: QueueFilter) => {
            updateFilters({ ...filterState, tab })
        },
        [filterState, updateFilters]
    )
    // Where the sheet rises from.
    const [sheetOriginY, setSheetOriginY] = useState<number | null>(null)
    // The posts chosen for one action; null while nothing is being chosen.
    const [chosen, setChosen] = useState<ReadonlySet<string> | null>(null)
    const serverParams = useMemo(() => queueServerParams(filterState), [filterState])
    const scopeKey = useMemo(() => queueQueryScopeKey(filterState), [filterState])
    const queryKey = projectId === null ? null : queryKeys.publicationsFiltered(projectId, scopeKey)
    const loadPage = useCallback(
        async (signal: AbortSignal): Promise<PublicationsPage> => {
            if (client === null || projectId === null) return { publications: [], nextCursor: null }
            // The queue reads rows only, never the page summary.
            return listPublicationsPage(client, projectId, {
                ...serverParams,
                signal,
                includeSummary: false,
            })
        },
        [client, projectId, serverParams]
    )
    const queue = useCachedQuery(queryKey, loadPage)
    const { refresh, revalidate, mutate } = queue
    // Keep the previous page on screen while a new filter loads so the list never blinks to a spinner.
    const [keptPage, setKeptPage] = useState<{
        readonly projectId: string
        readonly page: PublicationsPage
    } | null>(null)
    useEffect(() => {
        if (projectId !== null && queue.data !== undefined) {
            setKeptPage({ projectId, page: queue.data })
        }
    }, [projectId, queue.data])
    const page =
        queue.data ?? (keptPage !== null && keptPage.projectId === projectId ? keptPage.page : null)
    const filterUpdating = queue.isLoading && page !== null
    const rawItems = page === null ? null : page.publications
    const items = useMemo(
        () => (rawItems === null ? null : applyClientQueueFilters(rawItems, filterState)),
        [rawItems, filterState]
    )
    const nextCursor = page === null ? null : page.nextCursor
    const error = queue.error === null ? null : isTimeoutError(queue.error) ? 'timeout' : 'error'
    const selectedItem =
        selected === null ? null : (items?.find(item => item.id === selected.id) ?? selected)

    const loadChannels = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listChannels(client, projectId, signal)
        },
        [client, projectId]
    )
    const channelQuery = useCachedQuery(
        projectId === null ? null : queryKeys.channels(projectId),
        loadChannels
    )
    const loadTags = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listProjectTags(client, projectId, signal)
        },
        [client, projectId]
    )
    const tagsQuery = useCachedQuery(
        projectId === null ? null : queryKeys.projectTags(projectId),
        loadTags
    )
    const loadCampaigns = useCallback(async () => {
        if (client === null || projectId === null) return null
        return readCampaigns(client, projectId)
    }, [client, projectId])
    const campaignsQuery = useCachedQuery(
        projectId === null ? null : queryKeys.campaigns(projectId),
        loadCampaigns
    )
    const loadMembers = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            return listProjectMembers(client, projectId, signal)
        },
        [client, projectId]
    )
    const membersQuery = useCachedQuery(
        projectId === null ? null : queryKeys.people(projectId),
        loadMembers
    )
    const catalog = useMemo<QueueFilterCatalog>(
        () => ({
            channels: (channelQuery.data ?? []).map(ch => ({ id: ch.id, name: ch.name })),
            tags: (tagsQuery.data ?? []).map(tag => ({ id: tag.id, name: tag.name })),
            campaigns:
                campaignsQuery.data === undefined || campaignsQuery.data === null
                    ? null
                    : campaignsQuery.data.map(campaign => ({
                          id: campaign.id,
                          name: campaign.name,
                      })),
            teamProject: (membersQuery.data?.length ?? 0) > 1,
        }),
        [channelQuery.data, tagsQuery.data, campaignsQuery.data, membersQuery.data]
    )
    const filterMenuGroups = useMemo(
        () =>
            buildQueueFilterMenu({
                state: filterState,
                catalog,
                locale,
                say,
                onChange: updateFilters,
            }),
        [filterState, catalog, locale, say, updateFilters]
    )
    const filterSummary = useMemo(
        () => queueFilterSummary(filterState, catalog, locale, say),
        [filterState, catalog, locale, say]
    )
    const refinementsActive = hasQueueRefinements(filterState)
    const narrowingActive = hasQueueNarrowingFilters(filterState)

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
        if (client === null || projectId === null || queryKey === null) return
        const current = queue.data
        if (current === undefined || current.nextCursor === null) return
        loadMoreRequest.current?.abort()
        const controller = new AbortController()
        loadMoreRequest.current = controller
        const key = queryKey
        // A mutation makes this page stale while it is in flight, so the read
        // stops instead of merging into an answer that moved on.
        const stopOnInvalidate = queryCache.subscribe(prefix => {
            if (prefix !== '' && key.startsWith(prefix)) controller.abort()
        })
        setLoadingMore(true)
        setLoadMoreFailed(null)
        try {
            const next = await listPublicationsPage(client, projectId, {
                ...serverParams,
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
    }, [client, projectId, queryKey, serverParams, queue.data, mutate, expireSession])

    const groups = useMemo(
        () => (items === null ? null : groupQueue(items, Date.now(), projectTimeZone)),
        [items, projectTimeZone]
    )
    const counts = useMemo(
        () =>
            groups === null
                ? {
                      all: 0,
                      scheduled: 0,
                      planned: 0,
                      drafts: 0,
                      attention: 0,
                      published: 0,
                      cancelled: 0,
                  }
                : queueFilterCounts(groups, filterState.view),
        [groups, filterState.view]
    )
    const rows = useMemo(() => {
        if (groups === null || items === null) return []
        return filterState.sort === 'queue'
            ? flattenQueue(groups, filter, filterState.view)
            : flattenSortedQueue(items, filter, filterState.view, Date.now())
    }, [groups, items, filter, filterState.sort, filterState.view])
    const isEmptyAll =
        groups !== null && counts.all === 0 && filter !== 'cancelled' && !narrowingActive
    const isFilterEmpty = groups !== null && !isEmptyAll && rows.length === 0

    // As in Studio, this tab appears only when there is something to find in it.
    const shownFilters = filterOrder.filter(
        value => value !== 'cancelled' || counts.cancelled > 0 || filter === 'cancelled'
    )

    const choosing = chosen !== null
    const toggleChosen = useCallback((row: PostRow) => {
        setChosen(current => {
            const next = new Set(current)
            if (!next.delete(row.postId)) next.add(row.postId)
            return next
        })
    }, [])
    const openPost = useCallback(
        (row: PostRow, originY: number) => {
            if (choosing) {
                toggleChosen(row)
                return
            }
            setSelected(row.lead)
            setSheetOriginY(originY)
        },
        [choosing, toggleChosen]
    )
    const shownPostIds = useMemo(
        () => [...new Set(rows.flatMap(row => (row.kind === 'post' ? [row.post.postId] : [])))],
        [rows]
    )
    const selection = useMemo(() => selectionOf(items ?? [], chosen ?? new Set()), [items, chosen])
    const allChosen = shownPostIds.length > 0 && shownPostIds.every(id => chosen?.has(id))
    const stopChoosing = useCallback(() => setChosen(null), [])
    // Back leaves the choice before it leaves the page.
    useEffect(() => {
        if (!choosing) return
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            setChosen(null)
            return true
        })
        return () => subscription.remove()
    }, [choosing])

    const closePublication = useCallback(() => {
        setSelected(null)
        setSheetOriginY(null)
    }, [])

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
                <PostRowItem
                    row={row.post}
                    onPress={openPost}
                    onLongPress={toggleChosen}
                    chosen={chosen?.has(row.post.postId)}
                    waiting={row.section === 'attention'}
                    clockOnly={row.section === 'day' && filterState.sort === 'queue'}
                    showChannelName={filterState.view === 'channels'}
                />
            )
        },
        [
            theme.background,
            theme.muted,
            theme.border,
            t,
            openPost,
            toggleChosen,
            chosen,
            projectTimeZone,
            locale,
            filterState.sort,
            filterState.view,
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
            const title =
                !narrowingActive && filter === 'published'
                    ? say('queue_no_published_title')
                    : t('queue_filter_empty_title')
            const description =
                narrowingActive && filterSummary !== null
                    ? filterSummary
                    : !narrowingActive && filter === 'published'
                      ? say('queue_no_published_description')
                      : t('queue_filter_empty_description')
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
                        {title}
                    </Text>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            textAlign: 'center',
                        }}>
                        {description}
                    </Text>
                    <ActionButton
                        label={narrowingActive ? say('filter_clear_all') : t('queue_filter_all')}
                        variant="ghost"
                        onPress={() => updateFilters(DEFAULT_QUEUE_FILTERS)}
                    />
                </View>
            )
        }
        return null
    }, [
        isEmptyAll,
        isFilterEmpty,
        narrowingActive,
        filter,
        filterSummary,
        theme,
        locale,
        t,
        say,
        router,
        updateFilters,
    ])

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
                <View
                    style={{
                        flexDirection: 'row',
                        backgroundColor: theme.surface,
                        borderBottomWidth: StyleSheet.hairlineWidth,
                        borderBottomColor: theme.border,
                    }}>
                    <ScrollView
                        horizontal
                        keyboardShouldPersistTaps="handled"
                        showsHorizontalScrollIndicator={false}
                        style={{ flex: 1 }}
                        contentContainerStyle={{ paddingHorizontal: 2 }}>
                        {shownFilters.map(value => (
                            <FilterTab
                                key={value}
                                label={filterLabel(value, t)}
                                count={counts[value]}
                                selected={filter === value}
                                onPress={() => setFilter(value)}
                            />
                        ))}
                    </ScrollView>
                    <Menu
                        label={
                            filterSummary === null
                                ? say('filter_label')
                                : formatList(locale, [say('filter_label'), filterSummary])
                        }
                        groups={filterMenuGroups}
                        style={{
                            width: 48,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}>
                        <SolarIcon
                            name="sliders"
                            color={refinementsActive ? theme.accent : theme.muted}
                            size={20}
                        />
                    </Menu>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={say('calendar_select')}
                        accessibilityState={{ selected: choosing, disabled: rows.length === 0 }}
                        disabled={rows.length === 0}
                        onPress={() => setChosen(current => (current === null ? new Set() : null))}
                        style={({ pressed }) => ({
                            width: 48,
                            height: 48,
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: rows.length === 0 ? 0.35 : pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon
                            name="checkSquare"
                            color={choosing ? theme.accent : theme.muted}
                            size={20}
                        />
                    </Pressable>
                </View>

                {filterSummary !== null ? (
                    <View
                        style={{
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 8,
                            minHeight: 40,
                            paddingStart: 16,
                            paddingEnd: 8,
                            backgroundColor: theme.surface,
                            borderBottomWidth: StyleSheet.hairlineWidth,
                            borderBottomColor: theme.border,
                        }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                flex: 1,
                                color: theme.muted,
                                fontFamily: fontFor(500, locale),
                                fontSize: 13,
                            }}>
                            {filterSummary}
                        </Text>
                        <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={say('filter_clear_all')}
                            hitSlop={8}
                            onPress={() => updateFilters(clearQueueRefinements(filterState))}
                            style={({ pressed }) => ({
                                minHeight: 36,
                                justifyContent: 'center',
                                paddingHorizontal: 8,
                                opacity: pressed ? 0.6 : 1,
                            })}>
                            <Text
                                style={{
                                    color: theme.accent,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 13,
                                }}>
                                {say('common_clear')}
                            </Text>
                        </Pressable>
                    </View>
                ) : null}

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
                        extraData={chosen}
                        keyExtractor={(row: QueueRow) => row.key}
                        getItemType={(row: QueueRow) => queueRowType(row, hasCardThumbnail)}
                        recycleItems
                        estimatedItemSize={68}
                        renderItem={renderRow}
                        itemLayoutAnimation={ROW_CLOSE}
                        ListEmptyComponent={renderEmpty}
                        ListFooterComponent={renderFooter}
                        style={filterUpdating ? { opacity: 0.7 } : undefined}
                        contentContainerStyle={{ paddingBottom: LIST_END }}
                        refreshControl={
                            <RefreshControl
                                refreshing={queue.isRefreshing}
                                onRefresh={() => void refresh()}
                                tintColor={theme.action}
                            />
                        }
                    />
                )}
                {choosing ? (
                    <PlanActions
                        items={items ?? []}
                        selection={selection}
                        allChosen={allChosen}
                        onChooseAll={() => setChosen(new Set(allChosen ? [] : shownPostIds))}
                        onDone={stopChoosing}
                    />
                ) : null}
            </View>

            {selectedItem !== null ? (
                <PublicationSheet
                    key={selectedItem.id}
                    item={selectedItem}
                    onClose={closePublication}
                    onChanged={revalidate}
                    originY={sheetOriginY}
                />
            ) : null}
        </Screen>
    )
}
