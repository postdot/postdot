import { useState } from 'react'
import { RefreshControl, ScrollView } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    readAssistantSettings,
    saveAssistantSettings,
    type AssistantLimits,
    type AssistantSettings,
} from '../lib/assistant-settings'
import { connectionProblem } from '../lib/assistant-settings-words'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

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

/** Runtime limits of the installation assistant: concurrency, turns, timeout and retention. */
export function AssistantLimitsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, connection: server } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const settings = useCachedQuery(server === null ? null : queryKeys.assistantSettings(), () =>
        readAssistantSettings(server!)
    )
    return (
        <Page title={say('assistant_settings_limits')} onClose={requestClose} query={settings}>
            {data => (
                <LimitsForm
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

function LimitsForm({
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
    const { say, connection: server, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    const [limits, setLimits] = useState<Partial<Record<keyof AssistantLimits, string>>>({})
    const [pending, setPending] = useState(false)
    const [problem, setProblem] = useState<string | null>(null)

    const typed = LIMITS.map(({ key, range: [least, most] }) => {
        const text = limits[key] ?? String(settings.limits[key])
        const value = Number(text)
        return {
            key,
            text,
            value,
            valid: text !== '' && Number.isInteger(value) && value >= least && value <= most,
        }
    })
    const dirty = typed.some(({ key, text }) => text !== String(settings.limits[key]))
    const invalid = typed.some(({ valid }) => !valid)

    useUnsavedBack({ dirty, busy: pending, onClose, setGuard })

    async function save() {
        if (pending || !dirty || invalid) return
        setPending(true)
        setProblem(null)
        try {
            const next = await saveAssistantSettings(server!, {
                enabled: settings.enabled,
                defaultConnectionId: settings.defaultConnectionId,
                defaultModel: settings.defaultModel,
                limits: Object.fromEntries(
                    typed.map(({ key, value }) => [key, value])
                ) as unknown as AssistantLimits,
            })
            queryCache.set(queryKeys.assistantSettings(), next)
            queryCache.invalidate(queryKeys.chatStatus())
            setLimits({})
            showToast(say('assistant_connection_saved'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem(say(connectionProblem(caught)))
        } finally {
            setPending(false)
        }
    }

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                refreshControl={<RefreshControl refreshing={refreshing} onRefresh={onRefresh} />}
                contentContainerStyle={{
                    padding: 20,
                    gap: 16,
                    paddingBottom: insets.bottom + 24,
                }}>
                {problem === null ? null : <ErrorBanner message={problem} />}
                {LIMITS.map(({ key, label, hint }, index) => (
                    <TextField
                        key={key}
                        label={say(label)}
                        hint={say(hint)}
                        keyboardType="number-pad"
                        editable={!pending}
                        value={typed[index]!.text}
                        {...(typed[index]!.valid
                            ? {}
                            : { error: say('settings_limits_out_of_range') })}
                        onChangeText={text => {
                            setLimits(now => ({
                                ...now,
                                [key]: text.replace(/\D/gu, ''),
                            }))
                            setProblem(null)
                        }}
                    />
                ))}
                <ActionButton
                    label={say('common_save')}
                    loading={pending}
                    disabled={pending || !dirty || invalid}
                    onPress={() => void save()}
                />
            </ScrollView>
        </KeyboardAvoidingView>
    )
}
