import { useMemo, useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { channelImageUrl, listChannels, listPublicationsOfPosts } from '../../lib/api'
import { channelUse, wishAfterTap, wishedUse, type ChannelWishes } from '../../lib/plan-selection'
import { queryKeys } from '../../lib/query-cache'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'
import { useCachedQuery } from '../../lib/use-query'
import { channelAvatarSource } from '../brand/channel-avatar-source'
import { ChannelAvatar } from '../brand/ChannelAvatar'
import { ActionButton } from '../primitives/ActionButton'
import { ErrorBanner, LoadingRow } from '../ui'
import { CheckMark } from './CheckMark'

/**
 * The channels of the chosen posts. Nothing changes before the button: a
 * channel added to a scheduled post really publishes there.
 */
export function ChannelChoices({
    postIds,
    busy,
    onApply,
}: {
    readonly postIds: readonly string[]
    readonly busy: boolean
    readonly onApply: (change: {
        readonly addChannelIds: readonly string[]
        readonly removeChannelIds: readonly string[]
    }) => void
}) {
    const { say, t, theme, locale, client, connection, projectId } = useApp()
    const [wishes, setWishes] = useState<ChannelWishes>({})
    const known = client !== null && projectId !== null
    const channels = useCachedQuery(known ? queryKeys.channels(projectId) : null, signal =>
        listChannels(client!, projectId!, signal)
    )
    // The list behind may show one channel only, or one page: the posts are read whole.
    const key = useMemo(() => [...postIds].sort().join(','), [postIds])
    const posts = useCachedQuery(
        known ? queryKeys.publicationsFiltered(projectId, `posts=${key}`) : null,
        signal => listPublicationsOfPosts(client!, projectId!, postIds, signal)
    )
    if (channels.data === undefined || posts.data === undefined)
        return (channels.error ?? posts.error) === null ? (
            <LoadingRow label={t('common_loading')} />
        ) : (
            <ErrorBanner
                message={t('queue_load_failed')}
                onRetry={() => {
                    void channels.refresh()
                    void posts.refresh()
                }}
            />
        )
    const publications = posts.data
    const wanted = (wish: 'add' | 'remove') =>
        Object.keys(wishes).filter(channelId => wishes[channelId] === wish)
    return (
        <>
            <View>
                {channels.data
                    .map(channel => ({
                        channel,
                        use: channelUse(publications, postIds, channel.id),
                    }))
                    .filter(({ channel, use }) => channel.state === 'active' || use !== 'none')
                    .map(({ channel, use }) => {
                        const next = wishedUse(wishes[channel.id], use)
                        return (
                            <Pressable
                                key={channel.id}
                                accessibilityRole="checkbox"
                                accessibilityLabel={channel.name}
                                accessibilityState={{
                                    checked: next === 'some' ? 'mixed' : next === 'all',
                                    disabled: busy,
                                }}
                                disabled={busy}
                                onPress={() =>
                                    setWishes(before => wishAfterTap(before, channel.id, use))
                                }
                                style={({ pressed }) => ({
                                    flexDirection: 'row',
                                    alignItems: 'center',
                                    gap: 12,
                                    minHeight: 52,
                                    opacity: busy ? 0.5 : pressed ? 0.7 : 1,
                                })}>
                                <CheckMark state={next} />
                                <ChannelAvatar
                                    name={channel.name}
                                    imageSource={channelAvatarSource({
                                        channelId: channel.id,
                                        imageUrl: channelImageUrl(channel),
                                        serverUrl: connection?.serverUrl ?? null,
                                        credentials: connection?.credentials ?? null,
                                    })}
                                    profileId={channel.profileId}
                                    size={32}
                                    showBadge
                                    backgroundColor={theme.recessed}
                                    foregroundColor={theme.ink}
                                />
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        flex: 1,
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 15,
                                        ...contentTextStyle(channel.name),
                                    }}>
                                    {channel.name}
                                </Text>
                            </Pressable>
                        )
                    })}
            </View>
            <ActionButton
                label={say('queue_bulk_edit_submit')}
                loading={busy}
                disabled={busy || Object.keys(wishes).length === 0}
                onPress={() =>
                    onApply({ addChannelIds: wanted('add'), removeChannelIds: wanted('remove') })
                }
            />
        </>
    )
}
