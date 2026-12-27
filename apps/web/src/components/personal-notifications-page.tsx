import { Button } from '@postdot/ui/components/button'
import { Disclosure } from '@postdot/ui/components/disclosure'
import { Field, FieldError, FieldLabel } from '@postdot/ui/components/field'
import { Input } from '@postdot/ui/components/input'
import {
    Select,
    SelectContent,
    SelectItem,
    SelectTrigger,
    SelectValue,
} from '@postdot/ui/components/select'
import { Switch } from '@postdot/ui/components/switch'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useRef, useState, type FormEvent } from 'react'

import {
    SettingsCard,
    SettingsErrorState,
    SettingsLoadingState,
    SettingsPage,
    SettingsSection,
    SettingsStatusLine,
    useTransientStatus,
} from '@/components/settings-layout'
import { SoundNotificationSettingsRows } from '@/components/sound-notification-preferences'
import { api, describeApiError, formatApiError } from '@/lib/api'
import {
    browserTimeZone,
    formatClockHour,
    formatDateTime,
    formatWeekdayName,
    zoneLabel,
} from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import { requiredChannelFieldErrors } from '@/lib/personal-channel-validation'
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
    { kind: 'client_review_decided', label: m.personal_notifications_event_client_review },
    {
        kind: 'post_comment_mention',
        label: m.personal_notifications_event_post_comment_mention,
    },
    {
        kind: 'connection_needs_attention',
        label: m.personal_notifications_event_connection,
    },
    { kind: 'post_assigned', label: m.personal_notifications_event_post_assigned_label },
    { kind: 'weekly_digest', label: m.personal_notifications_digest_label },
]

/**
 * What a test proved, in the reader's language (QA2A-15, QA2A-16). A sent test names the place
 * it reached and what to do if nothing arrived; a refused test says what to check and keeps the
 * server's own words behind a disclosure, never inside the sentence.
 */
type TestOutcome =
    | {
          readonly kind: 'sent'
          readonly target: string
          readonly stored: boolean
          /** The project a digest preview showed, when the message was a preview. */
          readonly project?: string
      }
    | { readonly kind: 'refused'; readonly message: string; readonly detail: string | null }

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

    return (
        <SettingsPage title={m.notifications_title()}>
            <SettingsSection
                id="personal-notifications-events"
                title={m.personal_notifications_events_title()}>
                <SettingsCard>
                    <NotificationEventsGrid settings={settings} onChanged={refresh} />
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
            <SettingsSection
                id="personal-notifications-browser"
                title={m.notification_browser_section_title()}>
                <SettingsCard>
                    <SoundNotificationSettingsRows />
                </SettingsCard>
            </SettingsSection>
        </SettingsPage>
    )
}

/**
 * The event table says which events reach which channel (QA2A-14, QA2B-14). A channel that is
 * not set up has nothing to switch, so the table holds only channels that can carry an alert,
 * and each unconfigured row already says so in its own words. With nothing set up there is no
 * table: one muted sentence says how to get one, instead of a boxed notice repeating the rows.
 */
export function NotificationEventsGrid({
    settings,
    onChanged,
}: {
    readonly settings: Settings
    readonly onChanged: () => void
}) {
    useLanguage()
    const [working, setWorking] = useState<string | null>(null)
    const [error, setError] = useState<string | null>(null)
    const ready = settings.channels.filter(channel => channelConfigured(settings, channel))
    const enabled = (eventKind: EventKind, channel: ChannelId) =>
        settings.preferences.find(
            preference => preference.eventKind === eventKind && preference.channel === channel
        )?.enabled ?? false
    const toggle = async (eventKind: EventKind, channel: ChannelId, next: boolean) => {
        const key = `${eventKind}:${channel}`
        setWorking(key)
        setError(null)
        try {
            // Turning the digest on for the first time also records the reader's own zone, so the
            // default Monday 09:00 lands at nine where they are rather than nine in UTC.
            if (eventKind === 'weekly_digest' && next && settings.digest?.chosen === false) {
                await api.setWeeklyDigestSchedule({
                    weekday: settings.digest.schedule.weekday,
                    hour: settings.digest.schedule.hour,
                    timeZone: browserTimeZone(),
                })
            }
            await api.setPersonalNotificationPreference({ eventKind, channel, enabled: next })
            onChanged()
        } catch (caught) {
            setError(formatApiError(caught))
        } finally {
            setWorking(null)
        }
    }
    const switchControl = (eventKind: EventKind, channel: ChannelSettings, eventLabel: string) => (
        <Switch
            aria-label={m.personal_notifications_alert_by({
                event: eventLabel,
                channel: descriptorFor(channel.channel).label(),
            })}
            checked={enabled(eventKind, channel.channel)}
            disabled={working !== null}
            onCheckedChange={next => void toggle(eventKind, channel.channel, next)}
        />
    )
    const columns = `minmax(0,1fr) repeat(${ready.length}, 3.5rem)`
    return (
        <div className="px-4 py-1">
            {ready.length === 0 ? (
                <p className="py-3 text-sm text-muted-foreground">
                    {m.personal_notifications_events_empty()}
                </p>
            ) : (
                <>
                    <div className="hidden pt-2 sm:block">
                        <div
                            aria-hidden="true"
                            className="grid items-start gap-x-3 py-2"
                            style={{ gridTemplateColumns: columns }}>
                            <span />
                            {ready.map(channel => (
                                <span
                                    key={channel.channel}
                                    className="text-center text-sm text-muted-foreground">
                                    {descriptorFor(channel.channel).label()}
                                </span>
                            ))}
                        </div>
                        <div className="divide-y divide-border/60 border-t border-border/60">
                            {events.map(event => (
                                <div
                                    key={event.kind}
                                    className="grid items-center gap-x-3 py-3"
                                    style={{ gridTemplateColumns: columns }}>
                                    <span className="min-w-0 text-sm font-medium">
                                        {event.label()}
                                    </span>
                                    {ready.map(channel => (
                                        <span key={channel.channel}>
                                            {switchControl(event.kind, channel, event.label())}
                                        </span>
                                    ))}
                                </div>
                            ))}
                        </div>
                    </div>
                    <div className="divide-y divide-border/60 py-1 sm:hidden">
                        {events.map(event => (
                            <div key={event.kind} className="py-3">
                                <p className="text-sm font-medium">{event.label()}</p>
                                <div className="mt-2 flex flex-wrap gap-x-6 gap-y-2">
                                    {ready.map(channel => (
                                        <span
                                            key={channel.channel}
                                            className="flex flex-col items-center gap-1">
                                            <span className="text-xs text-muted-foreground">
                                                {descriptorFor(channel.channel).label()}
                                            </span>
                                            {switchControl(event.kind, channel, event.label())}
                                        </span>
                                    ))}
                                </div>
                            </div>
                        ))}
                    </div>
                </>
            )}
            {error !== null ? (
                <p role="alert" className="pb-3 text-sm text-destructive-foreground">
                    {error}
                </p>
            ) : null}
            {settings.digest !== undefined &&
            ready.some(channel => enabled('weekly_digest', channel.channel)) ? (
                <WeeklyDigestSchedule
                    digest={settings.digest}
                    onChanged={onChanged}
                    onError={setError}
                />
            ) : null}
        </div>
    )
}

/**
 * When the digest arrives: one weekday and one hour, in the reader's own zone. The next run is
 * named in the same shape every other instant in Studio uses (ADR-103 §7), so nobody has to work
 * out whether "09:00" meant their clock or the server's.
 */
function WeeklyDigestSchedule({
    digest,
    onChanged,
    onError,
}: {
    readonly digest: NonNullable<Settings['digest']>
    readonly onChanged: () => void
    readonly onError: (message: string) => void
}) {
    const { locale } = useLanguage()
    const [saving, setSaving] = useState(false)
    const [saved, setSaved] = useTransientStatus()
    const save = async (schedule: { weekday: number; hour: number; timeZone: string }) => {
        setSaving(true)
        try {
            await api.setWeeklyDigestSchedule(schedule)
            setSaved(m.personal_notifications_digest_saved())
            onChanged()
        } catch (caught) {
            onError(formatApiError(caught))
        } finally {
            setSaving(false)
        }
    }
    const zone = digest.schedule.timeZone
    return (
        <section
            id="personal-notifications-digest"
            aria-label={m.personal_notifications_digest_title()}
            className="scroll-mt-24 border-t border-border/60 py-3">
            <p className="text-sm font-medium">{m.personal_notifications_digest_title()}</p>
            <p className="text-sm text-muted-foreground">
                {m.personal_notifications_digest_description()}
            </p>
            <div className="mt-3 flex flex-wrap items-end gap-3">
                <div className="w-40 space-y-1">
                    <span className="text-xs text-muted-foreground" id="digest-day-label">
                        {m.personal_notifications_digest_day()}
                    </span>
                    <Select
                        value={digest.schedule.weekday}
                        disabled={saving}
                        onValueChange={value => {
                            if (typeof value !== 'number') return
                            void save({ ...digest.schedule, weekday: value })
                        }}>
                        <SelectTrigger aria-labelledby="digest-day-label">
                            <SelectValue>
                                {formatWeekdayName(digest.schedule.weekday, locale)}
                            </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            {[1, 2, 3, 4, 5, 6, 0].map(weekday => (
                                <SelectItem key={weekday} value={weekday}>
                                    {formatWeekdayName(weekday, locale)}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="w-32 space-y-1">
                    <span className="text-xs text-muted-foreground" id="digest-hour-label">
                        {m.personal_notifications_digest_hour()}
                    </span>
                    <Select
                        value={digest.schedule.hour}
                        disabled={saving}
                        onValueChange={value => {
                            if (typeof value !== 'number') return
                            void save({ ...digest.schedule, hour: value })
                        }}>
                        <SelectTrigger aria-labelledby="digest-hour-label">
                            <SelectValue>
                                {formatClockHour(digest.schedule.hour, locale)}
                            </SelectValue>
                        </SelectTrigger>
                        <SelectContent>
                            {Array.from({ length: 24 }, (_, hour) => hour).map(hour => (
                                <SelectItem key={hour} value={hour}>
                                    {formatClockHour(hour, locale)}
                                </SelectItem>
                            ))}
                        </SelectContent>
                    </Select>
                </div>
                <div className="min-w-0 space-y-1">
                    <span className="text-xs text-muted-foreground">
                        {m.personal_notifications_digest_zone()}
                    </span>
                    <p className="text-sm">{zoneLabel(zone, locale).text}</p>
                </div>
            </div>
            <p className="mt-2 text-sm text-muted-foreground">
                {m.personal_notifications_digest_next({
                    when: formatDateTime(digest.nextRunAt, zone, locale),
                })}
            </p>
            {saved !== null ? <SettingsStatusLine>{saved}</SettingsStatusLine> : null}
        </section>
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
    const [saved, setSaved] = useTransientStatus()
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
            {saved !== null ? <SettingsStatusLine>{saved}</SettingsStatusLine> : null}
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
                        digestAvailable={settings.digest !== undefined}
                        onClose={onClose}
                        onSaved={() => setSaved(m.personal_notifications_saved())}
                        onChanged={onChanged}
                    />
                )
            ) : null}
        </section>
    )
}

/** What the last test proved, in place under the fields it tested (QA2A-16). */
export function TestOutcomeLine({ outcome }: { readonly outcome: TestOutcome | null }) {
    if (outcome === null) return null
    if (outcome.kind === 'sent') {
        return (
            <div className="space-y-1">
                <SettingsStatusLine>
                    {outcome.project === undefined
                        ? m.personal_notifications_test_proven_message({ where: outcome.target })
                        : m.personal_notifications_preview_sent({
                              where: outcome.target,
                              project: outcome.project,
                          })}
                </SettingsStatusLine>
                <p className="ps-5.5 text-sm text-muted-foreground">
                    {outcome.project === undefined
                        ? m.personal_notifications_test_next_hint()
                        : m.personal_notifications_preview_hint()}
                </p>
                {outcome.stored ? null : (
                    <p className="ps-5.5 text-sm text-muted-foreground">
                        {m.personal_notifications_test_unsaved()}
                    </p>
                )}
            </div>
        )
    }
    return (
        <div className="space-y-1">
            <div role="alert">
                <SettingsStatusLine warning>{outcome.message}</SettingsStatusLine>
            </div>
            {outcome.detail === null ? null : (
                <Disclosure
                    className="ps-5.5"
                    summary={m.api_error_details_summary()}
                    summaryClassName="text-sm text-muted-foreground">
                    <p className="mt-1 text-xs break-words text-muted-foreground">
                        {outcome.detail}
                    </p>
                </Disclosure>
            )}
        </div>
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
    const [outcome, setOutcome] = useState<TestOutcome | null>(null)
    const test = async () => {
        setPending(true)
        setOutcome(null)
        try {
            await api.testPersonalNotificationChannel(descriptorFor('email').id)
            setOutcome({
                kind: 'sent',
                target: settings.email.address ?? descriptorFor('email').label(),
                stored: true,
            })
        } catch (caught) {
            const { message, detail } = describeApiError(caught)
            setOutcome({ kind: 'refused', message, detail })
        } finally {
            setPending(false)
        }
    }
    const preview = async () => {
        setPending(true)
        setOutcome(null)
        try {
            const result = await api.previewWeeklyDigest(descriptorFor('email').id)
            setOutcome({
                kind: 'sent',
                target: settings.email.address ?? descriptorFor('email').label(),
                stored: true,
                project: result.projectName,
            })
        } catch (caught) {
            const { message, detail } = describeApiError(caught)
            setOutcome({ kind: 'refused', message, detail })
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
            <TestOutcomeLine outcome={outcome} />
            <div className="flex flex-wrap items-center gap-3">
                {/* An unverified address cannot receive anything, so no request is sent for it. */}
                {configured && settings.email.verified ? (
                    <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={pending}
                        aria-busy={pending}
                        onClick={() => void test()}>
                        {m.personal_notifications_send_test()}
                    </Button>
                ) : null}
                {settings.digest !== undefined && configured && settings.email.verified ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending}
                        onClick={() => void preview()}>
                        {m.personal_notifications_send_preview()}
                    </Button>
                ) : null}
                <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                    {m.common_cancel()}
                </Button>
            </div>
        </div>
    )
}

function FormChannelForm({
    channel,
    descriptor,
    digestAvailable,
    onClose,
    onSaved,
    onChanged,
}: {
    readonly channel: ChannelSettings
    readonly descriptor: PersonalChannelDescriptor
    readonly digestAvailable: boolean
    readonly onClose: () => void
    readonly onSaved: () => void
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
    const [outcome, setOutcome] = useState<TestOutcome | null>(null)
    const [fieldErrors, setFieldErrors] = useState<Readonly<Record<string, string>>>({})
    const inputs = useRef(new Map<string, HTMLInputElement | null>())
    const formId = `personal-channel-form-${channel.channel}`
    /**
     * Every required field states its own mistake at once, in the reader's language, and the
     * first one takes focus: an empty setup never leaves Studio as a request whose reason comes
     * back hidden behind a disclosure (ADR-103 §1).
     */
    const refuseIncompleteFields = () => {
        const next = requiredChannelFieldErrors(descriptor, values, channel.secretSet)
        setFieldErrors(next)
        const first = descriptor.fields.find(field => next[field.key] !== undefined)
        if (first === undefined) return false
        inputs.current.get(first.key)?.focus()
        return true
    }
    /** A server refusal that names a field belongs beside it, not over the whole form. */
    const showRefusal = (caught: unknown) => {
        const { message, detail, field } = describeApiError(caught)
        if (field !== null && descriptor.fields.some(entry => entry.key === field)) {
            setFieldErrors({ [field]: detail ?? message })
            setOutcome(null)
            inputs.current.get(field)?.focus()
            return
        }
        setOutcome({ kind: 'refused', message, detail })
    }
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
    /** True only when the values the test just used are the ones saved for this channel. */
    const testedAsStored = () => {
        if (!channel.configured) return false
        if (typedSecret() !== undefined) return false
        return descriptor.fields.every(
            field =>
                field.secret ||
                (channel.configuration[field.key] ?? '') === (values[field.key] ?? '')
        )
    }
    const cancel = () => {
        setValues(initialValues())
        setFieldErrors({})
        setOutcome(null)
        onClose()
    }
    async function save(event: FormEvent) {
        event.preventDefault()
        if (refuseIncompleteFields()) return
        setPending('save')
        setOutcome(null)
        try {
            await api.setPersonalNotificationChannel(
                channel.channel,
                configuration(),
                typedSecret()
            )
            onChanged()
            onSaved()
            onClose()
        } catch (caught) {
            showRefusal(caught)
        } finally {
            setPending(null)
        }
    }
    const test = async () => {
        if (refuseIncompleteFields()) return
        setPending('test')
        setOutcome(null)
        try {
            await api.testPersonalNotificationChannel(
                channel.channel,
                configuration(),
                typedSecret()
            )
            setOutcome({
                kind: 'sent',
                target: descriptor.summary(configuration()) || descriptor.label(),
                stored: testedAsStored(),
            })
        } catch (caught) {
            showRefusal(caught)
        } finally {
            setPending(null)
        }
    }
    const preview = async () => {
        if (!channel.configured) {
            // A preview goes to the saved setup, so unsaved values have nothing to reach yet.
            setOutcome({
                kind: 'refused',
                message: m.personal_notifications_preview_needs_setup_note(),
                detail: null,
            })
            return
        }
        setPending('test')
        setOutcome(null)
        try {
            const result = await api.previewWeeklyDigest(channel.channel)
            setOutcome({
                kind: 'sent',
                target: descriptor.summary(channel.configuration) || descriptor.label(),
                stored: true,
                project: result.projectName,
            })
        } catch (caught) {
            showRefusal(caught)
        } finally {
            setPending(null)
        }
    }
    const remove = async () => {
        setPending('remove')
        setOutcome(null)
        try {
            await api.clearPersonalNotificationChannel(channel.channel)
            onChanged()
            onClose()
        } catch (caught) {
            const { message, detail } = describeApiError(caught)
            setOutcome({ kind: 'refused', message, detail })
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
                    <Field key={field.key} data-invalid={fieldErrors[field.key] !== undefined}>
                        <FieldLabel htmlFor={`${formId}-${field.key}`}>{field.label()}</FieldLabel>
                        <Input
                            id={`${formId}-${field.key}`}
                            ref={element => {
                                inputs.current.set(field.key, element)
                            }}
                            type={field.secret ? 'password' : undefined}
                            value={values[field.key] ?? ''}
                            autoComplete="off"
                            aria-invalid={fieldErrors[field.key] !== undefined || undefined}
                            aria-describedby={
                                fieldErrors[field.key] === undefined
                                    ? undefined
                                    : `${formId}-${field.key}-error`
                            }
                            placeholder={
                                field.secret && channel.secretSet
                                    ? m.personal_notifications_secret_saved()
                                    : undefined
                            }
                            onChange={event => {
                                // A result describes the values that were tested; once they change
                                // it stops being true, so it goes (QA2A-15).
                                setOutcome(null)
                                setFieldErrors(current => {
                                    if (current[field.key] === undefined) return current
                                    const next = { ...current }
                                    delete next[field.key]
                                    return next
                                })
                                setValues(current => ({
                                    ...current,
                                    [field.key]: event.target.value,
                                }))
                            }}
                        />
                        <FieldError id={`${formId}-${field.key}-error`}>
                            {fieldErrors[field.key]}
                        </FieldError>
                    </Field>
                ))}
            </form>
            <TestOutcomeLine outcome={outcome} />
            <div className="flex flex-wrap items-center gap-3">
                {descriptor.fields.length > 0 ? (
                    <Button
                        type="submit"
                        form={formId}
                        size="sm"
                        disabled={pending !== null}
                        aria-busy={pending === 'save'}>
                        {m.common_save()}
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
                    aria-busy={pending === 'test'}
                    onClick={() => void test()}>
                    {m.personal_notifications_send_test()}
                </Button>
                {digestAvailable && channel.configured ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending !== null}
                        onClick={() => void preview()}>
                        {m.personal_notifications_send_preview()}
                    </Button>
                ) : null}
                {channel.configured && descriptor.fields.length > 0 ? (
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={pending !== null}
                        aria-busy={pending === 'remove'}
                        onClick={() => void remove()}>
                        {m.personal_notifications_remove()}
                    </Button>
                ) : null}
            </div>
        </div>
    )
}
