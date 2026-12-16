import { Button } from '@postdot/ui/components/button'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useState, type FormEvent, type ReactNode } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsPage,
    SettingsSection,
    SettingsStatusLine,
    useTransientStatus,
} from '@/components/settings-layout'
import {
    submitForm,
    UnsavedChangesBar,
    UnsavedChangesGroup,
} from '@/components/unsaved-changes-bar'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

type Settings = Awaited<ReturnType<typeof api.getPersonalNotificationSettings>>
type ChannelSettings = Settings['channels'][number]
type Channel = ChannelSettings['channel']
type EventKind = Settings['preferences'][number]['eventKind']

const events: readonly { readonly kind: EventKind; readonly label: () => string }[] = [
    { kind: 'approval_waiting', label: m.personal_notifications_event_approval },
    { kind: 'publication_failed', label: m.personal_notifications_event_failed },
    { kind: 'manual_due', label: m.personal_notifications_event_manual_due },
]
const channels: readonly { readonly channel: Channel; readonly label: () => string }[] = [
    { channel: 'email', label: m.personal_notifications_channel_email },
    { channel: 'ntfy', label: m.personal_notifications_channel_ntfy },
    { channel: 'telegram', label: m.personal_notifications_channel_telegram },
]

function channelConfigured(settings: Settings, channel: Channel): boolean {
    if (channel === 'email') return settings.email.verified && settings.email.available
    return settings.channels.find(item => item.channel === channel)?.configured ?? false
}

export function PersonalNotificationsPage() {
    useLanguage()
    const client = useQueryClient()
    const query = useQuery({
        queryKey: ['personal-notification-settings'],
        queryFn: api.getPersonalNotificationSettings,
        retry: false,
        refetchOnWindowFocus: false,
    })
    if (query.isPending)
        return (
            <SettingsPage title={m.notifications_title()}>
                <SettingsLoadingState label={m.common_loading()} rows={3} />
            </SettingsPage>
        )
    if (query.isError)
        return (
            <SettingsPage title={m.notifications_title()}>
                <SettingsErrorState
                    message={formatApiError(query.error)}
                    onRetry={() => void query.refetch()}
                    retryLabel={m.common_retry()}
                />
            </SettingsPage>
        )
    const settings = query.data
    const refresh = () => client.invalidateQueries({ queryKey: ['personal-notification-settings'] })
    const anyChannelMissing = channels.some(item => !channelConfigured(settings, item.channel))

    return (
        <SettingsPage title={m.notifications_title()}>
            <UnsavedChangesGroup message={m.common_unsaved_changes()}>
                <SettingsSection
                    id="personal-notifications-events"
                    title={m.personal_notifications_events_title()}>
                    {anyChannelMissing ? (
                        <SettingsStatusLine>
                            {m.personal_notifications_setup_needed()}
                        </SettingsStatusLine>
                    ) : null}
                    <SettingsCard>
                        <EventsGrid settings={settings} onChanged={refresh} />
                    </SettingsCard>
                </SettingsSection>
                <SettingsSection
                    id="personal-notifications-channels"
                    title={m.personal_notifications_channels_title()}>
                    <SettingsCard>
                        <div className="divide-y divide-border/60">
                            <EmailChannelBlock settings={settings} />
                            <NtfyChannelBlock settings={settings} onSaved={refresh} />
                            <TelegramChannelBlock settings={settings} onSaved={refresh} />
                        </div>
                    </SettingsCard>
                </SettingsSection>
            </UnsavedChangesGroup>
        </SettingsPage>
    )
}

function EventsGrid({
    settings,
    onChanged,
}: {
    readonly settings: Settings
    readonly onChanged: () => void
}) {
    const [working, setWorking] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const enabled = (eventKind: EventKind, channel: Channel) =>
        settings.preferences.find(
            preference => preference.eventKind === eventKind && preference.channel === channel
        )?.enabled ?? false
    const toggle = async (eventKind: EventKind, channel: Channel, next: boolean) => {
        const key = `${eventKind}:${channel}`
        setWorking(key)
        setError(null)
        try {
            await api.setPersonalNotificationPreference({ eventKind, channel, enabled: next })
            onChanged()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setWorking(null)
        }
    }
    return (
        <div className="px-4">
            <div
                aria-hidden="true"
                className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-5 py-2 text-sm text-muted-foreground sm:gap-x-8">
                <span />
                {channels.map(item => (
                    <span key={item.channel} className="w-10 text-center">
                        {item.label()}
                    </span>
                ))}
            </div>
            <div className="divide-y divide-border/60 border-t border-border/60">
                {events.map(event => (
                    <div
                        key={event.kind}
                        className="grid grid-cols-[minmax(0,1fr)_auto_auto_auto] items-center gap-x-5 py-3 sm:gap-x-8">
                        <span className="min-w-0 text-sm font-medium">{event.label()}</span>
                        {channels.map(item => (
                            <span key={item.channel} className="flex w-10 justify-center">
                                <Switch
                                    aria-label={m.personal_notifications_alert_by({
                                        event: event.label(),
                                        channel: item.label(),
                                    })}
                                    checked={enabled(event.kind, item.channel)}
                                    disabled={
                                        working !== null ||
                                        !channelConfigured(settings, item.channel)
                                    }
                                    onCheckedChange={next =>
                                        void toggle(event.kind, item.channel, next)
                                    }
                                />
                            </span>
                        ))}
                    </div>
                ))}
            </div>
            {error !== null ? (
                <p role="alert" className="pb-3 text-sm text-destructive">
                    {error}
                </p>
            ) : null}
        </div>
    )
}

function ChannelBlock({
    children,
    title,
}: {
    readonly title: string
    readonly children: ReactNode
}) {
    return (
        <section aria-label={title} className="px-4 py-3">
            <h3 className="text-sm font-medium">{title}</h3>
            <div className="mt-3 space-y-3">{children}</div>
        </section>
    )
}

function DeliveryFailureLine({
    settings,
    channel,
}: {
    readonly settings: Settings
    readonly channel: Channel
}) {
    const state = settings.channels.find(item => item.channel === channel)?.lastDeliveryState
    if (state !== 'failed' && state !== 'ambiguous') return null
    return (
        <SettingsStatusLine warning>
            {m.personal_notifications_delivery_failed()}
        </SettingsStatusLine>
    )
}

function EmailChannelBlock({ settings }: { readonly settings: Settings }) {
    const [pending, setPending] = useState(false)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)
    const test = async () => {
        setPending(true)
        setNotice(null)
        setError(null)
        try {
            await api.testPersonalNotificationChannel('email')
            setNotice(m.personal_notifications_test_sent())
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }
    const configured = channelConfigured(settings, 'email')
    return (
        <ChannelBlock title={m.personal_notifications_channel_email()}>
            <DeliveryFailureLine settings={settings} channel="email" />
            {!settings.email.available ? (
                <p className="text-sm text-muted-foreground">
                    {m.personal_notifications_email_unavailable()}
                </p>
            ) : !settings.email.verified ? (
                <p className="text-sm text-muted-foreground">
                    {m.personal_notifications_email_unverified()}
                </p>
            ) : (
                <p className="text-sm text-muted-foreground">{settings.email.address}</p>
            )}
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending || !configured}
                    onClick={() => void test()}>
                    {pending ? m.common_loading() : m.personal_notifications_send_test()}
                </Button>
                {notice !== null ? (
                    <span role="status" className="text-sm text-muted-foreground">
                        {notice}
                    </span>
                ) : null}
            </div>
            {error !== null ? (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            ) : null}
        </ChannelBlock>
    )
}

function NtfyChannelBlock({
    settings,
    onSaved,
}: {
    readonly settings: Settings
    readonly onSaved: () => void
}) {
    const initial = settings.channels.find(item => item.channel === 'ntfy')
    const [serverUrl, setServerUrl] = useState(
        initial?.configuration.serverUrl ?? 'https://ntfy.sh'
    )
    const [topic, setTopic] = useState(initial?.configuration.topic ?? '')
    const [token, setToken] = useState('')
    const [dirty, setDirty] = useState(false)
    const [pending, setPending] = useState<'save' | 'test' | 'remove' | null>(null)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)
    const [saveError, setSaveError] = useState<string | null>(null)
    const formId = 'personal-ntfy-form'
    const edit = (apply: () => void) => {
        apply()
        setDirty(true)
        setNotice(null)
        setError(null)
        setSaveError(null)
    }
    async function save(event: FormEvent) {
        event.preventDefault()
        setPending('save')
        setSaveError(null)
        try {
            await api.setPersonalNotificationChannel(
                'ntfy',
                { serverUrl, topic },
                token || undefined
            )
            setToken('')
            setDirty(false)
            onSaved()
        } catch (caught) {
            setSaveError(formatApiError(caught))
        } finally {
            setPending(null)
        }
    }
    const test = async () => {
        setPending('test')
        setNotice(null)
        setError(null)
        try {
            await api.testPersonalNotificationChannel(
                'ntfy',
                { serverUrl, topic },
                token || undefined
            )
            setNotice(m.personal_notifications_test_sent())
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(null)
        }
    }
    const remove = async () => {
        setPending('remove')
        setError(null)
        try {
            await api.clearPersonalNotificationChannel('ntfy')
            setTopic('')
            setToken('')
            setDirty(false)
            onSaved()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(null)
        }
    }
    return (
        <ChannelBlock title={m.personal_notifications_channel_ntfy()}>
            <DeliveryFailureLine settings={settings} channel="ntfy" />
            <form id={formId} noValidate onSubmit={save} className="space-y-3">
                <Field>
                    <FieldLabel htmlFor="personal-ntfy-server">
                        {m.personal_notifications_ntfy_server()}
                    </FieldLabel>
                    <Input
                        id="personal-ntfy-server"
                        value={serverUrl}
                        autoComplete="off"
                        onChange={event => edit(() => setServerUrl(event.target.value))}
                    />
                </Field>
                <Field>
                    <FieldLabel htmlFor="personal-ntfy-topic">
                        {m.personal_notifications_ntfy_topic()}
                    </FieldLabel>
                    <Input
                        id="personal-ntfy-topic"
                        value={topic}
                        autoComplete="off"
                        onChange={event => edit(() => setTopic(event.target.value))}
                    />
                </Field>
                <Field>
                    <FieldLabel htmlFor="personal-ntfy-token">
                        {m.personal_notifications_ntfy_token_optional()}
                    </FieldLabel>
                    <Input
                        id="personal-ntfy-token"
                        type="password"
                        value={token}
                        autoComplete="off"
                        placeholder={
                            initial?.secretSet ? m.personal_notifications_secret_saved() : undefined
                        }
                        onChange={event => edit(() => setToken(event.target.value))}
                    />
                </Field>
            </form>
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending !== null || topic.trim().length === 0}
                    onClick={() => void test()}>
                    {pending === 'test' ? m.common_loading() : m.personal_notifications_send_test()}
                </Button>
                {initial?.configured ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending !== null}
                        onClick={() => void remove()}>
                        {pending === 'remove'
                            ? m.common_loading()
                            : m.personal_notifications_remove()}
                    </Button>
                ) : null}
                {notice !== null ? (
                    <span role="status" className="text-sm text-muted-foreground">
                        {notice}
                    </span>
                ) : null}
            </div>
            {error !== null ? (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            ) : null}
            {dirty ? (
                <UnsavedChangesBar
                    error={saveError}
                    message={m.common_unsaved_changes()}
                    pending={pending !== null}
                    onSave={() => submitForm(formId)}
                    onDiscard={() => {
                        setServerUrl(initial?.configuration.serverUrl ?? 'https://ntfy.sh')
                        setTopic(initial?.configuration.topic ?? '')
                        setToken('')
                        setDirty(false)
                        setSaveError(null)
                    }}
                />
            ) : null}
        </ChannelBlock>
    )
}

function TelegramChannelBlock({
    settings,
    onSaved,
}: {
    readonly settings: Settings
    readonly onSaved: () => void
}) {
    const initial = settings.channels.find(item => item.channel === 'telegram')
    const [chatId, setChatId] = useState(initial?.configuration.chatId ?? '')
    const [token, setToken] = useState('')
    const [dirty, setDirty] = useState(false)
    const [pending, setPending] = useState<'save' | 'test' | 'remove' | null>(null)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)
    const [saveError, setSaveError] = useState<string | null>(null)
    const formId = 'personal-telegram-form'
    const edit = (apply: () => void) => {
        apply()
        setDirty(true)
        setNotice(null)
        setError(null)
        setSaveError(null)
    }
    async function save(event: FormEvent) {
        event.preventDefault()
        setPending('save')
        setSaveError(null)
        try {
            await api.setPersonalNotificationChannel('telegram', { chatId }, token || undefined)
            setToken('')
            setDirty(false)
            onSaved()
        } catch (caught) {
            setSaveError(formatApiError(caught))
        } finally {
            setPending(null)
        }
    }
    const test = async () => {
        setPending('test')
        setNotice(null)
        setError(null)
        try {
            await api.testPersonalNotificationChannel('telegram', { chatId }, token || undefined)
            setNotice(m.personal_notifications_test_sent())
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(null)
        }
    }
    const remove = async () => {
        setPending('remove')
        setError(null)
        try {
            await api.clearPersonalNotificationChannel('telegram')
            setChatId('')
            setToken('')
            setDirty(false)
            onSaved()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(null)
        }
    }
    return (
        <ChannelBlock title={m.personal_notifications_channel_telegram()}>
            <DeliveryFailureLine settings={settings} channel="telegram" />
            <form id={formId} noValidate onSubmit={save} className="space-y-3">
                <Field>
                    <FieldLabel htmlFor="personal-telegram-token">
                        {m.personal_notifications_telegram_token()}
                    </FieldLabel>
                    <Input
                        id="personal-telegram-token"
                        type="password"
                        value={token}
                        autoComplete="off"
                        placeholder={
                            initial?.secretSet ? m.personal_notifications_secret_saved() : undefined
                        }
                        onChange={event => edit(() => setToken(event.target.value))}
                    />
                </Field>
                <Field>
                    <FieldLabel htmlFor="personal-telegram-chat">
                        {m.personal_notifications_telegram_chat()}
                    </FieldLabel>
                    <Input
                        id="personal-telegram-chat"
                        value={chatId}
                        autoComplete="off"
                        onChange={event => edit(() => setChatId(event.target.value))}
                    />
                </Field>
            </form>
            <div className="flex flex-wrap items-center gap-3">
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={
                        pending !== null ||
                        chatId.trim().length === 0 ||
                        (initial?.secretSet !== true && token.length === 0)
                    }
                    onClick={() => void test()}>
                    {pending === 'test' ? m.common_loading() : m.personal_notifications_send_test()}
                </Button>
                {initial?.configured ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending !== null}
                        onClick={() => void remove()}>
                        {pending === 'remove'
                            ? m.common_loading()
                            : m.personal_notifications_remove()}
                    </Button>
                ) : null}
                {notice !== null ? (
                    <span role="status" className="text-sm text-muted-foreground">
                        {notice}
                    </span>
                ) : null}
            </div>
            {error !== null ? (
                <p role="alert" className="text-sm text-destructive">
                    {error}
                </p>
            ) : null}
            {dirty ? (
                <UnsavedChangesBar
                    error={saveError}
                    message={m.common_unsaved_changes()}
                    pending={pending !== null}
                    onSave={() => submitForm(formId)}
                    onDiscard={() => {
                        setChatId(initial?.configuration.chatId ?? '')
                        setToken('')
                        setDirty(false)
                        setSaveError(null)
                    }}
                />
            ) : null}
        </ChannelBlock>
    )
}
