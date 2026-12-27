import { useCallback, useMemo, useState } from 'react'
import { Pressable, RefreshControl, ScrollView, SectionList, Text, View } from 'react-native'

import { Page } from '../components/PageState'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import { actedBy, groupActivity, type ActivityEntry, type ActivityGroup } from '../lib/activity'
import { formatDay, formatLocaleNumber, formatTimeOnly } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { listActivity, type ActivityKind } from '../lib/project-care'
import { queryCache, queryKeys } from '../lib/query-cache'
import { dayKey } from '../lib/queue'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

interface History {
    readonly entries: readonly ActivityEntry[]
    readonly nextCursor: string | null
}

/** Who did what in the project, the latest first. */
export function ActivityScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, client, projectId, projectTimeZone, openPublication } = useApp()
    const who = ({ actorName, via }: ActivityGroup) => actedBy(say, actorName, via)
    const [kind, setKind] = useState<'all' | ActivityKind>('all')
    const [more, setMore] = useState<'loading' | { readonly failed: unknown } | null>(null)
    const key = projectId === null ? null : queryKeys.activity(projectId, kind)
    const read = useCallback(
        async (cursor?: string): Promise<History> =>
            client === null || projectId === null
                ? { entries: [], nextCursor: null }
                : listActivity(client, projectId, {
                      ...(kind === 'all' ? {} : { kind }),
                      ...(cursor === undefined ? {} : { cursor }),
                  }),
        [client, projectId, kind]
    )
    const query = useCachedQuery(key, () => read())
    const kinds: readonly (readonly ['all' | ActivityKind, string])[] = [
        ['all', say('activity_feed_all_kinds_label')],
        ['post', say('activity_kind_post_label')],
        ['publication', say('activity_kind_publication_label')],
        ['comment', say('activity_kind_comment_label')],
        ['approval', say('activity_kind_approval_label')],
        ['channel', say('activity_kind_channel_label')],
    ]
    const sections = useMemo(() => {
        const days: { key: string; title: string; data: ActivityGroup[] }[] = []
        for (const group of groupActivity(query.data?.entries ?? [], at =>
            dayKey(at, projectTimeZone)
        )) {
            const last = days.at(-1)
            if (last?.key === group.day) last.data.push(group)
            else
                days.push({
                    key: group.day,
                    title: formatDay(locale, group.createdAt, projectTimeZone),
                    data: [group],
                })
        }
        return days
    }, [query.data, projectTimeZone, locale])

    async function readMore() {
        const current = query.data
        if (current?.nextCursor == null || more === 'loading' || key === null) return
        setMore('loading')
        try {
            const next = await read(current.nextCursor)
            // Something new came first meanwhile: the list starts over from it.
            if (queryCache.peek<History>(key) === current)
                query.mutate({ ...next, entries: [...current.entries, ...next.entries] })
            setMore(null)
        } catch (caught) {
            setMore({ failed: caught })
        }
    }

    return (
        <Page
            title={say('activity_feed_title')}
            onClose={onClose}
            query={query}
            above={
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    style={{ flexGrow: 0 }}
                    contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 8, gap: 6 }}>
                    {kinds.map(([value, label]) => (
                        <Pressable
                            key={value}
                            accessibilityRole="button"
                            accessibilityState={{ selected: kind === value }}
                            onPress={() => {
                                setMore(null)
                                setKind(value)
                            }}
                            style={({ pressed }) => ({
                                minHeight: 44,
                                justifyContent: 'center',
                                paddingHorizontal: 14,
                                borderRadius: RADIUS,
                                backgroundColor: kind === value ? theme.selected : 'transparent',
                                opacity: pressed ? 0.7 : 1,
                            })}>
                            <Text
                                style={{
                                    color: kind === value ? theme.ink : theme.muted,
                                    fontFamily: fontFor(kind === value ? 600 : 500, locale),
                                    fontSize: 14,
                                }}>
                                {label}
                            </Text>
                        </Pressable>
                    ))}
                </ScrollView>
            }>
            {() => (
                <SectionList
                    sections={sections}
                    keyExtractor={group => group.id}
                    stickySectionHeadersEnabled={false}
                    contentContainerStyle={{ paddingBottom: 48 }}
                    refreshControl={
                        <RefreshControl
                            refreshing={query.isRefreshing}
                            onRefresh={() => void query.refresh()}
                            tintColor={theme.action}
                        />
                    }
                    onEndReachedThreshold={0.5}
                    onEndReached={() => {
                        if (more === null) void readMore()
                    }}
                    ListEmptyComponent={
                        <EmptyState icon="clock" title={say('activity_feed_empty')} />
                    }
                    ListFooterComponent={
                        more === null ? undefined : (
                            <View style={{ padding: 16 }}>
                                {more === 'loading' ? (
                                    <LoadingRow label={t('common_loading')} />
                                ) : (
                                    <ErrorBanner
                                        message={say(refusalWord(more.failed))}
                                        onRetry={() => void readMore()}
                                    />
                                )}
                            </View>
                        )
                    }
                    renderSectionHeader={({ section }) => (
                        <Text
                            accessibilityRole="header"
                            style={{
                                paddingHorizontal: 20,
                                paddingTop: 20,
                                paddingBottom: 6,
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 15,
                            }}>
                            {section.title}
                        </Text>
                    )}
                    renderItem={({ item }) => {
                        const { publicationId } = item
                        return (
                            <Pressable
                                accessibilityRole={publicationId === null ? 'text' : 'button'}
                                disabled={publicationId === null || projectId === null}
                                onPress={() => {
                                    if (publicationId !== null && projectId !== null)
                                        openPublication(projectId, publicationId)
                                }}
                                style={({ pressed }) => ({
                                    gap: 3,
                                    paddingHorizontal: 20,
                                    paddingVertical: 10,
                                    backgroundColor: pressed ? theme.recessed : 'transparent',
                                })}>
                                <View style={{ flexDirection: 'row', gap: 12 }}>
                                    <Text
                                        numberOfLines={1}
                                        style={{
                                            flex: 1,
                                            color: theme.ink,
                                            fontFamily: fontFor(600, locale),
                                            fontSize: 14,
                                            ...contentTextStyle(item.subject ?? who(item)),
                                        }}>
                                        {item.subject ?? who(item)}
                                    </Text>
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 12,
                                            fontVariant: ['tabular-nums'],
                                        }}>
                                        {formatTimeOnly(locale, item.createdAt, projectTimeZone)}
                                    </Text>
                                </View>
                                {item.subject === null ? null : (
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 13,
                                            ...contentTextStyle(who(item)),
                                        }}>
                                        {who(item)}
                                    </Text>
                                )}
                                {item.steps.map(({ name, channels, count }) => (
                                    <Text
                                        key={name}
                                        style={{
                                            color: theme.ink,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 14,
                                            lineHeight: 20,
                                        }}>
                                        {say(name, {
                                            count:
                                                count === undefined
                                                    ? ''
                                                    : formatLocaleNumber(locale, count),
                                        })}
                                        {channels.length === 0 ? null : (
                                            <Text style={{ color: theme.muted }}>
                                                {`  ${formatList(locale, channels)}`}
                                            </Text>
                                        )}
                                    </Text>
                                ))}
                            </Pressable>
                        )
                    }}
                />
            )}
        </Page>
    )
}
