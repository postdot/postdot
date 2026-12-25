import { useMemo, useState } from 'react'
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native'

import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { useNotices } from '../components/tabs/use-notices'
import { showToast } from '../components/Toast'
import { EmptyState } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { formatDateTime } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { groupNotices, noticeWord, type NoticeGroup } from '../lib/notices'
import { archiveNotices, markRead } from '../lib/project-care'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { circle, fontFor } from '../lib/theme'

/** What happened while the person was away, across their projects. */
export function NoticesScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, client, expireSession, openPublication } = useApp()
    const query = useNotices()
    const [busy, setBusy] = useState(false)
    const groups = useMemo(() => groupNotices(query.data?.notifications ?? []), [query.data])
    const unread = groups.flatMap(({ members }) =>
        members.filter(({ readAt }) => readAt === null).map(({ id }) => id)
    )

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
        if (lead.projectId !== null && lead.subject?.type === 'publication')
            openPublication(lead.projectId, lead.subject.id)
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
                    ListEmptyComponent={
                        <EmptyState icon="bell" title={say('notifications_empty')} />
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
