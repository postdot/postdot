import { normalizeAssistantAllowedDomains, type AssistantBrowserAutonomyMode } from '@postdot/core'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { ChoiceRow } from '../components/ChoiceRow'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import {
    getInstruction,
    saveInstruction,
    typedDomains,
    type AssistantInstruction,
} from '../lib/channel-care'
import { queryCache, queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'

/** What the server takes for the name of a browser session. */
const SESSION = /^[a-z0-9][a-z0-9-]{0,39}$/u

/** What the Assistant does by itself when a post is due on a channel kept by hand. */
export function ChannelInstructionScreen({
    channelId,
    onClose,
}: {
    readonly channelId: string
    readonly onClose: () => void
}) {
    const { say, client, projectId } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const query = useCachedQuery(
        client === null || projectId === null || channelId === ''
            ? null
            : queryKeys.channelInstruction(projectId, channelId),
        () => getInstruction(client!, projectId!, channelId)
    )
    return (
        <Page title={say('assistant_due_action')} onClose={requestClose} query={query}>
            {({ settings }) => (
                <InstructionForm
                    channelId={channelId}
                    settings={settings}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function InstructionForm({
    channelId,
    settings,
    onClose,
    setGuard,
}: {
    readonly channelId: string
    readonly settings: AssistantInstruction | null
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, client, projectId, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    // What is being typed is never replaced by an answer that comes later.
    const [saved] = useState(settings)
    const [instruction, setInstruction] = useState(saved?.instruction ?? '')
    const [session, setSession] = useState(saved?.browserProfile ?? 'default')
    const [mode, setMode] = useState<AssistantBrowserAutonomyMode>(saved?.autonomyMode ?? 'confirm')
    const [domains, setDomains] = useState((saved?.allowedDomains ?? []).join('\n'))
    const [refusedDomains, setRefusedDomains] = useState(false)
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const dirty =
        instruction !== (saved?.instruction ?? '') ||
        session !== (saved?.browserProfile ?? 'default') ||
        mode !== (saved?.autonomyMode ?? 'confirm') ||
        domains !== (saved?.allowedDomains ?? []).join('\n')
    useUnsavedBack({ dirty, busy, onClose, setGuard })

    async function save() {
        if (client === null || projectId === null || busy) return
        const words = instruction.trim()
        const hosts = normalizeAssistantAllowedDomains(
            words !== '' && mode === 'autonomous' ? typedDomains(domains) : []
        )
        if (!hosts.ok) {
            setRefusedDomains(true)
            return
        }
        setBusy(true)
        setError(null)
        try {
            await saveInstruction(
                client,
                projectId,
                channelId,
                words === ''
                    ? null
                    : {
                          instruction: words,
                          browserProfile: session,
                          autonomyMode: mode,
                          allowedDomains: hosts.domains,
                      }
            )
            queryCache.invalidate(queryKeys.channelInstruction(projectId, channelId))
            showToast(say('project_client_saved'))
            onClose()
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setError(say(refusalWord(caught)))
        } finally {
            setBusy(false)
        }
    }

    const modes = [
        [
            'confirm',
            say('assistant_due_autonomy_confirm'),
            say('assistant_due_autonomy_confirm_description'),
        ],
        [
            'autonomous',
            say('assistant_due_autonomy_autonomous'),
            say('assistant_due_autonomy_autonomous_description'),
        ],
    ] as const
    const hint = say('assistant_due_allowed_domains_hint')
    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 24 }}>
                <TextField
                    multiline
                    label={say('assistant_due_action')}
                    hint={say('assistant_due_description')}
                    placeholder={say('assistant_due_example')}
                    value={instruction}
                    maxLength={4000}
                    autoCapitalize="sentences"
                    editable={!busy}
                    onChangeText={setInstruction}
                />
                <View style={{ gap: 4 }}>
                    <MutedText>{say('assistant_due_autonomy_label')}</MutedText>
                    {modes.map(([value, label, description]) => (
                        <View key={value}>
                            <ChoiceRow
                                only
                                label={label}
                                checked={mode === value}
                                disabled={busy}
                                onPress={() => setMode(value)}
                            />
                            {mode === value ? (
                                <MutedText style={{ paddingBottom: 6 }}>{description}</MutedText>
                            ) : null}
                        </View>
                    ))}
                </View>
                {mode === 'autonomous' ? (
                    <TextField
                        multiline
                        ltr
                        label={say('assistant_due_allowed_domains')}
                        placeholder="blog.example.com"
                        keyboardType="url"
                        value={domains}
                        editable={!busy}
                        {...(refusedDomains ? { error: hint } : { hint })}
                        onChangeText={text => {
                            setDomains(text)
                            setRefusedDomains(false)
                        }}
                    />
                ) : null}
                <TextField
                    ltr
                    label={say('assistant_browser_session')}
                    value={session}
                    maxLength={40}
                    editable={!busy}
                    invalid={!SESSION.test(session)}
                    onChangeText={setSession}
                />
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
                    disabled={busy || !dirty || !SESSION.test(session)}
                    onPress={() => void save()}
                />
            </View>
        </KeyboardAvoidingView>
    )
}
