import { useCallback, useEffect, useState } from 'react'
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
import { isAuthenticationError, isTimeoutError, listPublicationsPage } from '../lib/api'
import { formatDateTime } from '../lib/dates'
import type { MessageKey } from '../lib/i18n'
import { platformMark } from '../lib/publication-detail'
import { deliveredAt, groupQueue, publicationTitle, type QueuePublication } from '../lib/queue'
import { useApp } from '../lib/state'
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
                        fontFamily: 'HostGrotesk',
                        fontSize: 16,
                        fontWeight: '600',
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
                            fontFamily: 'HostGrotesk',
                            fontSize: 13,
                            fontWeight: '500',
                        }}>
                        {item.channelName}
                    </Text>
                    {item.mediaCount > 0 ? <MutedText>{`· ${item.mediaCount}`}</MutedText> : null}
                </View>
                {item.errorMessage !== null && item.errorMessage.length > 0 ? (
                    <Text
                        style={{
                            color: theme.destructive,
                            fontFamily: 'HostGrotesk',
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
    const [items, setItems] = useState<readonly QueuePublication[] | null>(null)
    const [nextCursor, setNextCursor] = useState<string | null>(null)
    const [error, setError] = useState<'error' | 'timeout' | null>(null)
    const [refreshing, setRefreshing] = useState(false)
    const [loadingMore, setLoadingMore] = useState(false)
    const [selected, setSelected] = useState<QueuePublication | null>(null)
    const selectedItem =
        selected === null ? null : (items?.find(item => item.id === selected.id) ?? selected)

    const load = useCallback(async () => {
        if (client === null || projectId === null) return false
        try {
            const page = await listPublicationsPage(client, projectId)
            setItems(page.publications)
            setNextCursor(page.nextCursor)
            setError(null)
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return false
            }
            setError(isTimeoutError(caught) ? 'timeout' : 'error')
            return false
        }
    }, [client, projectId, expireSession])

    const loadMore = useCallback(async () => {
        if (client === null || projectId === null || nextCursor === null || items === null) return
        setLoadingMore(true)
        try {
            const page = await listPublicationsPage(client, projectId, { cursor: nextCursor })
            const seen = new Set(items.map(item => item.id))
            setItems([...items, ...page.publications.filter(item => !seen.has(item.id))])
            setNextCursor(page.nextCursor)
        } catch (caught) {
            if (isAuthenticationError(caught)) {
                void expireSession()
                return
            }
            setError(isTimeoutError(caught) ? 'timeout' : 'error')
        } finally {
            setLoadingMore(false)
        }
    }, [client, projectId, nextCursor, items, expireSession])

    useEffect(() => {
        void load()
    }, [load])

    const groups = items === null ? null : groupQueue(items)
    const isEmpty =
        groups !== null &&
        groups.attention.length === 0 &&
        groups.upcoming.length === 0 &&
        groups.drafts.length === 0 &&
        groups.published.length === 0

    async function refresh() {
        setRefreshing(true)
        await load()
        setRefreshing(false)
    }

    return (
        <Screen>
            <ScrollView
                contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 16 }}
                refreshControl={
                    <RefreshControl
                        refreshing={refreshing}
                        onRefresh={() => void refresh()}
                        tintColor={theme.action}
                    />
                }>
                <TitleRow title={t('queue_title')} />
                {items === null && !error ? <LoadingRow label={t('common_loading')} /> : null}
                {error ? (
                    <ErrorBanner
                        message={
                            error === 'timeout' ? t('request_timeout') : t('queue_load_failed')
                        }
                        onRetry={() => void load()}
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
                    onChanged={load}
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
                    fontFamily: 'HostGrotesk',
                    fontSize: 15,
                    fontWeight: '600',
                }}>
                {title}
            </Text>
            {items.map(item => (
                <PublicationRow key={item.id} item={item} onPress={onOpen} />
            ))}
        </View>
    )
}
