import { useCallback, useEffect, useRef, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, Text, View } from 'react-native'

import {
    AppButton,
    Card,
    ChannelMark,
    EmptyState,
    ErrorBanner,
    LoadingRow,
    MutedText,
    Screen,
    StateChip,
    TitleRow,
} from '../components/ui'
import {
    isAuthenticationError,
    isTimeoutError,
    listPublicationsPage,
    type PublicationsPage,
} from '../lib/api'
import { formatDateTime } from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import { platformMark } from '../lib/publication-detail'
import { isQueryCanceled, queryCache, queryKeys } from '../lib/query-cache'
import {
    deliveredAt,
    groupQueue,
    mergePage,
    publicationTitle,
    type QueuePublication,
} from '../lib/queue'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { PublicationSheet } from './PublicationSheet'

const stateKeys: Record<string, MessageKey> = {
    draft: 'state_draft',
    scheduled: 'state_scheduled',
    ready: 'state_ready',
    publishing: 'state_publishing',
    published: 'state_published',
    failed: 'state_failed',
    ambiguous: 'state_ambiguous',
    cancelled: 'state_cancelled',
}

function stateColor(state: string, theme: ReturnType<typeof useApp>['theme']): string {
    switch (state) {
        case 'published':
            return theme.published
        case 'failed':
        case 'ambiguous':
            return theme.failed
        case 'scheduled':
        case 'ready':
        case 'publishing':
            return theme.queued
        default:
            return theme.draft
    }
}

function PublicationRow({
    item,
    onPress,
}: {
    readonly item: QueuePublication
    readonly onPress: (item: QueuePublication) => void
}) {
    const { t, theme, locale, projectTimeZone } = useApp()
    const stateKey = stateKeys[item.state] ?? 'state_draft'
    const when = deliveredAt(item)
    const heading = publicationTitle(item) || item.channelName
    const mark = platformMark(item.channelProfileId)
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={
                mark === null
                    ? `${heading}, ${item.channelName}`
                    : `${heading}, ${mark.label}, ${item.channelName}`
            }
            onPress={() => onPress(item)}
            style={({ pressed }: { pressed: boolean }) => ({ opacity: pressed ? 0.82 : 1 })}>
            <Card>
                <View
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        flexWrap: 'wrap',
                    }}>
                    <StateChip label={t(stateKey)} color={stateColor(item.state, theme)} />
                    {item.draftReviewState === 'review_required' ? (
                        <StateChip label={t('review_required')} color={theme.attention} />
                    ) : null}
                    {when !== null ? (
                        <MutedText>{formatDateTime(locale, when, projectTimeZone)}</MutedText>
                    ) : null}
                </View>
                <Text
                    style={{
                        color: theme.foreground,
                        fontFamily: fontFor(600),
                        fontSize: 16,
                    }}
                    numberOfLines={2}>
                    {publicationTitle(item) || item.channelName}
                </Text>
                <MutedText numberOfLines={3}>{item.sourceExcerpt ?? item.channelName}</MutedText>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    <ChannelMark initial={mark?.initial ?? null} />
                    <Text
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(500),
                            fontSize: 13,
                        }}>
                        {item.channelName}
                    </Text>
                    {item.mediaCount > 0 ? <MutedText>{`· ${item.mediaCount}`}</MutedText> : null}
                </View>
                {item.errorMessage !== null && item.errorMessage.length > 0 ? (
                    <Text
                        style={{
                            color: theme.destructive,
                            fontFamily: fontFor(),
                            fontSize: 13,
                        }}>
                        {item.errorMessage}
                    </Text>
                ) : null}
            </Card>
        </Pressable>
    )
}

export function QueueScreen() {
    const { t, client, projectId, theme, expireSession } = useApp()
    const [loadingMore, setLoadingMore] = useState(false)
    const [loadMoreFailed, setLoadMoreFailed] = useState<'error' | 'timeout' | null>(null)
    const [selected, setSelected] = useState<QueuePublication | null>(null)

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
    const isEmpty =
        groups !== null &&
        groups.attention.length === 0 &&
        groups.upcoming.length === 0 &&
        groups.drafts.length === 0 &&
        groups.published.length === 0

    return (
        <Screen>
            <ScrollView
                contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
                refreshControl={
                    <RefreshControl
                        refreshing={queue.isRefreshing}
                        onRefresh={() => void refresh()}
                        tintColor={theme.action}
                    />
                }>
                <TitleRow title={t('queue_title')} />
                {queue.isLoading ? <LoadingRow label={t('common_loading')} /> : null}
                {error ? (
                    <ErrorBanner
                        message={
                            error === 'timeout' ? t('request_timeout') : t('queue_load_failed')
                        }
                        onRetry={() => void refresh()}
                    />
                ) : null}
                {loadMoreFailed ? (
                    <ErrorBanner
                        message={
                            loadMoreFailed === 'timeout'
                                ? t('request_timeout')
                                : t('queue_load_failed')
                        }
                        onRetry={() => void loadMore()}
                    />
                ) : null}
                {isEmpty ? (
                    <EmptyState
                        icon="layers"
                        title={t('queue_empty_title')}
                        description={t('queue_empty_description')}
                    />
                ) : null}
                {groups !== null ? (
                    <>
                        {groups.attention.length > 0 ? (
                            <Section
                                title={t('queue_attention')}
                                items={groups.attention}
                                onOpen={setSelected}
                            />
                        ) : null}
                        {groups.upcoming.length > 0 ? (
                            <Section
                                title={t('queue_upcoming')}
                                items={groups.upcoming}
                                onOpen={setSelected}
                            />
                        ) : null}
                        {groups.drafts.length > 0 ? (
                            <Section
                                title={t('state_draft')}
                                items={groups.drafts}
                                onOpen={setSelected}
                            />
                        ) : null}
                        {groups.published.length > 0 ? (
                            <Section
                                title={t('queue_published')}
                                items={groups.published}
                                onOpen={setSelected}
                            />
                        ) : null}
                        {nextCursor !== null ? (
                            <AppButton
                                label={loadingMore ? t('common_loading') : t('common_load_more')}
                                variant="secondary"
                                disabled={loadingMore}
                                onPress={() => void loadMore()}
                            />
                        ) : null}
                    </>
                ) : null}
            </ScrollView>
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

function Section({
    title,
    items,
    onOpen,
}: {
    readonly title: string
    readonly items: readonly QueuePublication[]
    readonly onOpen: (item: QueuePublication) => void
}) {
    const { theme } = useApp()
    return (
        <View style={{ gap: 10 }}>
            <Text
                accessibilityRole="header"
                style={{
                    color: theme.foreground,
                    fontFamily: fontFor(600),
                    fontSize: 15,
                }}>
                {title}
            </Text>
            {items.map(item => (
                <PublicationRow key={item.id} item={item} onPress={onOpen} />
            ))}
        </View>
    )
}
