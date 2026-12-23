import { useMemo, useState } from 'react'
import { FlatList, Pressable, ScrollView, Text, View } from 'react-native'

import { providerLabel } from '../components/brand/provider-brand-marks'
import { ProviderLogo } from '../components/brand/ProviderLogo'
import { ConnectPanel, useNetworks } from '../components/channels/ConnectPanel'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { SegmentedControl } from '../components/primitives/SegmentedControl'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { addChannel, type Network } from '../lib/channel-connect'
import { invalidateProjectQueries } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'

const manualNetwork = 'manual-message'

/** Where to publish, what to call it, then its account: a channel from the phone alone. */
export function AddChannelScreen({ onClose }: { readonly onClose: () => void }) {
    const { say } = useApp()
    const networks = useNetworks()
    const [network, setNetwork] = useState<Network | null>(null)
    const [created, setCreated] = useState<{
        readonly id: string
        readonly name: string
    } | null>(null)
    const platform = network === null ? null : (providerLabel(network.id) ?? null)

    return (
        <Page
            title={
                created !== null && platform !== null
                    ? say('provider_connect_title', { provider: platform })
                    : network === null
                      ? say('channel_choose_platform')
                      : say('channel_create_title')
            }
            onClose={() => (network === null || created !== null ? onClose() : setNetwork(null))}
            query={networks}>
            {data =>
                network === null ? (
                    <Networks networks={data} onChoose={setNetwork} />
                ) : (
                    <ScrollView
                        keyboardShouldPersistTaps="handled"
                        contentContainerStyle={{ padding: 20, gap: 20 }}>
                        {created === null ? (
                            <Details
                                network={network}
                                onCreated={(channel, connects) => {
                                    if (connects) setCreated(channel)
                                    else onClose()
                                }}
                            />
                        ) : (
                            <ConnectPanel
                                channelId={created.id}
                                network={network.id}
                                onConnected={() => {
                                    showToast(say('channel_connected'))
                                    onClose()
                                }}
                            />
                        )}
                    </ScrollView>
                )
            }
        </Page>
    )
}

function Networks({
    networks,
    onChoose,
}: {
    readonly networks: readonly Network[]
    readonly onChoose: (network: Network) => void
}) {
    const { say, theme, locale } = useApp()
    const rows = useMemo(
        () => [
            ...networks
                .flatMap(network => {
                    const label = providerLabel(network.id)
                    return network.connection === null || label === null ? [] : [{ network, label }]
                })
                .sort(
                    // What can connect right now comes first.
                    (one, other) =>
                        Number(other.network.connection?.ready) -
                            Number(one.network.connection?.ready) ||
                        one.label.localeCompare(other.label)
                ),
            {
                network: { id: manualNetwork, connection: null },
                label: say('channel_manual_profile'),
            },
        ],
        [networks, say]
    )
    return (
        <FlatList
            data={rows}
            keyExtractor={({ network }) => network.id}
            contentContainerStyle={{ paddingBottom: 48 }}
            renderItem={({ item: { network, label } }) => (
                <Pressable
                    accessibilityRole="button"
                    onPress={() => onChoose(network)}
                    style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 16,
                        minHeight: 60,
                        paddingHorizontal: 20,
                        paddingVertical: 8,
                        backgroundColor: pressed ? theme.recessed : 'transparent',
                    })}>
                    <View style={{ width: 28, alignItems: 'center' }}>
                        {network.id === manualNetwork ? (
                            <SolarIcon name="pen" color={theme.muted} size={24} />
                        ) : (
                            <ProviderLogo profileId={network.id} size={26} color={theme.ink} />
                        )}
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(500, locale),
                                fontSize: 16,
                            }}>
                            {label}
                        </Text>
                        {network.connection?.ready === false ? (
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                }}>
                                {say('channel_platform_manual')}
                            </Text>
                        ) : null}
                    </View>
                </Pressable>
            )}
        />
    )
}

function Details({
    network,
    onCreated,
}: {
    readonly network: Network
    readonly onCreated: (
        channel: { readonly id: string; readonly name: string },
        connects: boolean
    ) => void
}) {
    const { say, t, client, projectId, expireSession } = useApp()
    const platform = providerLabel(network.id)
    const connectable = network.connection?.ready === true
    const [name, setName] = useState(platform ?? '')
    const [publishing, setPublishing] = useState<'automatic' | 'manual'>(
        connectable ? 'automatic' : 'manual'
    )
    const [busy, setBusy] = useState(false)
    const [failed, setFailed] = useState(false)

    async function create() {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        setFailed(false)
        try {
            const channel = await addChannel(client, projectId, {
                name: name.trim(),
                network: network.id,
                byHand: publishing === 'manual' && network.id !== manualNetwork,
            })
            invalidateProjectQueries(projectId)
            onCreated(channel, publishing === 'automatic')
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setFailed(true)
        } finally {
            setBusy(false)
        }
    }

    return (
        <>
            {failed ? <ErrorBanner message={t('pub_action_failed')} /> : null}
            <TextField
                label={say('channel_name')}
                value={name}
                onChangeText={setName}
                placeholder={say('channel_name_placeholder')}
                autoCapitalize="sentences"
                editable={!busy}
            />
            {connectable ? (
                <SegmentedControl
                    label={say('channel_publishing')}
                    value={publishing}
                    onChange={setPublishing}
                    options={[
                        { value: 'automatic', label: say('channel_publishing_automatic') },
                        { value: 'manual', label: say('channel_publishing_by_hand') },
                    ]}
                />
            ) : null}
            {network.connection?.ready === false && platform !== null ? (
                <MutedText>{say('channel_platform_setup_missing', { platform })}</MutedText>
            ) : null}
            <MutedText>
                {publishing === 'automatic'
                    ? say('channel_provider_connection_help')
                    : platform === null
                      ? say('channel_manual_creation_help')
                      : say('channel_by_hand_platform_help', { platform })}
            </MutedText>
            <ActionButton
                label={say('channel_add')}
                loading={busy}
                disabled={busy || name.trim() === ''}
                onPress={() => void create()}
            />
        </>
    )
}
