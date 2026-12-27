import type { Channel } from '@postdot/client'
import { gifUploadSupported, pastPostsLimits, type PastPostsRange } from '@postdot/core'
import { useRouter } from 'expo-router'
import { useCallback, useEffect, useRef, useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { providerLabel } from '../components/brand/provider-brand-marks'
import { ChannelLine } from '../components/channels/ChannelLine'
import { ConnectAccount } from '../components/channels/ConnectAccount'
import { PlatformPanel } from '../components/channels/PlatformPanel'
import { RhythmPanel } from '../components/channels/RhythmPanel'
import { SharingPanel } from '../components/channels/SharingPanel'
import { ToolsSections } from '../components/channels/ToolsSections'
import { LoadError } from '../components/LoadError'
import type { MenuItem, MenuProps } from '../components/primitives/menu-types'
import { SubPage } from '../components/primitives/SubPage'
import { ScreenHeader } from '../components/ScreenHeader'
import { showToast } from '../components/Toast'
import { EmptyState, LoadingRow } from '../components/ui'
import { useIdentityImage } from '../components/use-identity-image'
import {
    getProjectMembership,
    isAuthenticationError,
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
import { accountKind } from '../lib/channel-connect'
import { formatLocaleNumber } from '../lib/dates'
import { formatFileSize } from '../lib/media-library'
import {
    bringPastPosts,
    getPastPosts,
    listPastPosts,
    pastPostsMaximum,
    pastPostsProblem,
    pastPostsRefusal,
    pastPostsRunning,
    removePastPosts,
    stopPastPosts,
} from '../lib/past-posts'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'

/** What the server says of a channel and the shared client type leaves out. */
interface ListedChannel extends Channel {
    readonly revision?: number
    readonly canManage?: boolean
    readonly websiteUrl?: string | null
    readonly execution?: { readonly kind: string; readonly contractId?: string }
    readonly profileUpgradeAvailable?: boolean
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
    /** Connected in the last day to a network that lets its past posts be read. */
    readonly justConnected: boolean
}

/**
 * Where the project publishes: whether each channel works, its name and how
 * often it posts.
 */
export function ChannelsScreen({
    connect,
    onClose,
}: {
    /** The channel whose account is to be connected again: its panel is open at once. */
    readonly connect?: string
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, client, connection, projectId, projects, expireSession } =
        useApp()
    const router = useRouter()
    const [opened, setOpened] = useState<{
        readonly id: string
        readonly panel: PanelKind
    } | null>(connect === undefined ? null : { id: connect, panel: 'connect' })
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
            const recent = connections.filter(
                item =>
                    item.state === 'active' &&
                    Date.now() - ((item as { createdAt?: number }).createdAt ?? 0) < 86_400_000
            )
            // The offer is a kindness: without an answer the list comes without it.
            const offered = await Promise.all(
                recent.map(async ({ channelId }) =>
                    (await getPastPosts(client, projectId, channelId).catch(() => null))
                        ?.available === true
                        ? channelId
                        : null
                )
            )
            return channels
                .map(listed => {
                    const channel: ListedChannel = listed
                    return {
                        channel,
                        revision: channel.revision ?? 1,
                        canEdit: membership?.role !== 'viewer',
                        justConnected:
                            membership?.role !== 'viewer' && offered.includes(channel.id),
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

    const past = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.pastPosts(projectId),
        () => listPastPosts(client!, projectId!)
    )
    const [copyPictures, setCopyPictures] = useState(true)
    const arriving = past.data?.filter(item => pastPostsRunning(item.import)) ?? []
    const { refresh: refreshPast } = past
    useEffect(() => {
        if (arriving.length === 0) return
        const timer = setInterval(() => void refreshPast(), 2_000)
        return () => clearInterval(timer)
    }, [arriving.length, refreshPast])
    // An import tells nobody, so the lists are read again when one ends, and this page says it.
    // One asked for here may end before it was ever seen running.
    const awaited = useRef(new Set<string>())
    useEffect(() => {
        if (past.data === undefined || projectId === null) return
        for (const { channelId, import: last } of past.data) {
            if (pastPostsRunning(last)) {
                awaited.current.add(channelId)
                continue
            }
            if (!awaited.current.delete(channelId)) continue
            invalidateProjectQueries(projectId)
            if (last?.state === 'completed')
                showToast(
                    last.brought === 0
                        ? say('past_posts_none_note')
                        : `${say('past_posts_count_label')}: ${formatLocaleNumber(locale, last.brought)}`
                )
        }
    }, [past.data, projectId, say, locale])

    useEffect(() => {
        if (isAuthenticationError(query.error)) void expireSession()
    }, [query.error, expireSession])

    /** Without words when the row itself shows what it did. */
    /** Tells whether it went through. */
    async function change(work: () => Promise<void>, done: string | null): Promise<boolean> {
        if (projectId === null || busy) return false
        setBusy(true)
        try {
            await work()
            if (done !== null) showToast(done)
            return true
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else
                showToast(
                    channelRefusal(caught)
                        .map(key => say(key))
                        .join(' ')
                )
            return false
        } finally {
            // Refused because it changed elsewhere, the next try starts from what it is now.
            invalidateProjectQueries(projectId)
            setBusy(false)
        }
    }

    /** Says what will happen, or why it cannot, before anything is read from the network. */
    async function askPastPosts(channel: ListedChannel, range: PastPostsRange) {
        if (client === null || projectId === null || busy) return
        const network = providerLabel(channel.profileId) ?? channel.name
        const no = t('common_cancel')
        const title = say('past_posts_title', { channel: channel.name })
        setBusy(true)
        const status = await getPastPosts(client, projectId, channel.id)
            .catch((caught: unknown) => {
                if (isAuthenticationError(caught)) void expireSession()
                else showToast(say(refusalWord(caught)))
                return null
            })
            .finally(() => setBusy(false))
        if (status === null) return
        if (!status.available) {
            showToast(say(pastPostsRefusal(status.unavailable), { network }))
            return
        }
        const bring = (maximum?: number) =>
            void change(
                () =>
                    bringPastPosts(client, projectId, channel.id, {
                        range,
                        copyPictures,
                        ...(maximum === undefined ? {} : { maximum }),
                    }),
                null
            ).then(started => {
                if (started) awaited.current.add(channel.id)
                return refreshPast()
            })
        if (status.billed) {
            const note = say('past_posts_maximum_note', { network })
            askName(
                {
                    title: say('past_posts_maximum_label'),
                    detail: note,
                    value: '',
                    maxLength: 5,
                    keyboardType: 'number',
                    validate: typed => (pastPostsMaximum(typed) === null ? note : null),
                    yes: say('past_posts_start_label'),
                    no,
                },
                typed => {
                    const maximum = pastPostsMaximum(typed)
                    if (maximum !== null) bring(maximum)
                }
            )
            return
        }
        askBefore(
            {
                destructive: false,
                title,
                detail: [
                    say('past_posts_description'),
                    copyPictures
                        ? `${say('past_posts_pictures_label')}\n${say('past_posts_pictures_note', {
                              size: formatFileSize(status.limits.pictureBytes, locale),
                              network,
                          })}`
                        : null,
                    say('past_posts_audience_note'),
                ]
                    .filter(Boolean)
                    .join('\n\n'),
                yes: say('past_posts_start_label'),
                no,
            },
            () => bring()
        )
    }

    /** Two sentences side by side: what leaves Postdot, and that the network keeps it all. */
    async function askRemoval(channel: ListedChannel) {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        const status = await getPastPosts(client, projectId, channel.id)
            .catch((caught: unknown) => {
                showToast(say(refusalWord(caught)))
                return null
            })
            .finally(() => setBusy(false))
        if (status === null) return
        const counted = (count: number, label: string) =>
            `${formatLocaleNumber(locale, count)}  ${label}`
        askBefore(
            {
                title: say('past_posts_remove_title', { channel: channel.name }),
                detail: [
                    say('past_posts_remove_network_message', {
                        network: providerLabel(channel.profileId) ?? channel.name,
                    }),
                    [
                        counted(status.removes, say('past_posts_remove_count_label')),
                        ...(status.keeps === 0
                            ? []
                            : [counted(status.keeps, say('past_posts_remove_keeps_label'))]),
                    ].join('\n'),
                ].join('\n\n'),
                yes: say('past_posts_remove_action'),
                no: t('common_cancel'),
            },
            () =>
                void change(
                    () => removePastPosts(client, projectId, channel.id),
                    say('past_posts_removed_label')
                ).then(refreshPast)
        )
    }

    function pastPostsMenu(channel: ListedChannel): MenuItem[] {
        if (client === null || projectId === null || channel.executionMode === 'manual') return []
        const known = past.data?.find(({ channelId }) => channelId === channel.id)
        if (pastPostsRunning(known?.import))
            return [
                {
                    id: 'past-posts',
                    icon: 'history',
                    label: say('past_posts_action'),
                    items: [
                        {
                            id: 'past-posts-stop',
                            icon: 'close',
                            label: say('past_posts_stop_label'),
                            onPress: () =>
                                void change(
                                    () => stopPastPosts(client, projectId, channel.id),
                                    say('past_posts_stopped_note')
                                ).then(refreshPast),
                        },
                    ],
                },
            ]
        const range = (id: PastPostsRange, label: string): MenuItem => ({
            id: `past-posts-${id}`,
            label,
            onPress: () => void askPastPosts(channel, id),
        })
        return [
            {
                id: 'past-posts',
                icon: 'history',
                label: say('past_posts_action'),
                items: [
                    range('3_months', say('past_posts_range_months_label')),
                    range('1_year', say('past_posts_range_year_label')),
                    range(
                        'all',
                        say('past_posts_range_all_label', {
                            count: formatLocaleNumber(locale, pastPostsLimits.posts),
                        })
                    ),
                    {
                        id: 'past-posts-pictures',
                        label: say('past_posts_pictures_label'),
                        selected: copyPictures,
                        onPress: () => setCopyPictures(value => !value),
                    },
                ],
            },
            ...((known?.imported ?? 0) > 0
                ? [
                      {
                          id: 'past-posts-remove',
                          icon: 'trash',
                          label: say('past_posts_remove_action'),
                          onPress: () => void askRemoval(channel),
                      } satisfies MenuItem,
                  ]
                : []),
        ]
    }

    /** What the row says: past posts arriving or stopped on the way, newer rules, an offer. */
    function noteOf({ channel, justConnected, canManage }: CaredChannel): string {
        const known = past.data?.find(({ channelId }) => channelId === channel.id)
        if (known?.import && pastPostsRunning(known.import))
            return say('past_posts_row_label', {
                count: formatLocaleNumber(locale, known.import.brought),
            })
        if (known?.import?.state === 'failed')
            return say(pastPostsProblem(known.import.problem), {
                network: providerLabel(channel.profileId) ?? channel.name,
            })
        if (canManage && channel.state === 'active' && channel.profileUpgradeAvailable === true)
            return say('channel_rules_update_available')
        return justConnected && known === undefined && past.data !== undefined
            ? say('past_posts_offer_note')
            : ''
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
                id: 'rules',
                icon: 'checklist',
                label:
                    channel.profileUpgradeAvailable === true
                        ? say('channel_review_new_rules')
                        : say('builder_configure_channel'),
                onPress: () =>
                    router.push({
                        pathname: '/channel-rules',
                        params: { channelId: channel.id },
                    }),
            })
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

        const history = canEdit ? pastPostsMenu(channel) : []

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
        return [use, settings, history, leave]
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
                        <LoadError query={query} />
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
                            channel={item.channel}
                            standing={item.standing}
                            note={noteOf(item)}
                            groups={menuOf(item)}
                            disabled={busy || identity.busy}
                        />
                    )}
                />
            )}
            {opened === null ||
            inPanel === null ||
            (opened.panel === 'connect' && !inPanel.canManage) ? null : (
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
        <SubPage visible onClose={onClose} title={titles[panel]}>
            {panel === 'connect' ? (
                <ConnectAccount
                    channelId={channel.id}
                    account={accountKind(channel)}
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
        </SubPage>
    )
}
