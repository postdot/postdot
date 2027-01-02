import { useRouter } from 'expo-router'
import { useCallback, useMemo, useState } from 'react'
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native'

import { BotFace } from '../components/bots/BotFace'
import { TalkRow } from '../components/bots/BotList'
import { openBot } from '../components/bots/open-bot'
import { useBots } from '../components/bots/use-bots'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { useNotices } from '../components/tabs/use-notices'
import { showToast } from '../components/Toast'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import { isAuthenticationError, isTimeoutError, listUserNotifications } from '../lib/api'
import { botCalls, yourBotsLabel } from '../lib/bots'
import { formatDateTime } from '../lib/dates'
import { formatList } from '../lib/list-format'
import {
    appendNoticesPage,
    groupNotices,
    noticeDestination,
    noticeWord,
    type NoticeGroup,
} from '../lib/notices'
import { archiveNotices, markRead } from '../lib/project-care'
import { queryCache, queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { circle, fontFor } from '../lib/theme'

/** What happened while the person was away, across their projects. */
export function NoticesScreen({ onClose }: { readonly onClose: () => void }) {
    const {
        say,
        t,
        theme,
        client,
        expireSession,
        openPublication,
        projectId,
        projects,
        setProjectId,
    } = useApp()
    const router = useRouter()
    const query = useNotices()
    const calling = (useBots().data?.dots ?? []).filter(botCalls)
    const [busy, setBusy] = useState(false)
    const groups = useMemo(() => groupNotices(query.data?.notifications ?? []), [query.data])
    const unread = groups.flatMap(({ members }) =>
        members.filter(({ readAt }) => readAt === null).map(({ id }) => id)
    )

    const [loadingMore, setLoadingMore] = useState(false)
    const [moreError, setMoreError] = useState<unknown>(null)
    const loadMore = useCallback(async () => {
        const current = query.data
        if (client === null || current == null || current.nextCursor === null || loadingMore) return
        setLoadingMore(true)
        setMoreError(null)
        try {
            const next = await listUserNotifications(client, {
                limit: 50,
                before: current.nextCursor,
            })
            if (queryCache.peek<NonNullable<typeof current>>(queryKeys.notices()) !== current)
                return
            query.mutate({
                ...next,
                notifications: appendNoticesPage(current.notifications, next.notifications),
            })
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setMoreError(caught)
        } finally {
            setLoadingMore(false)
        }
    }, [client, query.data, query.mutate, loadingMore, expireSession])

    async function change(work: () => Promise<unknown>) {
        if (client === null || busy) return
        setBusy(true)
        try {
            await work()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else showToast(t('pub_action_failed'))
        } finally {
            setBusy(false)
            queryCache.invalidate(queryKeys.notices())
        }
    }

    function open({ lead, members }: NoticeGroup) {
        if (client === null) return
        const ids = members.filter(({ readAt }) => readAt === null).map(({ id }) => id)
        if (ids.length > 0) void change(() => markRead(client, ids))
        const destination = noticeDestination(lead)
        if (destination === null) return
        if (destination.kind === 'publication') {
            openPublication(destination.projectId, destination.publicationId)
            return
        }
        if (!projects.some(project => project.id === destination.projectId)) return
        if (destination.projectId !== projectId) void setProjectId(destination.projectId)
        if (destination.kind === 'channel') {
            router.navigate('/channels')
            return
        }
        router.navigate({ pathname: '/webhook', params: { webhookId: destination.webhookId } })
    }

    return (
        <Page
            title={say('notifications_title')}
            onClose={onClose}
            query={query}
            {...(unread.length === 0
                ? {}
                : {
                      action: {
                          icon: 'check' as const,
                          label: t('notices_read_all'),
                          onPress: () =>
                              void change(async () => {
                                  if (client !== null) await markRead(client, unread)
                              }),
                      },
                  })}>
            {() => (
                <FlatList
                    data={groups}
                    keyExtractor={({ lead }) => lead.id}
                    contentContainerStyle={{ paddingBottom: 48 }}
                    refreshControl={
                        <RefreshControl
                            refreshing={query.isRefreshing}
                            onRefresh={() => void query.refresh()}
                            tintColor={theme.action}
                        />
                    }
                    ListHeaderComponent={
                        calling.length === 0 ? (
                            <></>
                        ) : (
                            <View
                                accessibilityLabel={yourBotsLabel(say)}
                                style={{ paddingHorizontal: 4, paddingBottom: 8 }}>
                                {calling.map(bot => (
                                    <TalkRow
                                        key={bot.id}
                                        label={
                                            bot.unread !== null && bot.unread.text !== ''
                                                ? say('dot_bell_wrote_label', { name: bot.name })
                                                : say('dot_bell_waits_label', { name: bot.name })
                                        }
                                        detail={bot.unread?.text || null}
                                        mark={<BotFace bot={bot} size={28} />}
                                        calls
                                        onPress={() => openBot(router, bot)}
                                    />
                                ))}
                            </View>
                        )
                    }
                    onEndReachedThreshold={0.6}
                    onEndReached={() => {
                        if (moreError === null && !loadingMore) void loadMore()
                    }}
                    ListFooterComponent={
                        moreError !== null ? (
                            <View style={{ padding: 16 }}>
                                <ErrorBanner
                                    message={
                                        isTimeoutError(moreError)
                                            ? t('request_timeout')
                                            : say(refusalWord(moreError))
                                    }
                                    onRetry={() => void loadMore()}
                                />
                            </View>
                        ) : loadingMore ? (
                            <LoadingRow label={t('common_loading')} />
                        ) : undefined
                    }
                    ListEmptyComponent={
                        calling.length > 0 ? (
                            <></>
                        ) : (
                            <EmptyState icon="bell" title={say('notifications_empty')} />
                        )
                    }
                    renderItem={({ item }) => (
                        <NoticeRow
                            group={item}
                            onPress={() => open(item)}
                            onArchive={() =>
                                void change(async () => {
                                    if (client !== null)
                                        await archiveNotices(
                                            client,
                                            item.members.map(({ id }) => id)
                                        )
                                })
                            }
                        />
                    )}
                />
            )}
        </Page>
    )
}

function NoticeRow({
    group: { lead, channels, unread },
    onPress,
    onArchive,
}: {
    readonly group: NoticeGroup
    readonly onPress: () => void
    readonly onArchive: () => void
}) {
    const { say, theme, locale, projectId, projectTimeZone } = useApp()
    const word = noticeWord(lead)
    const what = word === null ? lead.title : say(word)
    const context = lead.context as {
        readonly postTitle?: string | null
        readonly sourceExcerpt?: string | null
        readonly projectName?: string
    } | null
    const post = context?.postTitle?.trim() || context?.sourceExcerpt?.trim() || null
    const elsewhere = lead.projectId !== projectId ? (context?.projectName ?? null) : null
    const serious = lead.severity === 'error' || lead.kind === 'publication_failed'
    const line = formatList(locale, [post === null ? '' : what, ...channels])
    return (
        <View style={{ flexDirection: 'row', alignItems: 'center', paddingEnd: 8 }}>
            <Pressable
                accessibilityRole="button"
                accessibilityState={{ selected: unread }}
                onPress={onPress}
                style={({ pressed }) => ({
                    flex: 1,
                    flexDirection: 'row',
                    gap: 12,
                    minHeight: 72,
                    paddingStart: 16,
                    paddingVertical: 12,
                    backgroundColor: pressed ? theme.recessed : 'transparent',
                })}>
                <View
                    style={{
                        width: 8,
                        height: 8,
                        marginTop: 7,
                        borderRadius: circle(8),
                        backgroundColor: unread
                            ? serious
                                ? theme.danger
                                : theme.accent
                            : 'transparent',
                    }}
                />
                <View style={{ flex: 1, gap: 3 }}>
                    <Text
                        numberOfLines={2}
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(unread ? 600 : 500, locale),
                            fontSize: 15,
                            lineHeight: 20,
                            ...contentTextStyle(post ?? what),
                        }}>
                        {post ?? what}
                    </Text>
                    {line === '' ? null : (
                        <Text
                            numberOfLines={2}
                            style={{
                                color: serious ? theme.danger : theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                lineHeight: 18,
                            }}>
                            {line}
                        </Text>
                    )}
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 12,
                            fontVariant: ['tabular-nums'],
                        }}>
                        {formatList(locale, [
                            formatDateTime(locale, lead.createdAt, projectTimeZone),
                            elsewhere ?? '',
                        ])}
                    </Text>
                </View>
            </Pressable>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={say('notifications_archive_item', { title: post ?? what })}
                onPress={onArchive}
                style={({ pressed }) => ({
                    width: 48,
                    height: 48,
                    alignItems: 'center',
                    justifyContent: 'center',
                    opacity: pressed ? 0.5 : 1,
                })}>
                <SolarIcon name="close" color={theme.muted} size={16} />
            </Pressable>
        </View>
    )
}
