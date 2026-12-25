import type { Channel } from '@postdot/client'
import { channelSetChannelLimit, channelSetNameMaxLength } from '@postdot/core'
import { useCallback, useState } from 'react'
import { ScrollView, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { channelAvatarSource } from '../components/brand/channel-avatar-source'
import { ChannelAvatar } from '../components/brand/ChannelAvatar'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { channelImageUrl, isAuthenticationError, listChannels } from '../lib/api'
import {
    readChannelTools,
    saveSet,
    setOptions,
    toolRefusal,
    type KeptSet,
} from '../lib/channel-tools'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey } from '../lib/studio-messages'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** A named group of channels, chosen at once when writing a post. */
export function ChannelSetScreen({
    setId,
    onClose,
}: {
    /** Null makes a new one. */
    readonly setId: string | null
    readonly onClose: () => void
}) {
    const { say, client, projectId } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const load = useCallback(
        async (signal: AbortSignal) => {
            const [tools, channels] = await Promise.all([
                readChannelTools(client!, projectId!),
                listChannels(client!, projectId!, signal),
            ])
            return { tools, channels: channels.filter(({ state }) => state === 'active') }
        },
        [client, projectId]
    )
    const query = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.channelSetEditor(projectId),
        load
    )
    return (
        <Page
            title={setId === null ? say('channel_sets_add') : say('common_edit')}
            onClose={requestClose}
            query={query}>
            {({ tools, channels }) => (
                <SetForm
                    set={tools.sets.find(({ id }) => id === setId) ?? null}
                    channels={channels}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function SetForm({
    set,
    channels,
    onClose,
    setGuard,
}: {
    readonly set: KeptSet | null
    readonly channels: readonly Channel[]
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, client, connection, projectId, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    // What is being chosen is never replaced by an answer that comes later.
    const [began] = useState(set)
    const [name, setName] = useState(began?.name ?? '')
    const [chosen, setChosen] = useState<readonly string[]>(began?.channelIds ?? [])
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const before = began?.channelIds ?? []
    const dirty =
        name !== (began?.name ?? '') ||
        chosen.length !== before.length ||
        chosen.some(id => !before.includes(id))
    useUnsavedBack({ dirty, busy, onClose, setGuard })
    const options = setOptions(channels, [...new Set([...before, ...chosen])])

    async function save() {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        setError(null)
        try {
            await saveSet(
                client,
                projectId,
                { name: name.trim(), channelIds: chosen },
                // The newest revision: refused once, the next try is on what it became.
                set ?? began
            )
            showToast(say('project_client_saved'))
            onClose()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setError(say(toolRefusal(caught, studioKey('channel_sets_save_error'))))
        } finally {
            invalidateProjectQueries(projectId)
            setBusy(false)
        }
    }

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 24 }}>
                <TextField
                    label={say('channel_sets_name_label')}
                    placeholder={say('channel_sets_name_placeholder')}
                    value={name}
                    maxLength={channelSetNameMaxLength}
                    autoCapitalize="sentences"
                    editable={!busy}
                    onChangeText={setName}
                />
                {options.length === 0 ? null : (
                    <GroupedSection title={say('channel_sets_channels_label')}>
                        {options.map(option => {
                            const channel = channels.find(({ id }) => id === option.id)
                            const label = option.name ?? say('channel_sets_unavailable_channel')
                            return (
                                <SettingsRow
                                    key={option.id}
                                    label={label}
                                    selected={chosen.includes(option.id)}
                                    showChevron={false}
                                    disabled={
                                        busy ||
                                        (chosen.length >= channelSetChannelLimit &&
                                            !chosen.includes(option.id))
                                    }
                                    icon={
                                        <ChannelAvatar
                                            name={label}
                                            imageSource={channelAvatarSource({
                                                channelId: option.id,
                                                imageUrl: channelImageUrl(channel),
                                                serverUrl: connection?.serverUrl ?? null,
                                                credentials: connection?.credentials ?? null,
                                            })}
                                            {...(channel === undefined
                                                ? {}
                                                : { profileId: channel.profileId })}
                                            showBadge
                                            size={24}
                                            backgroundColor={theme.recessed}
                                            foregroundColor={theme.ink}
                                        />
                                    }
                                    onPress={() =>
                                        setChosen(now =>
                                            now.includes(option.id)
                                                ? now.filter(id => id !== option.id)
                                                : [...now, option.id]
                                        )
                                    }
                                />
                            )
                        })}
                    </GroupedSection>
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
                {error === null ? null : <ErrorBanner message={error} />}
                <ActionButton
                    label={say('common_save')}
                    loading={busy}
                    disabled={busy || !dirty || name.trim() === ''}
                    onPress={() => void save()}
                />
            </View>
        </KeyboardAvoidingView>
    )
}
