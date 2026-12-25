import { webhookEventTypes, type WebhookEventType } from '@postdot/core'
import { useState } from 'react'
import { ScrollView, View } from 'react-native'
import { KeyboardAvoidingView } from 'react-native-keyboard-controller'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { GroupedSection } from '../components/primitives/GroupedSection'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { TextField } from '../components/primitives/TextField'
import { SecretBox } from '../components/SecretBox'
import { showToast } from '../components/Toast'
import { ErrorBanner, MutedText } from '../components/ui'
import { isAuthenticationError } from '../lib/api'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { useCachedQuery } from '../lib/use-query'
import { useCloseGuard, useUnsavedBack } from '../lib/use-unsaved-back'
import {
    addWebhook,
    changeWebhook,
    eventLabel,
    inOrder,
    isWebhookAddress,
    listWebhooks,
    usualEvents,
    webhookRefusal,
    type Webhook,
} from '../lib/webhooks'

/** An address and the events it is told of. */
export function WebhookScreen({
    webhookId,
    onClose,
}: {
    /** Null makes a new one. */
    readonly webhookId: string | null
    readonly onClose: () => void
}) {
    const { say, client, projectId } = useApp()
    const { requestClose, setGuard } = useCloseGuard(onClose)
    const query = useCachedQuery(
        client === null || projectId === null ? null : queryKeys.webhooks(projectId),
        () => listWebhooks(client!, projectId!)
    )
    return (
        <Page
            title={webhookId === null ? say('webhooks_add') : say('common_edit')}
            onClose={requestClose}
            query={query}>
            {webhooks => (
                <WebhookForm
                    webhook={webhooks?.find(({ id }) => id === webhookId) ?? null}
                    onClose={onClose}
                    setGuard={setGuard}
                />
            )}
        </Page>
    )
}

function WebhookForm({
    webhook,
    onClose,
    setGuard,
}: {
    readonly webhook: Webhook | null
    readonly onClose: () => void
    readonly setGuard: (next: (() => void) | null) => void
}) {
    const { say, theme, client, projectId, expireSession } = useApp()
    const insets = useSafeAreaInsets()
    // What is being written is never replaced by an answer that comes later.
    const [began] = useState(webhook)
    const [url, setUrl] = useState(began?.url ?? '')
    const [events, setEvents] = useState<readonly WebhookEventType[]>(
        inOrder(began?.events ?? usualEvents)
    )
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const [secret, setSecret] = useState<string | null>(null)
    const before = inOrder(began?.events ?? usualEvents)
    const dirty =
        secret === null && (url.trim() !== (began?.url ?? '') || events.join() !== before.join())
    useUnsavedBack({ dirty, busy, onClose, setGuard })

    async function save() {
        if (client === null || projectId === null || busy) return
        const address = url.trim()
        if (!isWebhookAddress(address)) return setError(say('api_invalid_webhook_url'))
        setBusy(true)
        setError(null)
        try {
            if (began === null) {
                setSecret(await addWebhook(client, projectId, { url: address, events }))
            } else {
                await changeWebhook(client, projectId, began.id, { url: address, events })
                showToast(say('project_client_saved'))
                onClose()
            }
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setError(say(webhookRefusal(caught)))
        } finally {
            invalidateProjectQueries(projectId)
            setBusy(false)
        }
    }

    // The secret is given once: it takes the page until the person has it.
    if (secret !== null)
        return (
            <ScrollView contentContainerStyle={{ padding: 20, gap: 16 }}>
                <GroupedSection title={say('webhooks_secret_title')}>
                    <View style={{ gap: 12, padding: 16 }}>
                        <MutedText>{say('webhooks_secret_hint')}</MutedText>
                        <SecretBox text={secret} />
                    </View>
                </GroupedSection>
                <ActionButton label={say('webhooks_done')} onPress={onClose} />
            </ScrollView>
        )

    return (
        <KeyboardAvoidingView style={{ flex: 1 }} behavior="padding">
            <ScrollView
                keyboardShouldPersistTaps="handled"
                contentContainerStyle={{ padding: 20, gap: 20, paddingBottom: 24 }}>
                <View style={{ gap: 8 }}>
                    <TextField
                        label={say('webhooks_url')}
                        placeholder="https://"
                        value={url}
                        maxLength={2048}
                        keyboardType="url"
                        autoCapitalize="none"
                        editable={!busy}
                        onChangeText={setUrl}
                    />
                    <MutedText>{say('webhooks_url_hint')}</MutedText>
                </View>
                <GroupedSection title={say('webhooks_events')}>
                    {webhookEventTypes.map(type => (
                        <SettingsRow
                            key={type}
                            label={say(eventLabel(type)!)}
                            selected={events.includes(type)}
                            showChevron={false}
                            disabled={busy}
                            onPress={() =>
                                setEvents(now =>
                                    inOrder(
                                        now.includes(type)
                                            ? now.filter(other => other !== type)
                                            : [...now, type]
                                    )
                                )
                            }
                        />
                    ))}
                </GroupedSection>
                <MutedText>{say('webhooks_create_description')}</MutedText>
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
                    label={began === null ? say('webhooks_create') : say('common_save')}
                    loading={busy}
                    disabled={
                        busy ||
                        url.trim() === '' ||
                        events.length === 0 ||
                        (began !== null && !dirty)
                    }
                    onPress={() => void save()}
                />
            </View>
        </KeyboardAvoidingView>
    )
}
