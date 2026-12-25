import type { Channel } from '@postdot/client'
import { gifUploadSupported } from '@postdot/core'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { FlatList, RefreshControl, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { providerLabel } from '../components/brand/provider-brand-marks'
import { ConnectPanel } from '../components/channels/ConnectPanel'
import { PlatformPanel } from '../components/channels/PlatformPanel'
import { RhythmPanel } from '../components/channels/RhythmPanel'
import { SharingPanel } from '../components/channels/SharingPanel'
import { ToolsSections } from '../components/channels/ToolsSections'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { Menu } from '../components/primitives/Menu'
import type { MenuItem, MenuProps } from '../components/primitives/menu-types'
import { ScreenHeader } from '../components/ScreenHeader'
import { showToast } from '../components/Toast'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import { useIdentityImage } from '../components/use-identity-image'
import {
    channelImageUrl,
    getProjectMembership,
    isAuthenticationError,
    isTimeoutError,
    listChannelHealth,
    listChannels,
    listPublisherConnections,
    readInstallationAccess,
} from '../lib/api'
import { askBefore, askName } from '../lib/ask'
import { readChatStatus } from '../lib/assistant-chat'
import {
    channelRefusal,
    channelStanding,
    deleteChannel,
    disconnectChannel,
    readGifUploads,
    renameChannel,
    setChannelArchived,
    setGifUpload,
    type ChannelStanding,
} from '../lib/channel-care'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** What the server says of a channel and the shared client type leaves out. */
interface ListedChannel extends Channel {
    readonly revision?: number
    readonly canManage?: boolean
    readonly websiteUrl?: string | null
    readonly execution?: { readonly kind: string; readonly contractId?: string }
}

type PanelKind = 'connect' | 'rhythm' | 'platform' | 'sharing'

const takesGifs = ({ execution }: ListedChannel) =>
    execution?.kind === 'built_in' && gifUploadSupported(execution.contractId ?? '')

interface CaredChannel {
    readonly channel: ListedChannel
    readonly revision: number
    readonly canEdit: boolean
    readonly canManage: boolean
    /** An account is connected now. */
    readonly connected: boolean
    readonly standing: ChannelStanding | null
}

/**
 * Where the project publishes: whether each channel works, its name and how
 * often it posts.
 */
export function ChannelsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, client, connection, projectId, projects, expireSession } = useApp()
    const router = useRouter()
    const [opened, setOpened] = useState<{
        readonly id: string
        readonly panel: PanelKind
    } | null>(null)
    const [busy, setBusy] = useState(false)
    const identity = useIdentityImage()
    const workspaceId = projects.find(({ id }) => id === projectId)?.workspaceId ?? null

    const load = useCallback(
        async (signal: AbortSignal): Promise<readonly CaredChannel[]> => {
            if (client === null || projectId === null) return []
            const [channels, connections, membership, health] = await Promise.all([
                listChannels(client, projectId, signal),
                listPublisherConnections(client, projectId, signal),
                getProjectMembership(client, projectId, signal),
                // The state of a connection still shows without what was last observed of it.
                workspaceId === null
                    ? []
                    : listChannelHealth(client, workspaceId, signal).catch(() => []),
            ])
            return channels
                .map(listed => {
                    const channel: ListedChannel = listed
                    return {
                        channel,
                        revision: channel.revision ?? 1,
                        canEdit: membership?.role !== 'viewer',
                        canManage: membership?.role !== 'viewer' && channel.canManage !== false,
                        connected:
                            connections.find(({ channelId }) => channelId === channel.id)?.state ===
                            'active',
                        standing: channelStanding(
                            channel,
                            connections.find(({ channelId }) => channelId === channel.id)?.state ??
                                null,
                            health.find(({ channelId }) => channelId === channel.id)?.state ?? null
                        ),
                    }
                })
                .sort(
                    (one, other) =>
                        Number(one.channel.state === 'archived') -
                        Number(other.channel.state === 'archived')
                )
        },
        [client, projectId, workspaceId]
    )
    const query = useCachedQuery(projectId === null ? null : queryKeys.channelCare(projectId), load)
    const inPanel = query.data?.find(({ channel }) => channel.id === opened?.id) ?? null

    // As in Studio, who runs the installation decides on GIFs, and the Assistant publishes by
    // itself only where its browser is on.
    const access = useCachedQuery(connection === null ? null : queryKeys.access(), signal =>
        readInstallationAccess(connection!, signal)
    )
    const browserLab = access.data?.enabledLabsFeatures.includes('assistant-browser') === true
    const chat = useCachedQuery(
        connection === null || !browserLab ? null : queryKeys.chatStatus(),
        () => readChatStatus(connection!)
    )
    const instructs = browserLab && chat.data?.browserEnabled === true
    const gifChannels =
        access.data?.isAdmin === true
            ? (query.data ?? [])
                  .filter(({ channel }) => channel.state === 'active' && takesGifs(channel))
                  .map(({ channel }) => channel.id)
            : []
    const gifs = useCachedQuery(
        client === null || projectId === null || gifChannels.length === 0
            ? null
            : queryKeys.channelGifs(projectId, gifChannels),
        () => readGifUploads(client!, projectId!, gifChannels)
    )

    useEffect(() => {
        if (isAuthenticationError(query.error)) void expireSession()
    }, [query.error, expireSession])

    async function change(work: () => Promise<void>, done: string) {
        if (projectId === null || busy) return
        setBusy(true)
        try {
            await work()
            showToast(done)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else
                showToast(
                    channelRefusal(caught)
                        .map(key => say(key))
                        .join(' ')
                )
        } finally {
            // Refused because it changed elsewhere, the next try starts from what it is now.
            invalidateProjectQueries(projectId)
            setBusy(false)
        }
    }

    function menuOf(item: CaredChannel): MenuProps['groups'] {
        if (client === null || projectId === null) return []
        const { channel, revision, standing, canEdit, canManage, connected } = item
        const kept = { id: channel.id, revision }
        const archived = channel.state === 'archived'
        const open = (panel: PanelKind) => () => setOpened({ id: channel.id, panel })
        const no = t('common_cancel')
        if (archived)
            return canManage
                ? [
                      [
                          {
                              id: 'restore',
                              icon: 'restart',
                              label: say('channel_restore'),
                              onPress: () =>
                                  void change(
                                      () => setChannelArchived(client, projectId, kept, false),
                                      say('channel_restored_success', { channel: channel.name })
                                  ),
                          },
                      ],
                      [
                          {
                              id: 'delete',
                              icon: 'trash',
                              destructive: true,
                              label: say('channel_delete_permanently'),
                              onPress: () =>
                                  askBefore(
                                      {
                                          title: say('channel_lifecycle_delete_title'),
                                          detail: `${channel.name}\n\n${say('channel_lifecycle_delete_description')}`,
                                          yes: say('channel_delete_permanently'),
                                          no,
                                      },
                                      () =>
                                          void change(
                                              () => deleteChannel(client, projectId, kept),
                                              say('channel_deleted_success', {
                                                  channel: channel.name,
                                              })
                                          )
                                  ),
                          },
                      ],
                  ]
                : []

        const use: MenuItem[] = []
        if (standing?.reconnect === true && canManage)
            use.push({
                id: 'connect',
                icon: 'plug',
                label: say('provider_connect_title', {
                    provider: providerLabel(channel.profileId) ?? channel.name,
                }),
                onPress: open('connect'),
            })
        if (canEdit)
            use.push({
                id: 'post',
                icon: 'plus',
                label: say('nav_new_publication'),
                onPress: () =>
                    router.push({ pathname: '/compose', params: { channelId: channel.id } }),
            })

        const settings: MenuItem[] = [
            {
                id: 'rhythm',
                icon: 'clock',
                label: say('cadence_action').replace(/…$/u, ''),
                onPress: open('rhythm'),
            },
        ]
        if (canManage) {
            settings.push({
                id: 'rename',
                icon: 'pen',
                label: say('channel_rename'),
                onPress: () =>
                    askName(
                        {
                            title: say('channel_lifecycle_rename_title'),
                            value: channel.name,
                            maxLength: 200,
                            yes: say('common_save'),
                            no,
                        },
                        name => {
                            if (name === channel.name) return
                            void change(
                                () => renameChannel(client, projectId, kept, name),
                                say('channel_renamed_success', { channel: name })
                            )
                        }
                    ),
            })
            // A platform shows its own mark: only what has none carries a picture.
            if (providerLabel(channel.profileId) === null) {
                const target = {
                    kind: 'channel',
                    projectId,
                    channelId: channel.id,
                    revision,
                } as const
                settings.push(
                    {
                        id: 'image',
                        icon: 'gallery',
                        label: say('identity_change_image'),
                        items: identity.imageGroups(target, channel).flat(),
                    },
                    {
                        id: 'website',
                        icon: 'link',
                        label: say('identity_website'),
                        onPress: () => identity.askWebsite(target, channel),
                    }
                )
            }
            if (channel.execution?.kind === 'manual')
                settings.push({
                    id: 'platform',
                    icon: 'layers',
                    label: say('channel_choose_platform'),
                    onPress: open('platform'),
                })
            if (instructs && channel.executionMode === 'manual')
                settings.push({
                    id: 'instruction',
                    icon: 'bot',
                    label: say('assistant_due_action'),
                    onPress: () =>
                        router.push({
                            pathname: '/channel-instruction',
                            params: { channelId: channel.id },
                        }),
                })
            const uploadsGifs = gifs.data?.[channel.id]
            if (uploadsGifs !== undefined) {
                const save = (next: boolean) =>
                    void change(
                        () => setGifUpload(client, projectId, channel.id, next),
                        say('project_client_saved')
                    )
                settings.push({
                    id: 'gif',
                    icon: 'repeat',
                    label: say('channel_gif_title'),
                    selected: uploadsGifs,
                    // Turning it on accepts somebody else's terms.
                    onPress: () =>
                        uploadsGifs
                            ? save(false)
                            : askBefore(
                                  {
                                      destructive: false,
                                      title: say('channel_gif_label'),
                                      detail: `${say('channel_gif_description')}\n\n${say('channel_gif_warning')}`,
                                      yes: say('two_factor_turn_on'),
                                      no,
                                  },
                                  () => save(true)
                              ),
                })
            }
        }
        if (canEdit)
            settings.push({
                id: 'share',
                icon: 'share',
                label: say('channel_share_action').replace(/…$/u, ''),
                onPress: open('sharing'),
            })

        const leave: MenuItem[] = []
        if (canManage && connected)
            leave.push({
                id: 'disconnect',
                icon: 'plug',
                destructive: true,
                label: say('publisher_disconnect'),
                onPress: () =>
                    askBefore(
                        {
                            title: t('channel_disconnect_title'),
                            detail: `${channel.name}\n\n${t('channel_disconnect_detail')}`,
                            yes: say('publisher_disconnect'),
                            no,
                        },
                        () =>
                            void change(
                                () => disconnectChannel(client, projectId, channel.id),
                                say('activity_account_disconnected_message')
                            )
                    ),
            })
        if (canManage)
            leave.push({
                id: 'archive',
                icon: 'folder',
                label: say('channel_archive'),
                onPress: () =>
                    askBefore(
                        {
                            title: say('channel_lifecycle_archive_title'),
                            detail: `${channel.name}\n\n${say('channel_lifecycle_archive_description')}`,
                            yes: say('channel_archive'),
                            no,
                        },
                        () =>
                            void change(
                                () => setChannelArchived(client, projectId, kept, true),
                                say('channel_archived_success', { channel: channel.name })
                            )
                    ),
            })
        return [use, settings, leave]
    }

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
                    ListFooterComponent={
                        <ToolsSections channels={query.data.map(({ channel }) => channel)} />
                    }
                    renderItem={({ item }) => (
                        <ChannelLine
                            item={item}
                            groups={menuOf(item)}
                            disabled={busy || identity.busy}
                        />
                    )}
                />
            )}
            {opened === null || inPanel === null ? null : (
                <ChannelPanel
                    key={`${opened.id}:${opened.panel}`}
                    panel={opened.panel}
                    item={inPanel}
                    onClose={() => setOpened(null)}
                />
            )}
        </SafeAreaView>
    )
}

function ChannelLine({
    item: { channel, standing },
    groups,
    disabled,
}: {
    readonly item: CaredChannel
    readonly groups: MenuProps['groups']
    readonly disabled: boolean
}) {
    const { say, theme, locale, connection } = useApp()
    const network = providerLabel(channel.profileId)
    // "Field Notes on LinkedIn" needs no "LinkedIn" under it.
    const second =
        network === null || channel.name.toLowerCase().endsWith(network.toLowerCase())
            ? null
            : network
    return (
        <Menu
            row
            label={[channel.name, second, standing && say(standing.word)]
                .filter(Boolean)
                .join(', ')}
            groups={groups}
            disabled={disabled || groups.every(items => items.length === 0)}
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 14,
                minHeight: 72,
                paddingHorizontal: 20,
                paddingVertical: 10,
                opacity: channel.state === 'archived' ? 0.55 : 1,
            }}>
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
        </Menu>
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

/** What is set with the list in view: an account, a rhythm, a platform, the projects it serves. */
function ChannelPanel({
    panel,
    item: { channel, canManage },
    onClose,
}: {
    readonly panel: PanelKind
    readonly item: CaredChannel
    readonly onClose: () => void
}) {
    const { say } = useApp()
    const titles = {
        connect: channel.name,
        rhythm: say('cadence_title', { channel: channel.name }),
        platform: say('channel_choose_platform_title', { channel: channel.name }),
        sharing: say('channel_share_title', { channel: channel.name }),
    }
    return (
        <BottomSheet visible onClose={onClose} title={titles[panel]}>
            {panel === 'connect' ? (
                <ConnectPanel
                    channelId={channel.id}
                    network={channel.profileId}
                    onConnected={() => {
                        onClose()
                        showToast(say('channel_connected'))
                    }}
                />
            ) : panel === 'rhythm' ? (
                <RhythmPanel channelId={channel.id} onSaved={onClose} />
            ) : panel === 'platform' ? (
                <PlatformPanel channel={channel} onDone={onClose} />
            ) : (
                <SharingPanel channel={channel} canManage={canManage} onGone={onClose} />
            )}
        </BottomSheet>
    )
}
