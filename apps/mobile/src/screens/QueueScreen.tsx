import { LegendList, type LegendListRenderItemProps } from '@legendapp/list/react-native'
import * as Haptics from 'expo-haptics'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { hasCardThumbnail } from '../components/queue/publication-card'
import { PublicationCard } from '../components/queue/PublicationCard'
import { ErrorBanner, LoadingRow, Screen, TitleRow } from '../components/ui'
import {
    isAuthenticationError,
    isTimeoutError,
    listPublicationsPage,
    type PublicationsPage,
} from '../lib/api'
import type { MessageKey } from '../lib/i18n'
import { isQueryCanceled, queryCache, queryKeys } from '../lib/query-cache'
import { groupQueue, mergePage, type QueuePublication } from '../lib/queue'
import {
    flattenQueue,
    queueFilterCounts,
    queueRowType,
    type QueueFilter,
    type QueueRow,
    type QueueSectionId,
} from '../lib/queue-feed'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { PublicationSheet } from './PublicationSheet'

const sectionTitles: Record<QueueSectionId, MessageKey> = {
    attention: 'queue_attention',
    upcoming: 'queue_upcoming',
    drafts: 'state_draft',
    published: 'queue_published',
}

const filterKeys: Record<Exclude<QueueFilter, 'all'>, MessageKey> = {
    scheduled: 'state_scheduled',
    drafts: 'queue_filter_drafts',
    attention: 'queue_attention',
}

const filterOrder: readonly QueueFilter[] = ['all', 'scheduled', 'drafts', 'attention']

function FilterChip({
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
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={count > 0 ? `${label} ${count}` : label}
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
                gap: 6,
                minHeight: 44,
                paddingHorizontal: 12,
                borderRadius: 999,
                borderWidth: 1,
                borderColor: selected ? theme.action : theme.border,
                backgroundColor: selected ? theme.action : theme.raised,
                opacity: pressed ? 0.82 : 1,
            })}>
            <Text
                style={{
                    color: selected ? theme.actionForeground : theme.foreground,
                    fontFamily: fontFor(selected ? 600 : 500),
                    fontSize: 14,
                }}>
                {label}
            </Text>
            {count > 0 ? (
                <Text
                    style={{
                        color: selected ? theme.actionForeground : theme.mutedForeground,
                        fontFamily: fontFor(500),
                        fontSize: 13,
                        fontVariant: ['tabular-nums'],
                    }}>
                    {count}
                </Text>
            ) : null}
        </Pressable>
    )
}

export function QueueScreen() {
    const { t, client, projectId, theme, expireSession } = useApp()
    const router = useRouter()
    const [loadingMore, setLoadingMore] = useState(false)
    const [loadMoreFailed, setLoadMoreFailed] = useState<'error' | 'timeout' | null>(null)
    const [selected, setSelected] = useState<QueuePublication | null>(null)
    const [filter, setFilter] = useState<QueueFilter>('all')

    const loadPage = useCallback(
        async (signal: AbortSignal): Promise<PublicationsPage> => {
            if (client === null || projectId === null) return { publications: [], nextCursor: null }
            return listPublicationsPage(client, projectId, { signal })
        },
        [client, projectId]
    )
    const queue = useCachedQuery(
        projectId === null ? null : queryKeys.publications(projectId),
        loadPage
    )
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

    const groups = items === null ? null : groupQueue(items)
    const counts = useMemo(
        () =>
            groups === null
                ? { all: 0, scheduled: 0, drafts: 0, attention: 0 }
                : queueFilterCounts(groups),
        [groups]
    )
    const rows = useMemo(
        () => (groups === null ? [] : flattenQueue(groups, filter)),
        [groups, filter]
    )
    const isEmptyAll = groups !== null && counts.all === 0
    const isFilterEmpty = groups !== null && !isEmptyAll && rows.length === 0

    const openPublication = useCallback((item: QueuePublication) => {
        setSelected(item)
    }, [])

    const renderRow = useCallback(
        ({ item: row, index }: LegendListRenderItemProps<QueueRow>) => {
            if (row.kind === 'header') {
                return (
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(600),
                            fontSize: 15,
                            marginTop: index > 0 ? 10 : 0,
                            paddingBottom: 2,
                        }}>
                        {t(sectionTitles[row.section])}
                    </Text>
                )
            }
            return <PublicationCard item={row.item} onPress={openPublication} />
        },
        [theme.foreground, t, openPublication]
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
                    <SolarIcon name="layers" color={theme.mutedForeground} size={32} />
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(600),
                            fontSize: 17,
                            textAlign: 'center',
                        }}>
                        {t('queue_empty_title')}
                    </Text>
                    <Text
                        style={{
                            color: theme.mutedForeground,
                            fontFamily: fontFor(),
                            fontSize: 14,
                            textAlign: 'center',
                        }}>
                        {t('queue_empty_description')}
                    </Text>
                    <ActionButton
                        label={t('queue_empty_cta')}
                        icon="pen"
                        onPress={() => router.navigate('/(tabs)/compose')}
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
                    <SolarIcon name="layers" color={theme.mutedForeground} size={32} />
                    <Text
                        accessibilityRole="header"
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(600),
                            fontSize: 17,
                            textAlign: 'center',
                        }}>
                        {t('queue_filter_empty_title')}
                    </Text>
                    <Text
                        style={{
                            color: theme.mutedForeground,
                            fontFamily: fontFor(),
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
        if (nextCursor === null) return null
        return (
            <View style={{ paddingTop: 16 }}>
                <ActionButton
                    label={loadingMore ? t('common_loading') : t('common_load_more')}
                    variant="secondary"
                    loading={loadingMore}
                    disabled={loadingMore}
                    onPress={() => void loadMore()}
                />
            </View>
        )
    }, [nextCursor, loadingMore, t, loadMore])

    return (
        <Screen>
            <View style={{ flex: 1 }}>
                <View style={{ paddingHorizontal: 16, paddingTop: 16, gap: 12 }}>
                    <TitleRow title={t('queue_title')} />
                    <ScrollView
                        horizontal
                        showsHorizontalScrollIndicator={false}
                        contentContainerStyle={{ gap: 8, paddingRight: 4 }}>
                        {filterOrder.map(value => (
                            <FilterChip
                                key={value}
                                label={
                                    value === 'all' ? t('queue_filter_all') : t(filterKeys[value])
                                }
                                count={counts[value]}
                                selected={filter === value}
                                onPress={() => setFilter(value)}
                            />
                        ))}
                    </ScrollView>
                    {error !== null && items !== null ? (
                        <ErrorBanner
                            message={
                                error === 'timeout' ? t('request_timeout') : t('queue_load_failed')
                            }
                            onRetry={() => void refresh()}
                        />
                    ) : null}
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
                </View>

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
                    <LegendList
                        data={rows}
                        keyExtractor={(row: QueueRow) => row.key}
                        getItemType={(row: QueueRow) => queueRowType(row, hasCardThumbnail)}
                        recycleItems
                        estimatedItemSize={132}
                        renderItem={renderRow}
                        ListEmptyComponent={renderEmpty}
                        ListFooterComponent={renderFooter}
                        ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
                        contentContainerStyle={{
                            paddingHorizontal: 16,
                            paddingTop: 16,
                            paddingBottom: 24,
                        }}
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

            {selectedItem !== null ? (
                <PublicationSheet
                    key={selectedItem.id}
                    item={selectedItem}
                    onClose={() => setSelected(null)}
                    onChanged={revalidate}
                />
            ) : null}
        </Screen>
    )
}
