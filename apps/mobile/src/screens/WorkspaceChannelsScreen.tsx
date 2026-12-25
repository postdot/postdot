import { useRouter } from 'expo-router'
import { useState } from 'react'
import { FlatList, RefreshControl, View } from 'react-native'

import { ChannelLine } from '../components/channels/ChannelLine'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { placePicture } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { EmptyState } from '../components/ui'
import { channelStanding } from '../lib/channel-care'
import { formatDate } from '../lib/dates'
import { EVERY_CLIENT, NO_CLIENT } from '../lib/project-overviews'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'
import {
    listClients,
    readWorkspaceChannels,
    servesClient,
    type WorkspaceChannels,
} from '../lib/workspaces'

type Listed = WorkspaceChannels['channels'][number]

/** Every channel of a workspace, whether it works, and the projects that publish to it. */
export function WorkspaceChannelsScreen({
    workspaceId,
    onClose,
}: {
    readonly workspaceId: string
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, client, projects, setProjectId } = useApp()
    const router = useRouter()
    const [clientId, setClientId] = useState(EVERY_CLIENT)
    const [archivedToo, setArchivedToo] = useState(false)
    const query = useCachedQuery(
        client === null ? null : queryKeys.workspaceChannels(workspaceId),
        () => readWorkspaceChannels(client!, workspaceId)
    )
    const clients = useCachedQuery(
        client === null ? null : queryKeys.workspaceClients(workspaceId),
        () => listClients(client!, workspaceId)
    )

    /** What is done to a channel is done from a project that uses it, where everything is. */
    const placesOf = ({ management, usages }: Listed) => {
        const manager = management.kind === 'project' ? management.project?.id : undefined
        const open = usages.filter(
            ({ projectId, state }) =>
                state === 'active' && projects.some(({ id }) => id === projectId)
        )
        return open.sort(
            (one, other) => Number(other.projectId === manager) - Number(one.projectId === manager)
        )
    }
    const noteOf = ({ management, usages, lapsesAt }: Listed) => {
        const manager = management.kind === 'project' ? management.project : null
        const using = usages.filter(({ state }) => state === 'active')
        const only = using.length === 1 ? using[0]! : null
        return [
            management.kind === 'workspace'
                ? say('channel_share_manager_workspace')
                : manager === null
                  ? say('channel_share_manager_other')
                  : say('channel_share_manager_project', { project: manager.name }),
            // The one that manages it, and nobody else, was just said.
            ...(using.length === 0 || (only !== null && only.projectId === manager?.id)
                ? []
                : only !== null
                  ? [say('channels_used_by', { projects: only.name })]
                  : [say('channels_used_by_count', { count: using.length })]),
            ...(lapsesAt === null
                ? []
                : [say('common_expires_on', { date: formatDate(locale, lapsesAt) })]),
        ].join('\n')
    }

    return (
        <Page title={say('nav_channels')} onClose={onClose} query={query}>
            {({ channels, clientOfProject }) => {
                const archived = channels.filter(({ state }) => state === 'archived').length
                const shown = channels.filter(
                    channel =>
                        (archivedToo || channel.state === 'active') &&
                        (clientId === EVERY_CLIENT ||
                            servesClient(
                                channel,
                                clientOfProject,
                                clientId === NO_CLIENT ? null : clientId
                            ))
                )
                const known = clients.data ?? []
                return (
                    <FlatList
                        data={shown}
                        keyExtractor={({ id }) => id}
                        contentContainerStyle={{ paddingBottom: 48 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => void query.refresh()}
                                tintColor={theme.action}
                            />
                        }
                        ListHeaderComponent={
                            known.length === 0 ? undefined : (
                                <View style={{ padding: 12 }}>
                                    <GroupedSection>
                                        <MenuRow
                                            label={say('clients_filter_label')}
                                            value={
                                                clientId === EVERY_CLIENT
                                                    ? say('nav_all_clients_label')
                                                    : (known.find(({ id }) => id === clientId)
                                                          ?.name ?? say('nav_no_client_label'))
                                            }
                                            groups={[
                                                [
                                                    {
                                                        id: EVERY_CLIENT,
                                                        name: say('nav_all_clients_label'),
                                                    },
                                                    {
                                                        id: NO_CLIENT,
                                                        name: say('nav_no_client_label'),
                                                    },
                                                ],
                                                known,
                                            ].map(choices =>
                                                choices.map(choice => ({
                                                    id: choice.id,
                                                    label: choice.name,
                                                    ...(choice.id !== EVERY_CLIENT &&
                                                    choice.id !== NO_CLIENT
                                                        ? { picture: placePicture(choice) }
                                                        : {}),
                                                    selected: choice.id === clientId,
                                                    onPress: () => setClientId(choice.id),
                                                }))
                                            )}
                                        />
                                    </GroupedSection>
                                </View>
                            )
                        }
                        ListEmptyComponent={
                            <EmptyState
                                icon="link"
                                title={say('workspace_channels_empty')}
                                description={say('workspace_channels_visibility')}
                            />
                        }
                        ListFooterComponent={
                            archived === 0 ? undefined : (
                                <View style={{ padding: 12 }}>
                                    <GroupedSection>
                                        <SettingsRow
                                            icon={
                                                <SolarIcon
                                                    name="folder"
                                                    color={theme.muted}
                                                    size={22}
                                                />
                                            }
                                            label={
                                                archivedToo
                                                    ? say('workspace_channels_hide_archived')
                                                    : say('workspace_channels_show_archived', {
                                                          count: archived,
                                                      })
                                            }
                                            showChevron={false}
                                            onPress={() => setArchivedToo(!archivedToo)}
                                        />
                                    </GroupedSection>
                                </View>
                            )
                        }
                        renderItem={({ item }) => (
                            <ChannelLine
                                channel={item}
                                standing={channelStanding(
                                    {
                                        state: item.state,
                                        executionMode: item.executionMode ?? 'automatic',
                                    },
                                    item.connectionState === 'none' ? null : item.connectionState,
                                    item.health
                                )}
                                note={noteOf(item)}
                                disabled={false}
                                groups={[
                                    placesOf(item).map(({ projectId, name }) => ({
                                        id: projectId,
                                        icon: 'layers',
                                        label: t('workspace_channel_open_in').replace(
                                            '{project}',
                                            name
                                        ),
                                        onPress: () => {
                                            void setProjectId(projectId)
                                            router.push('/channels')
                                        },
                                    })),
                                ]}
                            />
                        )}
                    />
                )
            }}
        </Page>
    )
}
