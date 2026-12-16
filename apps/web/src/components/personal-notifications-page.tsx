import { Button } from '@postdot/ui/components/button'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import { Switch } from '@postdot/ui/components/switch'
import { Tooltip, TooltipContent, TooltipTrigger } from '@postdot/ui/components/tooltip'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsPage,
    SettingsSection,
    SettingsStatusLine,
    useTransientStatus,
} from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'
import { personalChannelDescriptors, type PersonalChannelDescriptor } from '@/providers/registry'

type Settings = Awaited<ReturnType<typeof api.getPersonalNotificationSettings>>
type ChannelSettings = Settings['channels'][number]
type ChannelId = ChannelSettings['channel']
type EventKind = Settings['preferences'][number]['eventKind']

const events: readonly { readonly kind: EventKind; readonly label: () => string }[] = [
    { kind: 'approval_waiting', label: m.personal_notifications_event_approval },
    { kind: 'publication_failed', label: m.personal_notifications_event_failed },
    { kind: 'manual_due', label: m.personal_notifications_event_manual_due },
]

function descriptorFor(channelId: ChannelId): PersonalChannelDescriptor {
    return (
        personalChannelDescriptors.get(channelId) ?? {
            id: channelId,
            kind: 'form',
            label: () => channelId,
            fields: [],
            summary: () => '',
        }
    )
}

function channelConfigured(settings: Settings, channel: ChannelSettings): boolean {
    const descriptor = descriptorFor(channel.channel)
    if (descriptor.kind === 'account') return channel.configured && settings.email.available
    return channel.configured
}

export function PersonalNotificationsPage() {
    useLanguage()
    const client = useQueryClient()
    const [openChannels, setOpenChannels] = useState<ReadonlySet<string>>(new Set())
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
    const openChannel = (channelId: string) => {
        setOpenChannels(current => new Set(current).add(channelId))
        document
            .getElementById(`personal-notifications-channel-${channelId}`)
            ?.scrollIntoView({ behavior: 'smooth', block: 'start' })
    }

    return (
        <SettingsPage title={m.notifications_title()}>
            <SettingsSection
                id="personal-notifications-events"
                title={m.personal_notifications_events_title()}>
                <SettingsCard>
                    <EventsGrid
                        settings={settings}
                        onSetupChannel={openChannel}
                        onChanged={refresh}
                    />
                </SettingsCard>
            </SettingsSection>
            <SettingsSection
                id="personal-notifications-channels"
                title={m.personal_notifications_channels_title()}>
                <SettingsCard>
                    <div className="divide-y divide-border/60">
                        {settings.channels.map(channel => (
                            <ChannelBlock
                                key={channel.channel}
                                settings={settings}
                                channel={channel}
                                open={openChannels.has(channel.channel)}
                                onOpen={() =>
                                    setOpenChannels(current =>
                                        new Set(current).add(channel.channel)
                                    )
                                }
                                onClose={() =>
                                    setOpenChannels(current => {
                                        const next = new Set(current)
                                        next.delete(channel.channel)
                                        return next
                                    })
                                }
                                onChanged={refresh}
                            />
                        ))}
                    </div>
                </SettingsCard>
            </SettingsSection>
        </SettingsPage>
    )
}

function EventsGrid({
    settings,
    onSetupChannel,
    onChanged,
}: {
    readonly settings: Settings
    readonly onSetupChannel: (channel: string) => void
    readonly onChanged: () => void
}) {
    const [working, setWorking] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const enabled = (eventKind: EventKind, channel: ChannelId) =>
        settings.preferences.find(
            preference => preference.eventKind === eventKind && preference.channel === channel
        )?.enabled ?? false
    const toggle = async (eventKind: EventKind, channel: ChannelId, next: boolean) => {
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
    const switchControl = (eventKind: EventKind, channel: ChannelSettings, eventLabel: string) => {
        const descriptor = descriptorFor(channel.channel)
        const configured = channelConfigured(settings, channel)
        return (
            <Tooltip disabled={configured}>
                <TooltipTrigger
                    render={
                        <span
                            className={
                                configured
                                    ? 'flex justify-center'
                                    : 'flex cursor-not-allowed justify-center opacity-50'
                            }>
                            <Switch
                                aria-label={m.personal_notifications_alert_by({
                                    event: eventLabel,
                                    channel: descriptor.label(),
                                })}
                                checked={enabled(eventKind, channel.channel)}
                                disabled={working !== null || !configured}
                                onCheckedChange={next =>
                                    void toggle(eventKind, channel.channel, next)
                                }
                            />
                        </span>
                    }
                />
                <TooltipContent>
                    {m.personal_notifications_setup_needed_description()}
                </TooltipContent>
            </Tooltip>
        )
    }
    const columns = `minmax(0,1fr) repeat(${settings.channels.length}, 3.5rem)`
    return (
        <div className="px-4">
            <div className="hidden sm:block">
                <div
                    aria-hidden="true"
                    className="grid items-start gap-x-3 py-2"
                    style={{ gridTemplateColumns: columns }}>
                    <span />
                    {settings.channels.map(channel => {
                        const descriptor = descriptorFor(channel.channel)
                        const configured = channelConfigured(settings, channel)
                        return (
                            <span
                                key={channel.channel}
                                className="flex flex-col items-center gap-0.5">
                                <span
                                    className={
                                        configured
                                            ? 'text-center text-sm text-muted-foreground'
                                            : 'text-center text-sm text-muted-foreground'
                                    }>
                                    {descriptor.label()}
                                </span>
                                {!configured ? (
                                    <button
                                        type="button"
                                        className="text-xs text-primary hover:underline"
                                        tabIndex={-1}
                                        onClick={() => onSetupChannel(channel.channel)}>
                                        {m.personal_notifications_set_up_button()}
                                    </button>
                                ) : null}
                            </span>
                        )
                    })}
                </div>
                <div className="divide-y divide-border/60 border-t border-border/60">
                    {events.map(event => (
                        <div
                            key={event.kind}
                            className="grid items-center gap-x-3 py-3"
                            style={{ gridTemplateColumns: columns }}>
                            <span className="min-w-0 text-sm font-medium">{event.label()}</span>
                            {settings.channels.map(channel => (
                                <span key={channel.channel}>
                                    {switchControl(event.kind, channel, event.label())}
                                </span>
                            ))}
                        </div>
                    ))}
                </div>
            </div>
            <div className="divide-y divide-border/60 py-1 sm:hidden">
                {settings.channels.some(channel => !channelConfigured(settings, channel)) ? (
                    <p className="py-2 text-sm text-muted-foreground">
                        {settings.channels
                            .filter(channel => !channelConfigured(settings, channel))
                            .map((channel, index, unavailable) => (
                                <span key={channel.channel}>
                                    {index > 0
                                        ? index === unavailable.length - 1
                                            ? ' and '
                                            : ', '
                                        : ''}
                                    <button
                                        type="button"
                                        className="text-primary hover:underline"
                                        onClick={() => onSetupChannel(channel.channel)}>
                                        {descriptorFor(channel.channel).label()}
                                    </button>
                                </span>
                            ))}
                        {' ' + m.personal_notifications_not_set_up_message()}
                    </p>
                ) : null}
                {events.map(event => (
                    <div key={event.kind} className="py-3">
                        <p className="text-sm font-medium">{event.label()}</p>
                        <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
                            {settings.channels.map(channel => {
                                const descriptor = descriptorFor(channel.channel)
                                const configured = channelConfigured(settings, channel)
                                return (
                                    <span
                                        key={channel.channel}
                                        className="flex flex-col items-center gap-1">
                                        <span
                                            className={
                                                configured
                                                    ? 'text-xs text-muted-foreground'
                                                    : 'text-xs text-muted-foreground'
                                            }>
                                            {descriptor.label()}
                                        </span>
                                        {switchControl(event.kind, channel, event.label())}
                                    </span>
                                )
                            })}
                        </div>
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

function DeliveryFailureLine({ channel }: { readonly channel: ChannelSettings }) {
    if (channel.lastDeliveryState !== 'failed' && channel.lastDeliveryState !== 'ambiguous')
        return null
    return (
        <SettingsStatusLine warning>
            {m.personal_notifications_delivery_failed()}
        </SettingsStatusLine>
    )
}

function ChannelBlock({
    settings,
    channel,
    open,
    onOpen,
    onClose,
    onChanged,
}: {
    readonly settings: Settings
    readonly channel: ChannelSettings
    readonly open: boolean
    readonly onOpen: () => void
    readonly onClose: () => void
    readonly onChanged: () => void
}) {
    const descriptor = descriptorFor(channel.channel)
    const configured = channelConfigured(settings, channel)
    const stateText =
        descriptor.kind === 'account'
            ? settings.email.verified && settings.email.available
                ? (settings.email.address ?? '')
                : m.personal_notifications_not_set_up_label()
            : channel.configured
              ? descriptor.summary(channel.configuration)
              : m.personal_notifications_not_set_up_label()
    return (
        <section
            id={`personal-notifications-channel-${channel.channel}`}
            aria-label={descriptor.label()}
            className="scroll-mt-24 px-4 py-3">
            <div className="flex items-center justify-between gap-3">
                <div className="min-w-0">
                    <h3 className="text-sm font-medium">{descriptor.label()}</h3>
                    <p className="truncate text-sm text-muted-foreground">{stateText}</p>
                </div>
                {!open ? (
                    <Button type="button" variant="outline" size="sm" onClick={onOpen}>
                        {configured ? m.common_edit() : m.personal_notifications_set_up_button()}
                    </Button>
                ) : null}
            </div>
            <DeliveryFailureLine channel={channel} />
            {open ? (
                descriptor.kind === 'account' ? (
                    <AccountChannelForm
                        settings={settings}
                        configured={configured}
                        onClose={onClose}
                    />
                ) : (
                    <FormChannelForm
                        channel={channel}
                        descriptor={descriptor}
                        onClose={onClose}
                        onChanged={onChanged}
                    />
                )
            ) : null}
        </section>
    )
}

function AccountChannelForm({
    settings,
    configured,
    onClose,
}: {
    readonly settings: Settings
    readonly configured: boolean
    readonly onClose: () => void
}) {
    const [pending, setPending] = useState(false)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)
    const test = async () => {
        setPending(true)
        setNotice(null)
        setError(null)
        try {
            await api.testPersonalNotificationChannel(descriptorFor('email').id)
            setNotice(m.personal_notifications_test_sent())
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(false)
        }
    }
    return (
        <div className="mt-3 space-y-3">
            {!settings.email.available ? (
                <p className="text-sm text-muted-foreground">
                    {m.personal_notifications_email_unavailable()}{' '}
                    <Link
                        to="/dashboard/settings/email"
                        search={{}}
                        className="text-primary hover:underline">
                        {m.personal_notifications_email_settings_label()}
                    </Link>
                </p>
            ) : !settings.email.verified ? (
                <p className="text-sm text-muted-foreground">
                    {m.personal_notifications_email_unverified()}
                </p>
            ) : (
                <p className="text-sm text-muted-foreground">{settings.email.address}</p>
            )}
            <div className="flex flex-wrap items-center gap-3">
                {configured ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        onClick={() => void test()}>
                        {pending ? m.common_loading() : m.personal_notifications_send_test()}
                    </Button>
                ) : null}
                <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                    {m.common_cancel()}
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
        </div>
    )
}

function FormChannelForm({
    channel,
    descriptor,
    onClose,
    onChanged,
}: {
    readonly channel: ChannelSettings
    readonly descriptor: PersonalChannelDescriptor
    readonly onClose: () => void
    readonly onChanged: () => void
}) {
    const initialValues = () => {
        const values: Record<string, string> = {}
        for (const field of descriptor.fields) {
            values[field.key] = field.secret ? '' : (channel.configuration[field.key] ?? '')
        }
        return values
    }
    const [values, setValues] = useState(initialValues)
    const [pending, setPending] = useState<'save' | 'test' | 'remove' | null>(null)
    const [notice, setNotice] = useTransientStatus()
    const [error, setError] = useState<string | null>(null)
    const formId = `personal-channel-form-${channel.channel}`
    const configuration = () => {
        const result: Record<string, string> = {}
        for (const field of descriptor.fields) {
            if (!field.secret) result[field.key] = values[field.key] ?? ''
        }
        return result
    }
    const typedSecret = () => {
        for (const field of descriptor.fields) {
            if (field.secret && (values[field.key] ?? '').length > 0) return values[field.key]
        }
        return undefined
    }
    const cancel = () => {
        setValues(initialValues())
        setError(null)
        setNotice(null)
        onClose()
    }
    async function save(event: FormEvent) {
        event.preventDefault()
        setPending('save')
        setError(null)
        try {
            await api.setPersonalNotificationChannel(
                channel.channel,
                configuration(),
                typedSecret()
            )
            onChanged()
            onClose()
        } catch (caught) {
            setError(formatApiError(caught))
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
                channel.channel,
                configuration(),
                typedSecret()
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
            await api.clearPersonalNotificationChannel(channel.channel)
            onChanged()
            onClose()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setPending(null)
        }
    }
    return (
        <div className="mt-3 space-y-3">
            {descriptor.fields.length === 0 ? (
                // Channels without fields (mobile app) are managed by the
                // device itself: nothing to save or remove here.
                <p className="text-sm text-muted-foreground">
                    {descriptor.summary(channel.configuration)}
                </p>
            ) : null}
            <form id={formId} noValidate onSubmit={save} className="space-y-3">
                {descriptor.fields.map(field => (
                    <Field key={field.key}>
                        <FieldLabel htmlFor={`${formId}-${field.key}`}>{field.label()}</FieldLabel>
                        <Input
                            id={`${formId}-${field.key}`}
                            type={field.secret ? 'password' : undefined}
                            value={values[field.key] ?? ''}
                            autoComplete="off"
                            placeholder={
                                field.secret && channel.secretSet
                                    ? m.personal_notifications_secret_saved()
                                    : undefined
                            }
                            onChange={event =>
                                setValues(current => ({
                                    ...current,
                                    [field.key]: event.target.value,
                                }))
                            }
                        />
                    </Field>
                ))}
            </form>
            <div className="flex flex-wrap items-center gap-3">
                {descriptor.fields.length > 0 ? (
                    <Button type="submit" form={formId} size="sm" disabled={pending !== null}>
                        {pending === 'save' ? m.common_loading() : m.common_save()}
                    </Button>
                ) : null}
                <Button
                    type="button"
                    variant="ghost"
                    size="sm"
                    disabled={pending !== null}
                    onClick={cancel}>
                    {m.common_cancel()}
                </Button>
                <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    disabled={pending !== null}
                    onClick={() => void test()}>
                    {pending === 'test' ? m.common_loading() : m.personal_notifications_send_test()}
                </Button>
                {channel.configured && descriptor.fields.length > 0 ? (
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
        </div>
    )
}
