import {
    assistantMemoryChannelsMax,
    assistantMemoryStatementMaxLength,
    assistantMemoryTopics,
    type AssistantMemoryTopic,
} from '@postdot/core'
import { assistantMemoryAllProjectsScope } from '@postdot/core/assistant-settings-forms'
import { useState } from 'react'
import { ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { MenuRow } from '../components/primitives/MenuRow'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner, LoadingRow } from '../components/ui'
import { channelImageUrl, isAuthenticationError, listChannels } from '../lib/api'
import {
    listAssistantMemories,
    memoryProblem,
    memoryTopics,
    saveAssistantMemory,
    updateAssistantMemory,
    type AssistantMemory,
} from '../lib/assistant-memory'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** Add or edit one saved personal preference for the Assistant. */
export function AssistantMemoryEditScreen({
    memoryId,
    onClose,
}: {
    /** Null adds a new preference. */
    readonly memoryId: string | null
    readonly onClose: () => void
}) {
    const { say, connection: server } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const memories = useCachedQuery(
        server === null || memoryId === null ? null : queryKeys.assistantMemories(),
        () => listAssistantMemories(server!)
    )
    const title = memoryId === null ? say('memory_add') : say('common_edit')

    if (memoryId === null) {
        return (
            <Page
                title={title}
                onClose={requestClose}
                query={{ data: true, error: null, refresh: async () => true }}>
                {() => <MemoryEditForm editing={null} onClose={onClose} setGuard={setGuard} />}
            </Page>
        )
    }

    return (
        <Page title={title} onClose={requestClose} query={memories}>
            {data => (
                <MemoryEditForm
                    editing={data.memories.find(item => item.id === memoryId) ?? null}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function MemoryEditForm({
    editing,
    onClose,
    setGuard,
}: {
    readonly editing: AssistantMemory | null
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, locale, connection: server, client, projects, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [statement, setStatement] = useState(editing?.statement ?? '')
    const [topic, setTopic] = useState<AssistantMemoryTopic>(editing?.topic ?? 'tone')
    const [scope, setScope] = useState<string>(
        editing?.projectId ?? assistantMemoryAllProjectsScope
    )
    const [channelIds, setChannelIds] = useState<readonly string[]>(editing?.channelIds ?? [])
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)

    const initialChannels = editing?.channelIds ?? []
    const channelsChanged =
        channelIds.length !== initialChannels.length ||
        channelIds.some(id => !initialChannels.includes(id))
    const dirty =
        editing === null
            ? statement.trim() !== '' ||
              topic !== 'tone' ||
              scope !== assistantMemoryAllProjectsScope ||
              channelIds.length > 0
            : statement !== editing.statement ||
              topic !== editing.topic ||
              scope !== (editing.projectId ?? assistantMemoryAllProjectsScope) ||
              channelsChanged

    useUnsavedBack({ dirty, busy: pending, onClose, setGuard })

    const channels = useCachedQuery(
        client === null || scope === assistantMemoryAllProjectsScope
            ? null
            : queryKeys.channels(scope),
        signal => listChannels(client!, scope, signal)
    )
    const activeChannels = (channels.data ?? []).filter(channel => channel.state === 'active')
    // Keep channels already attached to this preference visible even if archived, so they can be unchecked.
    const extraChannels =
        editing?.projectId === scope && editing.channels !== null
            ? editing.channels.filter(
                  saved => !activeChannels.some(active => active.id === saved.id)
              )
            : []
    const channelRows = [
        ...activeChannels.map(channel => ({
            id: channel.id,
            name: channel.name,
            imageUrl: channelImageUrl(channel),
        })),
        ...extraChannels.map(channel => ({
            id: channel.id,
            name: channel.name,
            imageUrl: null as string | null,
        })),
    ]
    const scopeLabel =
        scope === assistantMemoryAllProjectsScope
            ? say('memory_scope_all')
            : say('memory_scope_project', {
                  project: projects.find(project => project.id === scope)?.name ?? scope,
              })

    function toggleChannel(id: string) {
        setChannelIds(previous => {
            if (previous.includes(id)) return previous.filter(item => item !== id)
            if (previous.length >= assistantMemoryChannelsMax) return previous
            return [...previous, id]
        })
        setProblem(null)
    }

    async function save() {
        if (pending || server === null || statement.trim() === '') return
        setPending(true)
        setProblem(null)
        const projectId = scope === assistantMemoryAllProjectsScope ? null : scope
        const chosenChannels =
            projectId === null || channelIds.length === 0 ? null : [...channelIds]
        try {
            if (editing === null) {
                await saveAssistantMemory(server, {
                    projectId,
                    topic,
                    statement,
                    channelIds: chosenChannels,
                })
            } else {
                await updateAssistantMemory(server, editing.id, {
                    projectId,
                    topic,
                    statement,
                    channelIds: chosenChannels,
                    revision: editing.revision,
                })
            }
            queryCache.invalidate(queryKeys.assistantMemories())
            queryCache.invalidate(queryKeys.assistantMemorySettings())
            showToast(say('memory_saved'))
            onClose()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say(memoryProblem(caught)))
        } finally {
            setPending(false)
        }
    }

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 24 }}>
                <TextField
                    multiline
                    label={say('memory_statement_label')}
                    placeholder={say('memory_statement_placeholder')}
                    hint={say('memory_statement_hint')}
                    maxLength={assistantMemoryStatementMaxLength}
                    autoCapitalize="sentences"
                    editable={!pending}
                    value={statement}
                    onChangeText={text => {
                        setStatement(text)
                        setProblem(null)
                    }}
                />

                <GroupedSection>
                    <MenuRow
                        label={say('memory_topic_label')}
                        value={say(memoryTopics[topic])}
                        disabled={pending}
                        groups={[
                            assistantMemoryTopics.map(item => ({
                                id: item,
                                label: say(memoryTopics[item]),
                                selected: item === topic,
                                onPress: () => {
                                    setTopic(item)
                                    setProblem(null)
                                },
                            })),
                        ]}
                    />
                    <MenuRow
                        label={say('memory_scope_label')}
                        value={scopeLabel}
                        disabled={pending}
                        groups={[
                            [
                                {
                                    id: assistantMemoryAllProjectsScope,
                                    label: say('memory_scope_all'),
                                    selected: scope === assistantMemoryAllProjectsScope,
                                    onPress: () => {
                                        setScope(assistantMemoryAllProjectsScope)
                                        setChannelIds([])
                                        setProblem(null)
                                    },
                                },
                                ...projects.map(project => ({
                                    id: project.id,
                                    label: say('memory_scope_project', { project: project.name }),
                                    selected: scope === project.id,
                                    onPress: () => {
                                        setScope(project.id)
                                        setChannelIds([])
                                        setProblem(null)
                                    },
                                })),
                            ],
                        ]}
                    />
                </GroupedSection>

                {scope === assistantMemoryAllProjectsScope ? null : (
                    <View style={{ gap: 8 }}>
                        {channels.data === undefined && channels.error === null ? (
                            <LoadingRow label={say('common_loading')} />
                        ) : channelRows.length === 0 ? null : (
                            <>
                                <GroupedSection title={say('memory_channels_label')}>
                                    {channelRows.map(channel => {
                                        const selected = channelIds.includes(channel.id)
                                        const atCap =
                                            channelIds.length >= assistantMemoryChannelsMax &&
                                            !selected
                                        return (
                                            <SettingsRow
                                                key={channel.id}
                                                label={channel.name}
                                                selected={selected}
                                                showChevron={false}
                                                disabled={pending || atCap}
                                                icon={
                                                    <ChannelAvatar
                                                        name={channel.name}
                                                        imageSource={channelAvatarSource({
                                                            channelId: channel.id,
                                                            imageUrl: channel.imageUrl,
                                                            serverUrl: server?.serverUrl ?? null,
                                                            credentials:
                                                                server?.credentials ?? null,
                                                        })}
                                                        size={24}
                                                        backgroundColor={theme.recessed}
                                                        foregroundColor={theme.ink}
                                                    />
                                                }
                                                onPress={() => toggleChannel(channel.id)}
                                            />
                                        )
                                    })}
                                </GroupedSection>
                                <Text
                                    style={{
                                        paddingHorizontal: 4,
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        lineHeight: 18,
                                    }}>
                                    {say('memory_channels_hint')}
                                </Text>
                            </>
                        )}
                    </View>
                )}
            </ScrollView>

            <View
                style={{
                    gap: 10,
                    paddingHorizontal: 20,
                    paddingTop: 10,
                    paddingBottom: insets.bottom + 12,
                    backgroundColor: theme.background,
                }}>
                {problem === null ? null : <ErrorBanner message={problem} />}
                <ActionButton
                    label={say('common_save')}
                    loading={pending}
                    disabled={pending || !dirty || statement.trim() === ''}
                    onPress={() => void save()}
                />
            </View>
        </KeyboardAvoidingView>
    )
}
