import { useRouter } from 'expo-router'
import { FlatList, Linking, RefreshControl, Text } from 'react-native'

import { Page } from '../components/PageState'
import { Menu } from '../components/primitives/Menu'
import type { MenuProps } from '../components/primitives/menu-types'
import { showToast } from '../components/Toast'
import { EmptyState, MutedText } from '../components/ui'
import { formatDateTime } from '../lib/dates'
import { isWebAddress } from '../lib/identity'
import { listFeedItems, type FeedItem } from '../lib/project-feeds'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** What one feed brought in, newest first, with the draft each item became. */
export function FeedItemsScreen({
    feedId,
    name,
    onClose,
}: {
    readonly feedId: string
    readonly name: string
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, client, projectId, projectTimeZone } = useApp()
    const router = useRouter()
    const query = useCachedQuery(
        client === null || projectId === null || feedId === ''
            ? null
            : queryKeys.feedItems(projectId, feedId),
        () => listFeedItems(client!, projectId!, feedId)
    )
    const menuOf = ({ postId, link }: FeedItem): MenuProps['groups'] => [
        [
            ...(postId === null
                ? []
                : [
                      {
                          id: 'draft',
                          icon: 'pen' as const,
                          label: say('diagnostics_open_publication'),
                          onPress: () => router.push({ pathname: '/compose', params: { postId } }),
                      },
                  ]),
            // The address comes from the feed: only a web page is opened.
            ...(isWebAddress(link)
                ? [
                      {
                          id: 'page',
                          icon: 'link' as const,
                          label: t('feeds_item_open_page'),
                          onPress: () =>
                              void Linking.openURL(link).catch(() =>
                                  showToast(t('pub_action_failed'))
                              ),
                      },
                  ]
                : []),
        ],
    ]
    return (
        <Page title={name === '' ? t('feeds_items_title') : name} onClose={onClose} query={query}>
            {items => (
                <FlatList
                    data={items}
                    keyExtractor={item => item.id}
                    contentContainerStyle={{ paddingBottom: 48 }}
                    refreshControl={
                        <RefreshControl
                            refreshing={query.isRefreshing}
                            onRefresh={() => void query.refresh()}
                            tintColor={theme.action}
                        />
                    }
                    ListEmptyComponent={
                        <EmptyState
                            icon="rss"
                            title={t('feeds_items_empty')}
                            description={say('feeds_enable_description')}
                        />
                    }
                    renderItem={({ item }) => {
                        const groups = menuOf(item)
                        return (
                            <Menu
                                row
                                label={item.title}
                                groups={groups}
                                disabled={groups.flat().length === 0}
                                style={{ gap: 3, paddingHorizontal: 20, paddingVertical: 12 }}>
                                <Text
                                    numberOfLines={2}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 15,
                                        lineHeight: 21,
                                        ...contentTextStyle(item.title),
                                    }}>
                                    {item.title}
                                </Text>
                                {item.summary === null || item.summary.trim() === '' ? null : (
                                    <MutedText
                                        numberOfLines={2}
                                        style={{
                                            lineHeight: 18,
                                            ...contentTextStyle(item.summary),
                                        }}>
                                        {item.summary.trim()}
                                    </MutedText>
                                )}
                                <MutedText>
                                    {formatDateTime(
                                        locale,
                                        item.publishedAt ?? item.seenAt,
                                        projectTimeZone
                                    )}
                                </MutedText>
                            </Menu>
                        )
                    }}
                />
            )}
        </Page>
    )
}
