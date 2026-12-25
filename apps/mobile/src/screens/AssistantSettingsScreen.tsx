import {
    assistantConnectionDisplayName,
    assistantProviderDisplayName,
    modelLabel,
} from '@postdot/core/assistant-models'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { RefreshControl, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ModelMark } from '../components/assistant/ModelMark'
import { ModelSheet } from '../components/assistant/ModelSheet'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { Menu } from '../components/primitives/Menu'
import type { MenuProps } from '../components/primitives/menu-types'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError, readInstallationAccess } from '../lib/api'
import { askBefore } from '../lib/ask'
import { readAssistantMemorySettings } from '../lib/assistant-memory'
import {
    deleteConnection,
    readAssistantSettings,
    readAssistantUsage,
    readComposerAssistSettings,
    readProjectGuidelineLimits,
    readTranscriptionSettings,
    readWebSearchSettings,
    saveAssistantSettings,
    saveConnection,
    type AssistantConnection,
    type AssistantLimits,
    type AssistantSettings,
    type AssistantSettingsInput,
} from '../lib/assistant-settings'
import { connectionProblem } from '../lib/assistant-settings-words'
import { formatLocaleNumber } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const LIMITS: readonly {
    readonly key: keyof AssistantLimits
    readonly label: StudioMessageKey
    readonly hint: StudioMessageKey
    readonly range: readonly [number, number]
}[] = [
    {
        key: 'maxRunning',
        label: studioKey('assistant_settings_max_running'),
        hint: studioKey('assistant_settings_max_running_hint'),
        range: [1, 50],
    },
    {
        key: 'maxTurns',
        label: studioKey('assistant_settings_max_turns'),
        hint: studioKey('assistant_settings_max_turns_hint'),
        range: [1, 50],
    },
    {
        key: 'answerTimeoutSeconds',
        label: studioKey('assistant_settings_timeout'),
        hint: studioKey('assistant_settings_timeout_hint'),
        range: [10, 900],
    },
    {
        key: 'retentionDays',
        label: studioKey('assistant_settings_retention'),
        hint: studioKey('assistant_settings_retention_hint'),
        range: [1, 3650],
    },
]

/** The services of models, the one used by default and the limits, for who runs the installation. */
export function AssistantSettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const router = useRouter()
    const settings = useCachedQuery(server === null ? null : queryKeys.assistantSettings(), () =>
        readAssistantSettings(server!)
    )
    return (
        <Page
            title={say('assistant_settings_title')}
            onClose={onClose}
            action={{
                icon: 'plus',
                label: say('assistant_connection_add'),
                onPress: () => router.push('/assistant/connection'),
            }}
            query={settings}>
            {data => (
                <Settings
                    settings={data}
                    refreshing={settings.isRefreshing}
                    onRefresh={() => void settings.refresh()}
                />
            )}
        </Page>
    )
}

function Settings({
    settings,
    refreshing,
    onRefresh,
}: {
    readonly settings: AssistantSettings
    readonly refreshing: boolean
    readonly onRefresh: () => void
}) {
    const { say, t, theme, locale, connection: server, expireSession } = useApp()
    const router = useRouter()
    const insets = useSafeAreaInsets()
    const [busy, setBusy] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)
    const [choosing, setChoosing] = useState(false)
    const [limits, setLimits] = useState<Partial<Record<keyof AssistantLimits, string>>>({})
    const compatible = say('assistant_settings_provider_compatible')
    const { connections } = settings
    const usable = connections.filter(({ enabled, models }) => enabled && models.length > 0)

    const access = useCachedQuery(server === null ? null : queryKeys.access(), signal =>
        readInstallationAccess(server!, signal)
    )
    const webSearchLabsOn =
        access.data?.enabledLabsFeatures.includes('assistant-web-search') === true
    const usage = useCachedQuery(server === null ? null : queryKeys.assistantUsage(), () =>
        readAssistantUsage(server!)
    )
    const composerAssist = useCachedQuery(
        server === null ? null : queryKeys.composerAssistSettings(),
        () => readComposerAssistSettings(server!)
    )
    const transcription = useCachedQuery(
        server === null ? null : queryKeys.transcriptionSettings(),
        () => readTranscriptionSettings(server!)
    )
    const webSearch = useCachedQuery(
        server === null || !webSearchLabsOn ? null : queryKeys.webSearchSettings(),
        () => readWebSearchSettings(server!)
    )
    const guidelineLimits = useCachedQuery(
        server === null ? null : queryKeys.guidelineLimits(),
        () => readProjectGuidelineLimits(server!)
    )
    const personalMemory = useCachedQuery(
        server === null ? null : queryKeys.assistantMemorySettings(),
        () => readAssistantMemorySettings(server!)
    )

    function refreshAll() {
        onRefresh()
        void usage.refresh()
        void composerAssist.refresh()
        void transcription.refresh()
        if (webSearchLabsOn) void webSearch.refresh()
        void guidelineLimits.refresh()
        void personalMemory.refresh()
    }

    async function change(work: () => Promise<AssistantSettings>, done: string) {
        if (busy) return
        setBusy(true)
        setProblem(null)
        try {
            queryCache.set(queryKeys.assistantSettings(), await work())
            queryCache.invalidate(queryKeys.chatStatus())
            showToast(done)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else {
                setProblem(say(connectionProblem(caught)))
            }
        } finally {
            setBusy(false)
        }
    }

    const save = (values: Partial<AssistantSettingsInput>) =>
        change(async () => {
            const { enabled, defaultConnectionId, defaultModel } = settings
            return saveAssistantSettings(server!, {
                enabled,
                defaultConnectionId,
                defaultModel,
                limits: settings.limits,
                ...values,
            })
        }, say('assistant_connection_saved'))

    const setEnabled = (connection: AssistantConnection, enabled: boolean) =>
        change(
            () =>
                saveConnection(server!, connection.id, {
                    provider: connection.provider,
                    label: connection.label,
                    baseUrl: connection.baseUrl,
                    models: [...connection.models],
                    contextWindow: connection.contextWindow,
                    enabled,
                }),
            say('assistant_connection_saved')
        )

    const menuOf = (connection: AssistantConnection, name: string): MenuProps['groups'] => {
        const count = connection.conversationCount
        const no = t('common_cancel')
        return [
            [
                {
                    id: 'edit',
                    icon: 'pen',
                    label: say('common_edit'),
                    onPress: () =>
                        router.push({
                            pathname: '/assistant/connection',
                            params: { id: connection.id },
                        }),
                },
                {
                    id: 'enabled',
                    label: say('assistant_connection_enabled'),
                    icon: 'plug',
                    selected: connection.enabled,
                    onPress: () => {
                        if (!connection.enabled || count === 0)
                            return void setEnabled(connection, !connection.enabled)
                        askBefore(
                            {
                                title: say('assistant_connection_disable_title', { name }),
                                detail: say('assistant_connection_disable_confirm', { count }),
                                yes: say('assistant_connection_disable_action'),
                                no,
                            },
                            () => void setEnabled(connection, false)
                        )
                    },
                },
            ],
            [
                {
                    id: 'remove',
                    icon: 'trash',
                    destructive: true,
                    label: say('assistant_connection_remove'),
                    onPress: () =>
                        askBefore(
                            {
                                title: say('assistant_connection_remove_title', { name }),
                                detail:
                                    count > 0
                                        ? say('assistant_connection_remove_confirm_used', { count })
                                        : say('assistant_connection_remove_confirm_unused'),
                                yes: say('assistant_connection_remove'),
                                no,
                            },
                            () =>
                                void change(
                                    () => deleteConnection(server!, connection.id),
                                    say('assistant_connection_removed')
                                )
                        ),
                },
            ],
        ]
    }

    const typed = LIMITS.map(({ key, range: [least, most] }) => {
        const text = limits[key] ?? String(settings.limits[key])
        const value = Number(text)
        return { key, text, value, valid: text !== '' && value >= least && value <= most }
    })
    const changed = typed.some(({ key, text }) => text !== String(settings.limits[key]))
    const chosen = connections.find(({ id }) => id === settings.defaultConnectionId)
    const standard = chosen?.models.find(({ id }) => id === settings.defaultModel)
    const defaultName =
        chosen && standard ? modelLabel(standard, chosen.provider) : settings.defaultModel
    const onLabel = say('access_state_enabled')
    const offLabel = say('assistant_reasoning_off')
    const usageValue =
        usage.data === undefined
            ? undefined
            : usage.data.budgets.automationsPaused
              ? say('automations_status_paused_label')
              : formatLocaleNumber(locale, usage.data.installation.totalTokens)
    const composerAssistValue =
        composerAssist.data === undefined
            ? undefined
            : composerAssist.data.enabled
              ? onLabel
              : offLabel
    const transcriptionValue =
        transcription.data === undefined
            ? undefined
            : transcription.data.enabled
              ? transcription.data.model || onLabel
              : offLabel
    const webSearchValue =
        webSearch.data === undefined
            ? undefined
            : webSearch.data.ready
              ? webSearch.data.provider === 'tinyfish'
                  ? 'TinyFish'
                  : 'SearXNG'
              : offLabel
    const memoryInstallValue = settings.memory.enabled ? onLabel : offLabel
    const guidelineLimitsValue =
        guidelineLimits.data === undefined
            ? undefined
            : formatList(locale, [
                  formatLocaleNumber(locale, guidelineLimits.data.maxEntries),
                  formatLocaleNumber(locale, guidelineLimits.data.maxCharacters),
              ])
    const personalMemoryValue =
        personalMemory.data === undefined
            ? undefined
            : personalMemory.data.active
              ? onLabel
              : offLabel

    return (
        <>
            <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
                <ScrollView
                    keyboardShouldPersistTaps="handled"
                    refreshControl={
                        <RefreshControl refreshing={refreshing} onRefresh={refreshAll} />
                    }
                    contentContainerStyle={{
                        padding: 20,
                        gap: 24,
                        paddingBottom: insets.bottom + 24,
                    }}>
                    {problem === null ? null : <ErrorBanner message={problem} />}
                    {settings.source === 'deployment' ? (
                        <Text
                            style={{
                                color: theme.muted,
                                fontFamily: fontFor(400, locale),
                                fontSize: 14,
                                lineHeight: 20,
                            }}>
                            {say('assistant_settings_deployment')}
                        </Text>
                    ) : null}
                    <GroupedSection>
                        <SwitchRow
                            label={say('assistant_settings_enabled')}
                            hint={
                                connections.length === 0
                                    ? say('assistant_settings_connection_note')
                                    : say('assistant_settings_enabled_description')
                            }
                            value={settings.enabled}
                            disabled={busy || (connections.length === 0 && !settings.enabled)}
                            onChange={enabled => void save({ enabled })}
                        />
                        {settings.enabled && usable.length > 0 ? (
                            <SettingsRow
                                label={say('assistant_default_model')}
                                value={defaultName}
                                onPress={() => setChoosing(true)}
                            />
                        ) : null}
                    </GroupedSection>

                    <GroupedSection title={say('assistant_connections_title')}>
                        {connections.map(connection => {
                            const name = assistantConnectionDisplayName(connection, compatible)
                            const about = [
                                connection.id === chosen?.id
                                    ? say('assistant_connection_default_badge')
                                    : '',
                                connection.enabled
                                    ? ''
                                    : say('assistant_connection_disabled_badge'),
                                say('assistant_connection_models_count', {
                                    count: connection.models.length,
                                }),
                                connection.provider === 'openai-compatible'
                                    ? connection.baseUrl
                                    : assistantProviderDisplayName(
                                            connection.provider,
                                            compatible
                                        ) === name
                                      ? ''
                                      : assistantProviderDisplayName(
                                            connection.provider,
                                            compatible
                                        ),
                            ].filter(part => part !== '')
                            return (
                                <Menu
                                    row
                                    key={connection.id}
                                    label={name}
                                    disabled={busy}
                                    groups={menuOf(connection, name)}
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 60,
                                        paddingHorizontal: 16,
                                        paddingVertical: 10,
                                    }}>
                                    <View style={{ opacity: connection.enabled ? 1 : 0.4 }}>
                                        <ModelMark
                                            connection={connection}
                                            model={undefined}
                                            size={22}
                                        />
                                    </View>
                                    <View style={{ flex: 1, gap: 2 }}>
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                color: theme.ink,
                                                fontFamily: fontFor(500, locale),
                                                fontSize: 15,
                                            }}>
                                            {name}
                                        </Text>
                                        <Text
                                            numberOfLines={2}
                                            style={{
                                                color: theme.muted,
                                                fontFamily: fontFor(400, locale),
                                                fontSize: 13,
                                                lineHeight: 18,
                                            }}>
                                            {about.join(', ')}
                                        </Text>
                                    </View>
                                    <SolarIcon name="dots" color={theme.muted} size={20} />
                                </Menu>
                            )
                        })}
                        <SettingsRow
                            icon={<SolarIcon name="plus" color={theme.ink} size={20} />}
                            label={say('assistant_connection_add')}
                            showChevron={false}
                            onPress={() => router.push('/assistant/connection')}
                        />
                    </GroupedSection>

                    {settings.enabled ? (
                        <View style={{ gap: 16 }}>
                            <Text
                                accessibilityRole="header"
                                style={{
                                    paddingHorizontal: 4,
                                    color: theme.muted,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 13,
                                }}>
                                {say('assistant_settings_limits')}
                            </Text>
                            {LIMITS.map(({ key, label, hint }, index) => (
                                <TextField
                                    key={key}
                                    label={say(label)}
                                    hint={say(hint)}
                                    keyboardType="number-pad"
                                    value={typed[index]!.text}
                                    {...(typed[index]!.valid
                                        ? {}
                                        : { error: say('settings_limits_out_of_range') })}
                                    onChangeText={text =>
                                        setLimits(now => ({
                                            ...now,
                                            [key]: text.replace(/\D/gu, ''),
                                        }))
                                    }
                                />
                            ))}
                            {changed ? (
                                <ActionButton
                                    label={say('common_save')}
                                    loading={busy}
                                    disabled={typed.some(({ valid }) => !valid)}
                                    onPress={() =>
                                        void save({
                                            limits: Object.fromEntries(
                                                typed.map(({ key, value }) => [key, value])
                                            ) as unknown as AssistantLimits,
                                        }).then(() => setLimits({}))
                                    }
                                />
                            ) : null}
                        </View>
                    ) : null}

                    <GroupedSection title={say('installation_assistant_title')}>
                        <SettingsRow
                            label={say('assistant_budgets_title')}
                            {...(usageValue === undefined ? {} : { value: usageValue })}
                            onPress={() => router.push('/assistant/budgets')}
                        />
                        <SettingsRow
                            label={say('composer_assist_settings_title')}
                            {...(composerAssistValue === undefined
                                ? {}
                                : { value: composerAssistValue })}
                            onPress={() => router.push('/assistant/writing-help')}
                        />
                        <SettingsRow
                            label={say('transcription_settings_title')}
                            {...(transcriptionValue === undefined
                                ? {}
                                : { value: transcriptionValue })}
                            onPress={() => router.push('/assistant/transcription')}
                        />
                        {webSearchLabsOn ? (
                            <SettingsRow
                                label={say('web_search_settings_title')}
                                {...(webSearchValue === undefined ? {} : { value: webSearchValue })}
                                onPress={() => router.push('/assistant/web-search')}
                            />
                        ) : null}
                        <SettingsRow
                            label={say('memory_settings_title')}
                            value={memoryInstallValue}
                            onPress={() => router.push('/assistant/memory-settings')}
                        />
                        <SettingsRow
                            label={say('guideline_settings_title')}
                            {...(guidelineLimitsValue === undefined
                                ? {}
                                : { value: guidelineLimitsValue })}
                            onPress={() => router.push('/assistant/guideline-limits')}
                        />
                    </GroupedSection>

                    <GroupedSection>
                        <SettingsRow
                            label={say('nav_preferences_assistant_memory')}
                            {...(personalMemoryValue === undefined
                                ? {}
                                : { value: personalMemoryValue })}
                            onPress={() => router.push('/assistant/memory')}
                        />
                    </GroupedSection>
                </ScrollView>
            </KeyboardAvoidingView>
            <ModelSheet
                visible={choosing}
                connections={usable}
                chosen={{
                    connectionId: settings.defaultConnectionId,
                    model: settings.defaultModel,
                }}
                onClose={() => setChoosing(false)}
                onChoose={({ connectionId, model }) => {
                    setChoosing(false)
                    void save({ defaultConnectionId: connectionId, defaultModel: model })
                }}
            />
        </>
    )
}
