import type { Channel } from '@postdot/client'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { providerLabel } from '../components/brand/provider-brand-marks'
import { ConnectPanel } from '../components/channels/ConnectPanel'
import { RhythmPanel } from '../components/channels/RhythmPanel'
import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { TextField } from '../components/primitives/TextField'
import { ScreenHeader } from '../components/ScreenHeader'
import { showToast } from '../components/Toast'
import { EmptyState, ErrorBanner, LoadingRow, MutedText } from '../components/ui'
import {
    channelImageUrl,
    isAuthenticationError,
    isTimeoutError,
    listChannelHealth,
    listChannels,
    listPublisherConnections,
} from '../lib/api'
import {
    channelRefusal,
    channelStanding,
    renameChannel,
    setChannelArchived,
    type ChannelStanding,
} from '../lib/channel-care'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

interface CaredChannel {
    readonly channel: Channel
    readonly revision: number
    readonly standing: ChannelStanding | null
}

/**
 * Where the project publishes: whether each channel works, its name and how
 * often it posts.
 */
export function ChannelsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, client, projectId, projects, expireSession } = useApp()
    const router = useRouter()
    const [openedId, setOpenedId] = useState<string | null>(null)
    const workspaceId = projects.find(({ id }) => id === projectId)?.workspaceId ?? null

    const load = useCallback(
        async (signal: AbortSignal): Promise<readonly CaredChannel[]> => {
            if (client === null || projectId === null) return []
            const [channels, connections, health] = await Promise.all([
                listChannels(client, projectId, signal),
                listPublisherConnections(client, projectId, signal),
                // The state of a connection still shows without what was last observed of it.
                workspaceId === null
                    ? []
                    : listChannelHealth(client, workspaceId, signal).catch(() => []),
            ])
            return channels
                .map(channel => ({
                    channel,
                    revision: (channel as { readonly revision?: number }).revision ?? 1,
                    standing: channelStanding(
                        channel,
                        connections.find(({ channelId }) => channelId === channel.id)?.state ??
                            null,
                        health.find(({ channelId }) => channelId === channel.id)?.state ?? null
                    ),
                }))
                .sort(
                    (one, other) =>
                        Number(one.channel.state === 'archived') -
                        Number(other.channel.state === 'archived')
                )
        },
        [client, projectId, workspaceId]
    )
    const query = useCachedQuery(projectId === null ? null : queryKeys.channelCare(projectId), load)
    const opened = query.data?.find(({ channel }) => channel.id === openedId) ?? null

    useEffect(() => {
        if (isAuthenticationError(query.error)) void expireSession()
    }, [query.error, expireSession])

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
            <ScreenHeader
                title={say('nav_channels')}
                onBack={onClose}
                action={{
                    icon: 'plus',
                    label: say('channel_add'),
                    onPress: () => router.push('/channel-new'),
                }}
            />
            {query.data === undefined ? (
                <View style={{ padding: 20 }}>
                    {query.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <ErrorBanner
                            message={
                                isTimeoutError(query.error)
                                    ? t('request_timeout')
                                    : t('api_request_failed')
                            }
                            onRetry={() => void query.refresh()}
                        />
                    )}
                </View>
            ) : (
                <FlatList
                    data={query.data}
                    keyExtractor={({ channel }) => channel.id}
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
                            icon="link"
                            title={say('channels_empty_title')}
                            description={say('channels_empty_description')}
                        />
                    }
                    renderItem={({ item }) => (
                        <ChannelLine item={item} onPress={() => setOpenedId(item.channel.id)} />
                    )}
                />
            )}
            {opened === null ? null : (
                <ChannelSheet
                    key={opened.channel.id}
                    item={opened}
                    onClose={() => setOpenedId(null)}
                />
            )}
        </SafeAreaView>
    )
}

function ChannelLine({
    item: { channel, standing },
    onPress,
}: {
    readonly item: CaredChannel
    readonly onPress: () => void
}) {
    const { say, theme, locale, connection } = useApp()
    const network = providerLabel(channel.profileId)
    // "Field Notes on LinkedIn" needs no "LinkedIn" under it.
    const second =
        network === null || channel.name.toLowerCase().endsWith(network.toLowerCase())
            ? null
            : network
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={[channel.name, second, standing && say(standing.word)]
                .filter(Boolean)
                .join(', ')}
            onPress={onPress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                minHeight: 72,
                paddingHorizontal: 20,
                paddingVertical: 10,
                backgroundColor: pressed ? theme.recessed : 'transparent',
                opacity: channel.state === 'archived' ? 0.55 : 1,
            })}>
            <ChannelAvatar
                name={channel.name}
                imageSource={channelAvatarSource({
                    channelId: channel.id,
                    imageUrl: channelImageUrl(channel),
                    serverUrl: connection?.serverUrl ?? null,
                    credentials: connection?.credentials ?? null,
                })}
                profileId={channel.profileId}
                size={44}
                showBadge
                backgroundColor={theme.recessed}
                foregroundColor={theme.ink}
            />
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                        ...contentTextStyle(channel.name),
                    }}>
                    {channel.name}
                </Text>
                <StandingLine standing={standing} />
            </View>
        </Pressable>
    )
}

function StandingLine({ standing }: { readonly standing: ChannelStanding | null }) {
    const { say, theme, locale } = useApp()
    const tones = { quiet: theme.muted, attention: theme.attention, danger: theme.danger }
    return (
        <Text
            style={{
                color: tones[standing?.tone ?? 'quiet'],
                fontFamily: fontFor(standing?.reconnect === true ? 500 : 400, locale),
                fontSize: 13,
            }}>
            {standing === null ? say('publication_new_manual_publication') : say(standing.word)}
        </Text>
    )
}

function ChannelSheet({
    item: { channel, revision, standing },
    onClose,
}: {
    readonly item: CaredChannel
    readonly onClose: () => void
}) {
    const { say, t, theme, client, projectId, expireSession } = useApp()
    const router = useRouter()
    const [page, setPage] = useState<'main' | 'name' | 'rhythm' | 'archive' | 'connect'>('main')
    const [name, setName] = useState(channel.name)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const archived = channel.state === 'archived'
    const canManage = (channel as { readonly canManage?: boolean }).canManage !== false

    async function change(work: () => Promise<void>, done: () => void) {
        if (projectId === null || busy) return
        setBusy(true)
        setError(null)
        try {
            await work()
            invalidateProjectQueries(projectId)
            done()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else {
                const refusal = channelRefusal(caught)
                setError(refusal === null ? t('pub_action_failed') : say(refusal))
                // It may have changed elsewhere: the next try starts from what it is now.
                invalidateProjectQueries(projectId)
            }
        } finally {
            setBusy(false)
        }
    }

    function archive(next: boolean) {
        if (client === null || projectId === null) return
        void change(
            () => setChannelArchived(client, projectId, { id: channel.id, revision }, next),
            () => {
                onClose()
                showToast(
                    next
                        ? say('channel_archived_success', { channel: channel.name })
                        : say('channel_restored_success', { channel: channel.name })
                )
            }
        )
    }

    const title =
        page === 'name'
            ? say('channel_rename')
            : page === 'rhythm'
              ? say('cadence_title', { channel: channel.name })
              : page === 'archive'
                ? say('channel_lifecycle_archive_title')
                : channel.name
    return (
        <BottomSheet
            visible
            onClose={onClose}
            title={title}
            canDismiss={() => !busy}
            onCloseRequest={() => {
                if (page === 'main') return false
                setPage('main')
                return true
            }}>
            {error === null ? null : <ErrorBanner message={error} />}
            {page === 'connect' ? (
                <ConnectPanel
                    channelId={channel.id}
                    network={channel.profileId}
                    onConnected={() => {
                        onClose()
                        showToast(say('channel_connected'))
                    }}
                />
            ) : page === 'rhythm' ? (
                <RhythmPanel channelId={channel.id} onSaved={() => setPage('main')} />
            ) : page === 'name' ? (
                <View style={{ gap: 12 }}>
                    <TextField
                        label={say('channel_name')}
                        value={name}
                        onChangeText={setName}
                        autoCapitalize="sentences"
                        editable={!busy}
                    />
                    <ActionButton
                        label={say('common_save')}
                        loading={busy}
                        disabled={busy || name.trim() === '' || name.trim() === channel.name}
                        onPress={() => {
                            if (client === null || projectId === null) return
                            void change(
                                () =>
                                    renameChannel(
                                        client,
                                        projectId,
                                        { id: channel.id, revision },
                                        name.trim()
                                    ),
                                () => {
                                    setPage('main')
                                    showToast(
                                        say('channel_renamed_success', { channel: name.trim() })
                                    )
                                }
                            )
                        }}
                    />
                </View>
            ) : page === 'archive' ? (
                <View style={{ gap: 12 }}>
                    <MutedText>{say('channel_lifecycle_archive_description')}</MutedText>
                    <ActionButton
                        label={say('channel_archive')}
                        variant="destructive"
                        loading={busy}
                        disabled={busy}
                        onPress={() => archive(true)}
                    />
                    <ActionButton
                        label={t('common_cancel')}
                        variant="ghost"
                        disabled={busy}
                        onPress={() => setPage('main')}
                    />
                </View>
            ) : (
                <View style={{ gap: 12 }}>
                    <StandingLine standing={standing} />
                    {standing?.reconnect === true && canManage ? (
                        <ActionButton
                            label={say('provider_connect_title', {
                                provider: providerLabel(channel.profileId) ?? channel.name,
                            })}
                            icon="link"
                            onPress={() => setPage('connect')}
                        />
                    ) : null}
                    {archived ? null : (
                        <ActionButton
                            label={say('nav_new_publication')}
                            icon="pen"
                            variant={standing?.reconnect === true ? 'secondary' : 'primary'}
                            onPress={() => {
                                onClose()
                                router.push({
                                    pathname: '/compose',
                                    params: { channelId: channel.id },
                                })
                            }}
                        />
                    )}
                    <View>
                        {archived ? null : (
                            <SettingsRow
                                icon={<SolarIcon name="clock" color={theme.muted} size={22} />}
                                label={say('cadence_action').replace(/…$/u, '')}
                                onPress={() => setPage('rhythm')}
                            />
                        )}
                        {canManage ? (
                            <SettingsRow
                                icon={<SolarIcon name="pen" color={theme.muted} size={22} />}
                                label={say('channel_rename')}
                                onPress={() => {
                                    setName(channel.name)
                                    setPage('name')
                                }}
                            />
                        ) : null}
                        {canManage ? (
                            <SettingsRow
                                icon={
                                    <SolarIcon
                                        name={archived ? 'restart' : 'folder'}
                                        color={theme.muted}
                                        size={22}
                                    />
                                }
                                label={archived ? say('channel_restore') : say('channel_archive')}
                                showChevron={false}
                                onPress={() => (archived ? archive(false) : setPage('archive'))}
                            />
                        ) : null}
                    </View>
                </View>
            )}
        </BottomSheet>
    )
}
