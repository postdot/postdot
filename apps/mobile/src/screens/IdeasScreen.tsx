import { useRouter } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { IdeaCaptureSheet } from '../components/idea-capture-sheet'
import { ActionButton } from '../components/primitives/ActionButton'
import { ScreenHeader } from '../components/ScreenHeader'
import { showToast } from '../components/Toast'
import { IconButton, EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import {
    deletePost,
    isAuthenticationError,
    listIdeas,
    listProjectMembers,
    listProjectTags,
    restorePost,
} from '../lib/api'
import { formatDateTime } from '../lib/dates'
import { ideaCards, type IdeaCard } from '../lib/ideas'
import { formatList } from '../lib/list-format'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/**
 * The project's ideas: posts without a channel yet. One is opened to be read
 * whole, then turned into a post in the composer or let go.
 */
export function IdeasScreen({ onClose }: { readonly onClose: () => void }) {
    const app = useApp()
    const { say, t, theme, client, projectId, projectTimeZone, locale, waitingIdeas } = app
    const { expireSession } = app
    const router = useRouter()
    const [writing, setWriting] = useState(false)
    const [opened, setOpened] = useState<string | null>(null)
    const [busy, setBusy] = useState(false)
    const [waiting, setWaiting] = useState<readonly string[]>([])

    const load = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return []
            // Names dress an idea; the ideas still show when they cannot be read.
            const [ideas, tags, members] = await Promise.all([
                listIdeas(client, projectId, signal),
                listProjectTags(client, projectId, signal).catch(() => []),
                listProjectMembers(client, projectId, signal).catch(() => []),
            ])
            return ideaCards(ideas, tags, members)
        },
        [client, projectId]
    )
    const query = useCachedQuery(projectId === null ? null : queryKeys.ideas(projectId), load)

    useEffect(() => {
        if (isAuthenticationError(query.error)) void expireSession()
    }, [query.error, expireSession])

    // Read again with the list: what waited here may have left since.
    useEffect(() => {
        let live = true
        void waitingIdeas().then(texts => {
            if (live) setWaiting(texts)
        })
        return () => {
            live = false
        }
    }, [query.data, writing, waitingIdeas])

    const cards = useMemo<readonly IdeaCard[]>(
        () => [
            ...waiting.map((text, index) => ({
                id: `waiting-${index}`,
                heading: text,
                text,
                updatedAt: null,
                assignee: null,
                tags: [],
            })),
            ...(query.data ?? []),
        ],
        [waiting, query.data]
    )

    async function remove(card: IdeaCard) {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        try {
            await deletePost(client, projectId, card.id)
            setOpened(null)
            invalidateProjectQueries(projectId)
            showToast(t('ideas_deleted_message'), {
                label: say('common_undo'),
                run: () =>
                    void restorePost(client, projectId, card.id)
                        .then(() => invalidateProjectQueries(projectId))
                        .catch(() => showToast(t('pub_action_failed'))),
            })
        } catch (caught) {
            setOpened(null)
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(t('pub_action_failed'))
        } finally {
            setBusy(false)
        }
    }

    const details = (card: IdeaCard) =>
        card.updatedAt === null
            ? t('idea_kept_offline')
            : formatList(locale, [
                  formatDateTime(locale, card.updatedAt, projectTimeZone),
                  card.assignee ?? '',
                  ...card.tags,
              ])

    const meta = (card: IdeaCard) => (
        <Text
            style={{
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 18,
            }}>
            {details(card)}
        </Text>
    )

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
            <ScreenHeader
                title={say('ideas_title')}
                onBack={onClose}
                action={{
                    icon: 'plus',
                    label: say('ideas_capture_label'),
                    onPress: () => setWriting(true),
                }}
            />
            {query.data === undefined && cards.length === 0 ? (
                <View style={{ padding: 20 }}>
                    {query.isLoading || query.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <ErrorBanner
                            message={t('api_request_failed')}
                            onRetry={() => void query.refresh()}
                        />
                    )}
                </View>
            ) : (
                <FlatList
                    data={cards}
                    extraData={opened}
                    keyExtractor={card => card.id}
                    contentContainerStyle={{ padding: 12, paddingBottom: 48, gap: 8 }}
                    refreshControl={
                        <RefreshControl
                            refreshing={query.isRefreshing}
                            onRefresh={() => void query.refresh()}
                            tintColor={theme.action}
                        />
                    }
                    ListEmptyComponent={
                        <View style={{ gap: 4 }}>
                            <EmptyState icon="lightbulb" title={t('ideas_empty_title')} />
                            <ActionButton
                                label={say('ideas_capture_label')}
                                icon="plus"
                                variant="secondary"
                                onPress={() => setWriting(true)}
                                style={{ alignSelf: 'center' }}
                            />
                        </View>
                    }
                    renderItem={({ item: card }) => {
                        const open = card.id === opened
                        // What was not titled has its first words for a heading.
                        const more = card.text !== '' && card.text !== card.heading
                        return (
                            <View
                                style={{
                                    borderRadius: RADIUS_SM,
                                    borderCurve: 'continuous',
                                    backgroundColor: theme.surface,
                                }}>
                                <Pressable
                                    accessibilityRole="button"
                                    accessibilityState={{ expanded: open }}
                                    onPress={() => setOpened(open ? null : card.id)}
                                    style={({ pressed }) => ({
                                        gap: 6,
                                        padding: 16,
                                        opacity: pressed ? 0.7 : 1,
                                    })}>
                                    <Text
                                        {...(open ? {} : { numberOfLines: 3 })}
                                        style={{
                                            color: theme.ink,
                                            fontFamily: fontFor(500, locale),
                                            fontSize: 15,
                                            lineHeight: 21,
                                            ...contentTextStyle(card.heading),
                                        }}>
                                        {card.heading || say('ideas_title')}
                                    </Text>
                                    {open && more ? (
                                        <Text
                                            selectable
                                            style={{
                                                color: theme.ink,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 15,
                                                lineHeight: 23,
                                                ...contentTextStyle(card.text),
                                            }}>
                                            {card.text}
                                        </Text>
                                    ) : null}
                                    {meta(card)}
                                </Pressable>
                                {open && card.updatedAt !== null ? (
                                    <View
                                        style={{
                                            flexDirection: 'row',
                                            alignItems: 'center',
                                            gap: 4,
                                            paddingHorizontal: 12,
                                            paddingBottom: 12,
                                        }}>
                                        <ActionButton
                                            label={say('ideas_turn_into_post_label')}
                                            icon="pen"
                                            fontSize={15}
                                            numberOfLines={2}
                                            disabled={busy}
                                            style={{ flex: 1, minHeight: 46 }}
                                            onPress={() =>
                                                router.push({
                                                    pathname: '/compose',
                                                    params: { postId: card.id },
                                                })
                                            }
                                        />
                                        <IconButton
                                            icon="trash"
                                            label={say('common_delete')}
                                            disabled={busy}
                                            onPress={() => void remove(card)}
                                        />
                                    </View>
                                ) : null}
                            </View>
                        )
                    }}
                />
            )}
            <IdeaCaptureSheet visible={writing} onClose={() => setWriting(false)} />
        </SafeAreaView>
    )
}
