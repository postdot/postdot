import { channelNameExists, suggestChannelName } from '@postdot/core'
import type { ChannelProfileTemplate } from '@postdot/core/channel-rules'
import { useNavigation } from 'expo-router'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { BackHandler, FlatList, Pressable, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'

import { providerLabel } from '../components/brand/provider-brand-marks'
import { ProviderLogo } from '../components/brand/ProviderLogo'
import { ConnectAccount } from '../components/channels/ConnectAccount'
import { useNetworks } from '../components/channels/ConnectPanel'
import type { Report } from '../components/channels/RuleRows'
import { RulesParts } from '../components/channels/RulesParts'
import { RulesRequest } from '../components/channels/RulesRequest'
import { FormBody, useSending } from '../components/FormBody'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { platformPicture } from '../components/primitives/menu-types'
import { MenuRow } from '../components/primitives/MenuRow'
import { SegmentedControl } from '../components/primitives/SegmentedControl'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { listChannels } from '../lib/api'
import { askBefore } from '../lib/ask'
import { accountKind, addChannel, type AccountKind, type Network } from '../lib/channel-connect'
import { rulesFailure, type Rules } from '../lib/channel-rules'
import {
    creationRules,
    readStarters,
    startersFrom,
    templateDetail,
    templateLabel,
    templatePlatform,
} from '../lib/channel-templates'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const manualNetwork = 'manual-message'

/** Where a channel publishes: a network, by hand somewhere else, or with rules of its own. */
type Choice =
    | {
          readonly kind: 'network'
          readonly id: string
          readonly label: string
          readonly network: Network
      }
    | { readonly kind: 'manual' | 'custom'; readonly id: string; readonly label: string }

/** Where to publish, what to call it, then its account: a channel from the phone alone. */
export function AddChannelScreen({ onClose }: { readonly onClose: () => void }) {
    const { say } = useApp()
    const networks = useNetworks()
    const [choice, setChoice] = useState<Choice | null>(null)
    const [created, setCreated] = useState<{
        readonly id: string
        readonly name: string
        readonly account: AccountKind
    } | null>(null)
    const [step, setStep] = useState<Step>(firstStep)

    const leave = useCallback(() => {
        setStep(firstStep)
        setChoice(null)
    }, [])
    const inside = choice !== null && created === null
    const back = useCallback(() => {
        if (step.busy) return
        if (step.rules) setStep(current => ({ ...current, rules: false }))
        else if (!step.changed) leave()
        else
            askBefore(
                {
                    title: say('image_discard_title'),
                    detail: say('common_unsaved_changes'),
                    yes: say('editor_discard_changes'),
                    no: say('image_keep_editing_button'),
                },
                leave
            )
    }, [step, leave, say])
    // The ways back of the phone go one step back, like the arrow of the page.
    const navigation = useNavigation()
    useEffect(() => {
        navigation.setOptions({ gestureEnabled: !inside })
        if (!inside) return
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            back()
            return true
        })
        return () => subscription.remove()
    }, [navigation, inside, back])

    return (
        <Page
            title={
                created !== null
                    ? say('provider_connect_title', { provider: accountName(created) })
                    : choice === null
                      ? say('channel_choose_platform')
                      : step.rules
                        ? say('builder_configure_channel')
                        : say('channel_create_title')
            }
            onClose={inside ? back : onClose}
            query={networks}>
            {data =>
                choice === null ? (
                    <Networks networks={data} onChoose={setChoice} />
                ) : created === null ? (
                    <NewChannel
                        choice={choice}
                        networks={data}
                        step={step}
                        onStep={part => setStep(current => ({ ...current, ...part }))}
                        onCreated={(channel, account) => {
                            if (account === null) {
                                showToast(say('activity_channel_added_message'))
                                onClose()
                            } else setCreated({ ...channel, account })
                        }}
                    />
                ) : (
                    <Scrolled>
                        <ConnectAccount
                            channelId={created.id}
                            account={created.account}
                            onConnected={() => {
                                showToast(say('channel_connected'))
                                onClose()
                            }}
                        />
                    </Scrolled>
                )
            }
        </Page>
    )
}

/** Where the person is between naming the channel and having it. */
interface Step {
    /** What a post may hold is in view, not the name. */
    readonly rules: boolean
    /** Rules were changed: leaving would lose them. */
    readonly changed: boolean
    readonly busy: boolean
}
const firstStep: Step = { rules: false, changed: false, busy: false }

const accountName = ({
    name,
    account,
}: {
    readonly name: string
    readonly account: AccountKind
}): string => (account.kind === 'network' ? providerLabel(account.network) : null) ?? name

/** What is typed stays above the keyboard. */
function Scrolled({ children }: { readonly children: React.ReactNode }) {
    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 20, gap: 20 }}>
                {children}
            </ScrollView>
        </KeyboardAvoidingView>
    )
}

function Networks({
    networks,
    onChoose,
}: {
    readonly networks: readonly Network[]
    readonly onChoose: (choice: Choice) => void
}) {
    const { say, theme, locale } = useApp()
    const rows = useMemo<readonly Choice[]>(
        () => [
            ...networks
                .flatMap(network => {
                    const label = providerLabel(network.id)
                    return network.connection === null || label === null
                        ? []
                        : [{ kind: 'network' as const, id: network.id, label, network }]
                })
                .sort(
                    // What can connect right now comes first.
                    (one, other) =>
                        Number(other.network.connection?.ready) -
                            Number(one.network.connection?.ready) ||
                        one.label.localeCompare(other.label)
                ),
            { kind: 'manual' as const, id: manualNetwork, label: say('channel_manual_profile') },
            { kind: 'custom' as const, id: 'custom', label: say('channel_custom_profile') },
        ],
        [networks, say]
    )
    return (
        <FlatList
            data={rows}
            keyExtractor={({ id }) => id}
            contentContainerStyle={{ paddingBottom: 48 }}
            renderItem={({ item }) => (
                <Pressable
                    accessibilityRole="button"
                    onPress={() => onChoose(item)}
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
                        {item.kind === 'network' ? (
                            <ProviderLogo profileId={item.id} size={26} color={theme.ink} />
                        ) : (
                            <SolarIcon
                                name={item.kind === 'manual' ? 'pen' : 'code'}
                                color={theme.muted}
                                size={24}
                            />
                        )}
                    </View>
                    <View style={{ flex: 1, gap: 2 }}>
                        <Text
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(500, locale),
                                fontSize: 16,
                            }}>
                            {item.label}
                        </Text>
                        {item.kind === 'network' && item.network.connection?.ready === false ? (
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

function NewChannel({
    choice,
    networks,
    step,
    onStep,
    onCreated,
}: {
    readonly choice: Choice
    readonly networks: readonly Network[]
    readonly step: Step
    readonly onStep: (part: Partial<Step>) => void
    readonly onCreated: (
        channel: { readonly id: string; readonly name: string },
        account: AccountKind | null
    ) => void
}) {
    const { say, client, projectId } = useApp()
    const channels = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.channels(projectId),
        signal => listChannels(client!, projectId!, signal)
    )
    const starters = useCachedQuery(
        client === null || choice.kind === 'network' ? null : queryKeys.channelStarters(),
        () => readStarters(client!)
    )
    // Postdot's own templates are there without an answer.
    const { templates, manual } = starters.data ?? startersFrom([])
    const [templateId, setTemplateId] = useState(templates[0]!.id)
    const [edited, setEdited] = useState<Rules | null>(null)
    const [refused, setRefused] = useState<Readonly<Record<string, true>>>({})
    const [typed, setTyped] = useState<string | null>(null)
    const [nameError, setNameError] = useState<string | null>(null)
    const connectable = choice.kind === 'network' && choice.network.connection?.ready === true
    const [publishing, setPublishing] = useState<'automatic' | 'manual'>(
        connectable ? 'automatic' : 'manual'
    )
    const { busy, error, setError, send } = useSending(caught => rulesFailure(caught, say))

    const names = (channels.data ?? []).map(({ name }) => name)
    const suggested =
        choice.kind === 'custom'
            ? ''
            : suggestChannelName(
                  choice.kind === 'manual' ? say('channel_default_manual_name') : choice.label,
                  names,
                  (channels.data ?? []).filter(({ profileId }) => profileId === choice.id).length
              )
    const name = typed ?? suggested
    const starter =
        choice.kind === 'network'
            ? undefined
            : choice.kind === 'manual'
              ? manual
              : templates.find(({ id }) => id === templateId)?.profile
    const rules = edited ?? (starter === undefined ? null : creationRules(starter))

    const report: Report = useCallback((field, valid) => {
        setRefused(current => {
            if (valid !== Object.hasOwn(current, field)) return current
            const { [field]: _gone, ...others } = current
            return valid ? others : { ...current, [field]: true }
        })
    }, [])
    const change = (next: Rules) => {
        setError(null)
        setEdited(next)
        onStep({ changed: true })
    }

    /** Null once the name can be used. */
    function nameProblem(): string | null {
        if (name.trim() === '') return say('channel_name_required')
        return channelNameExists(name, names) ? say('channel_name_exists') : null
    }

    async function create() {
        if (client === null || projectId === null || busy) return
        const problem = nameProblem()
        setNameError(problem)
        if (problem !== null) {
            onStep({ rules: false })
            return
        }
        const profile =
            choice.kind === 'network'
                ? choice.id
                : choice.kind === 'manual'
                  ? (edited ?? manualNetwork)
                  : rules
        if (profile === null) return
        onStep({ busy: true })
        const done = await send(async () => {
            const channel = await addChannel(client, projectId, {
                name: name.trim(),
                profile,
                byHand: choice.kind === 'network' && publishing === 'manual',
            })
            invalidateProjectQueries(projectId)
            const account = accountKind(channel)
            const ready =
                account?.kind === 'http' ||
                networks.find(({ id }) => id === account?.network)?.connection?.ready === true
            onCreated(channel, ready ? account : null)
        })
        if (!done) onStep({ busy: false })
    }

    if (step.rules && rules !== null)
        return (
            <FormBody
                error={error}
                busy={busy}
                label={say('channel_create_button')}
                canSave={Object.keys(refused).length === 0 ? true : undefined}
                onSave={() => void create()}>
                <RulesParts rules={rules} disabled={busy} report={report} onChange={change} />
                <RulesRequest rules={rules} disabled={busy} report={report} onChange={change} />
            </FormBody>
        )

    return (
        <Scrolled>
            {error === null ? null : <ErrorBanner message={error} />}
            <TextField
                label={say('channel_name')}
                value={name}
                onChangeText={text => {
                    setTyped(text)
                    setNameError(null)
                }}
                placeholder={say('channel_name_placeholder')}
                {...(nameError === null ? {} : { error: nameError })}
                autoCapitalize="sentences"
                editable={!busy}
            />
            {choice.kind === 'network' ? (
                <NetworkPublishing
                    choice={choice}
                    publishing={publishing}
                    onChange={setPublishing}
                />
            ) : choice.kind === 'manual' ? (
                <MutedText>{say('channel_manual_creation_help')}</MutedText>
            ) : (
                <Template
                    templates={templates}
                    chosen={templateId}
                    networks={networks}
                    disabled={busy}
                    onChoose={id => {
                        if (id === templateId) return
                        const take = () => {
                            setTemplateId(id)
                            setEdited(null)
                            setError(null)
                            onStep({ changed: false })
                        }
                        if (edited === null) take()
                        else
                            askBefore(
                                {
                                    title: say('image_discard_title'),
                                    detail: say('common_unsaved_changes'),
                                    yes: say('editor_discard_changes'),
                                    no: say('image_keep_editing_button'),
                                },
                                take
                            )
                    }}
                />
            )}
            {choice.kind !== 'network' && starters.data === undefined && starters.error !== null ? (
                <ErrorBanner
                    message={say(refusalWord(starters.error))}
                    onRetry={() => void starters.refresh()}
                />
            ) : null}
            <ActionButton
                label={say('channel_create_button')}
                loading={busy}
                disabled={busy || name.trim() === ''}
                onPress={() => void create()}
            />
            {choice.kind === 'network' ? null : (
                <ActionButton
                    variant="secondary"
                    label={say('builder_configure_channel')}
                    icon="checklist"
                    disabled={busy || rules === null}
                    onPress={() => {
                        setError(null)
                        onStep({ rules: true })
                    }}
                />
            )}
        </Scrolled>
    )
}

/** Whether Postdot posts there or the person does, and what is missing for the first. */
function NetworkPublishing({
    choice: { id, network },
    publishing,
    onChange,
}: {
    readonly choice: Extract<Choice, { readonly kind: 'network' }>
    readonly publishing: 'automatic' | 'manual'
    readonly onChange: (publishing: 'automatic' | 'manual') => void
}) {
    const { say } = useApp()
    const platform = providerLabel(id) ?? id
    return (
        <>
            {network.connection?.ready === true ? (
                <SegmentedControl
                    label={say('channel_publishing')}
                    value={publishing}
                    onChange={onChange}
                    options={[
                        { value: 'automatic', label: say('channel_publishing_automatic') },
                        { value: 'manual', label: say('channel_publishing_by_hand') },
                    ]}
                />
            ) : (
                <MutedText>{say('channel_platform_setup_missing', { platform })}</MutedText>
            )}
            <MutedText>
                {publishing === 'automatic'
                    ? say('channel_provider_connection_help')
                    : say('channel_by_hand_platform_help', { platform })}
            </MutedText>
        </>
    )
}

/** What the rules of a custom channel start from: Postdot's own first, then the platforms. */
function Template({
    templates,
    chosen,
    networks,
    disabled,
    onChoose,
}: {
    readonly templates: readonly ChannelProfileTemplate[]
    readonly chosen: string
    readonly networks: readonly Network[]
    readonly disabled: boolean
    readonly onChoose: (id: string) => void
}) {
    const { say } = useApp()
    const items = templates.map(({ id }) => {
        const platform = templatePlatform(id)
        const label = templateLabel(id, say, providerLabel)
        return {
            id,
            label,
            platform,
            selected: id === chosen,
            ...(platform === null
                ? {}
                : { picture: platformPicture({ id: platform, name: label }) }),
            onPress: () => onChoose(id),
        }
    })
    const platform = templatePlatform(chosen)
    const missing =
        platform !== null && networks.find(({ id }) => id === platform)?.connection?.ready === false
    return (
        <View style={{ gap: 8 }}>
            <GroupedSection>
                <MenuRow
                    label={say('channel_starter_template')}
                    detail={templateLabel(chosen, say, providerLabel)}
                    disabled={disabled}
                    groups={[
                        items.filter(item => item.platform === null),
                        items
                            .filter(item => item.platform !== null)
                            .sort((one, other) => one.label.localeCompare(other.label)),
                    ]}
                />
            </GroupedSection>
            <MutedText>{templateDetail(chosen, say)}</MutedText>
            {missing ? (
                <MutedText>
                    {say('channel_platform_setup_missing', {
                        platform: templateLabel(chosen, say, providerLabel),
                    })}
                </MutedText>
            ) : null}
        </View>
    )
}
