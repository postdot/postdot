import {
    assistantMemoryLimitsFromParsed,
    parseAssistantMemoryLimits,
    type AssistantMemoryLimitKey,
} from '@postdot/core/assistant-settings-forms'
import { useState } from 'react'
import { RefreshControl, ScrollView, Text, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { SwitchRow } from '../components/primitives/SwitchRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { askBefore } from '../lib/ask'
import {
    eraseAllAssistantMemories,
    readAssistantSettings,
    saveAssistantSettings,
    type AssistantSettings,
} from '../lib/assistant-settings'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

const LIMIT_FIELDS: readonly {
    readonly key: AssistantMemoryLimitKey
    readonly label: StudioMessageKey
}[] = [
    { key: 'maxEntriesAllProjects', label: studioKey('memory_settings_entries_all') },
    { key: 'maxEntriesPerProject', label: studioKey('memory_settings_entries_project') },
    { key: 'maxCharactersAllProjects', label: studioKey('memory_settings_characters_all') },
    { key: 'maxCharactersPerProject', label: studioKey('memory_settings_characters_project') },
]

/** Installation-wide Assistant memory toggle, per-person limits and full erasure. */
export function AssistantMemorySettingsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const settings = useCachedQuery(server === null ? null : queryKeys.assistantSettings(), () =>
        readAssistantSettings(server!)
    )
    return (
        <Page title={say('memory_settings_title')} onClose={requestClose} query={settings}>
            {data => (
                <MemorySettingsContent
                    settings={data}
                    refreshing={settings.isRefreshing}
                    onRefresh={() => void settings.refresh()}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function MemorySettingsContent({
    settings,
    refreshing,
    onRefresh,
    onClose,
    setGuard,
}: {
    readonly settings: AssistantSettings
    readonly refreshing: boolean
    readonly onRefresh: () => void
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, locale, connection: server, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const saved = settings.memory
    const [form, setForm] = useState(() => ({
        enabled: saved.enabled,
        maxEntriesAllProjects: String(saved.maxEntriesAllProjects),
        maxEntriesPerProject: String(saved.maxEntriesPerProject),
        maxCharactersAllProjects: String(saved.maxCharactersAllProjects),
        maxCharactersPerProject: String(saved.maxCharactersPerProject),
    }))
    const [pending, setPending] = useState<'save' | 'erase' | null>(null)
    const [problem, setProblem] = useState<string | null>(null)

    const parsed = parseAssistantMemoryLimits(form, locale)
    const parsedLimits = assistantMemoryLimitsFromParsed(parsed)
    const outOfRange = parsedLimits === undefined
    const dirty =
        form.enabled !== saved.enabled ||
        parsed.maxEntriesAllProjects !== saved.maxEntriesAllProjects ||
        parsed.maxEntriesPerProject !== saved.maxEntriesPerProject ||
        parsed.maxCharactersAllProjects !== saved.maxCharactersAllProjects ||
        parsed.maxCharactersPerProject !== saved.maxCharactersPerProject

    useUnsavedBack({ dirty, busy: pending !== null, onClose, setGuard })

    function update(patch: Partial<typeof form>) {
        setForm(previous => ({ ...previous, ...patch }))
        setProblem(null)
    }

    async function save() {
        if (pending !== null || parsedLimits === undefined) return
        setPending('save')
        setProblem(null)
        try {
            const next = await saveAssistantSettings(server!, {
                enabled: settings.enabled,
                defaultConnectionId: settings.defaultConnectionId,
                defaultModel: settings.defaultModel,
                limits: settings.limits,
                memory: {
                    enabled: form.enabled,
                    ...parsedLimits,
                },
            })
            queryCache.set(queryKeys.assistantSettings(), next)
            queryCache.invalidate(queryKeys.assistantMemorySettings())
            setForm({
                enabled: next.memory.enabled,
                maxEntriesAllProjects: String(next.memory.maxEntriesAllProjects),
                maxEntriesPerProject: String(next.memory.maxEntriesPerProject),
                maxCharactersAllProjects: String(next.memory.maxCharactersAllProjects),
                maxCharactersPerProject: String(next.memory.maxCharactersPerProject),
            })
            showToast(say('common_save'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say('memory_settings_save_failed'))
        } finally {
            setPending(null)
        }
    }

    async function eraseAll() {
        if (pending !== null) return
        setPending('erase')
        setProblem(null)
        try {
            await eraseAllAssistantMemories(server!)
            queryCache.invalidate(queryKeys.assistantSettings())
            queryCache.invalidate(queryKeys.assistantMemories())
            queryCache.invalidate(queryKeys.assistantMemorySettings())
            onRefresh()
            showToast(say('memory_settings_delete_all'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say('memory_settings_save_failed'))
        } finally {
            setPending(null)
        }
    }

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
                contentContainerStyle={{
                    padding: 20,
                    gap: 24,
                    paddingBottom: insets.bottom + 24,
                }}>
                <Text
                    style={{
                        paddingHorizontal: 4,
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 18,
                    }}>
                    {say('memory_settings_description')}
                </Text>

                {problem === null ? null : <ErrorBanner message={problem} />}

                <GroupedSection>
                    <SwitchRow
                        label={say('memory_settings_switch')}
                        hint={say('memory_settings_notice')}
                        value={form.enabled}
                        disabled={pending !== null}
                        onChange={enabled => update({ enabled })}
                    />
                </GroupedSection>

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
                    {LIMIT_FIELDS.map(field => (
                        <TextField
                            key={field.key}
                            label={say(field.label)}
                            keyboardType="number-pad"
                            editable={pending === null}
                            invalid={parsed[field.key] === undefined}
                            value={form[field.key]}
                            onChangeText={value => update({ [field.key]: value })}
                        />
                    ))}
                    <Text
                        style={{
                            paddingHorizontal: 4,
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 18,
                        }}>
                        {say('memory_settings_limits_hint')}
                    </Text>
                    {outOfRange ? (
                        <ErrorBanner message={say('settings_limits_out_of_range')} />
                    ) : null}
                    <ActionButton
                        label={say('common_save')}
                        loading={pending === 'save'}
                        disabled={pending !== null || !dirty || outOfRange}
                        onPress={() => void save()}
                    />
                </View>

                <GroupedSection>
                    <SettingsRow
                        label={say('memory_settings_count', { count: saved.entryCount })}
                    />
                    <SettingsRow
                        destructive
                        showChevron={false}
                        disabled={pending !== null || saved.entryCount === 0}
                        icon={<SolarIcon name="trash" color={theme.danger} size={20} />}
                        label={say('memory_settings_delete_all')}
                        onPress={() =>
                            askBefore(
                                {
                                    title: say('memory_settings_delete_all_title'),
                                    detail: `${say('memory_settings_delete_all_description', {
                                        count: saved.entryCount,
                                    })} ${say('memory_search_erasure')}`,
                                    yes: say('memory_settings_delete_all'),
                                    no: say('common_cancel'),
                                },
                                () => void eraseAll()
                            )
                        }
                    />
                </GroupedSection>
            </ScrollView>
        </KeyboardAvoidingView>
    )
}
