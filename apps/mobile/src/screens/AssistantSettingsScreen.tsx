import {
    assistantConnectionDisplayName,
    assistantProviderDisplayName,
    modelLabel,
} from '@postdot/core/assistant-models'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { RefreshControl, Text, View } from 'react-native'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ModelMark } from '../components/assistant/ModelMark'
import { ModelPage } from '../components/assistant/ModelPage'
import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { Menu } from '../components/primitives/Menu'
import type { MenuProps } from '../components/primitives/menu-types'
import { PageScroll } from '../components/primitives/PageScroll'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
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
    readTranscriptionSettings,
    readWebSearchSettings,
    saveAssistantSettings,
    saveConnection,
    type AssistantConnection,
    type AssistantSettings,
    type AssistantSettingsInput,
} from '../lib/assistant-settings'
import { connectionProblem } from '../lib/assistant-settings-words'
import { formatList } from '../lib/list-format'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** Assistant settings hub: personal memory, models and providers, and installation controls. */
export function AssistantSettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const router = useRouter()
    const settings = useCachedQuery(server === null ? null : queryKeys.assistantSettings(), () =>
        readAssistantSettings(server!)
    )
    return (
        <Page
            title={say('assistant_title')}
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
            else setProblem(say(connectionProblem(caught)))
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

    const chosen = connections.find(({ id }) => id === settings.defaultConnectionId)
    const standard = chosen?.models.find(({ id }) => id === settings.defaultModel)
    const defaultName =
        chosen && standard ? modelLabel(standard, chosen.provider) : settings.defaultModel
    const onLabel = say('access_state_enabled')
    const offLabel = say('assistant_reasoning_off')
    const usageValue =
        usage.data?.budgets.automationsPaused === true
            ? say('automations_status_paused_label')
            : undefined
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
    const personalMemoryValue =
        personalMemory.data === undefined
            ? undefined
            : personalMemory.data.active
              ? onLabel
              : offLabel

    return (
        <>
            <PageScroll
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={refreshAll} />}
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

                <GroupedSection title={say('nav_personal_settings')}>
                    <SettingsRow
                        label={say('nav_preferences_assistant_memory')}
                        {...(personalMemoryValue === undefined
                            ? {}
                            : { value: personalMemoryValue })}
                        onPress={() => router.push('/assistant/memory')}
                    />
                    <SettingsRow
                        label={say('nav_preferences_assistant_permissions')}
                        onPress={() => router.push('/assistant/permissions')}
                    />
                </GroupedSection>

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

                <GroupedSection title={say('assistant_settings_title')}>
                    {connections.map(connection => {
                        const name = assistantConnectionDisplayName(connection, compatible)
                        const about = [
                            connection.id === chosen?.id
                                ? say('assistant_connection_default_badge')
                                : '',
                            connection.enabled ? '' : say('assistant_connection_disabled_badge'),
                            say('assistant_connection_models_count', {
                                count: connection.models.length,
                            }),
                            connection.provider === 'openai-compatible'
                                ? connection.baseUrl
                                : assistantProviderDisplayName(connection.provider, compatible) ===
                                    name
                                  ? ''
                                  : assistantProviderDisplayName(connection.provider, compatible),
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
                                        {formatList(locale, about)}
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

                <GroupedSection title={say('nav_installation')}>
                    <SettingsRow
                        label={say('assistant_settings_limits')}
                        onPress={() => router.push('/assistant/limits')}
                    />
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
                        {...(transcriptionValue === undefined ? {} : { value: transcriptionValue })}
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
                        onPress={() => router.push('/assistant/guideline-limits')}
                    />
                </GroupedSection>
            </PageScroll>
            <ModelPage
                visible={choosing}
                connections={usable}
                chosen={{
                    connectionId: settings.defaultConnectionId,
                    model: settings.defaultModel,
                }}
                onClose={() => setChoosing(false)}
                onChoose={({ connectionId, model }) => {
                    void save({ defaultConnectionId: connectionId, defaultModel: model })
                }}
            />
        </>
    )
}
