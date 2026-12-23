import { nextBestTimeInstant } from '@postdot/core'
import { Alert, AlertDescription } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogHeader,
    DialogTitle,
    DialogDescription,
    DialogFooter,
} from '@postdot/ui/components/dialog'
import { Input } from '@postdot/ui/components/input'
import { Label } from '@postdot/ui/components/label'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { AddIcon } from '@solar-icons/react/linear/add'
import { CloseIcon } from '@solar-icons/react/linear/close'
import { useQuery } from '@tanstack/react-query'
import { useEffect, useState } from 'react'

import { TimeZoneCombobox } from '@/components/time-zone-combobox'
import { api, ApiError, formatApiError, type Channel } from '@/lib/api'
import { composerBestTimeQueryKey } from '@/lib/composer-schedule'
import { formatClockTime, parseClockTime } from '@/lib/date-time'
import { formatInstant, usesTwelveHourClock, createDateTimeFormatter } from '@/lib/format'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/** Weekday order for the grid: Monday first, Sunday last (storage is 0 = Sunday). */
const weekdayOrder = [1, 2, 3, 4, 5, 6, 0]

function slotClock(minuteOfDay: number) {
    const hours = String(Math.floor(minuteOfDay / 60)).padStart(2, '0')
    const minutes = String(minuteOfDay % 60).padStart(2, '0')
    return `${hours}:${minutes}`
}

function clockMinute(value: string): number | null {
    const match = /^(\d{2}):(\d{2})$/.exec(value)
    if (match === null) return null
    const hours = Number(match[1])
    const minutes = Number(match[2])
    return hours <= 23 && minutes <= 59 ? hours * 60 + minutes : null
}

/**
 * One posting-time field, shaped like the date-time picker's time field: the
 * shared clock formatter renders it in the Studio locale's hour cycle (12-hour
 * only where the locale uses it), typed values parse back through the shared
 * clock parser, and the committed value stays `HH:mm` for storage. A native
 * time input would follow the browser locale instead and can clip.
 */
function SlotTimeInput({
    value,
    ariaLabel,
    disabled,
    locale,
    onCommit,
}: {
    readonly value: string
    readonly ariaLabel: string
    readonly disabled: boolean
    readonly locale: string
    readonly onCommit: (value: string) => void
}) {
    const twelveHour = usesTwelveHourClock(locale)
    const [text, setText] = useState(() => formatClockTime(value, locale))
    const [focused, setFocused] = useState(false)
    useEffect(() => {
        if (!focused) setText(formatClockTime(value, locale))
    }, [value, locale, focused])
    const step = (delta: number) => {
        const current = parseClockTime(text) ?? value
        const [hour = 0, minute = 0] = current.split(':').map(Number)
        const wrapped = (((hour * 60 + minute + delta) % 1440) + 1440) % 1440
        const next = `${String(Math.floor(wrapped / 60)).padStart(2, '0')}:${String(wrapped % 60).padStart(2, '0')}`
        setText(formatClockTime(next, locale))
        onCommit(next)
    }
    return (
        <Input
            type="text"
            inputMode={twelveHour ? 'text' : 'numeric'}
            autoComplete="off"
            maxLength={twelveHour ? 9 : 5}
            aria-label={ariaLabel}
            className="w-28 shrink-0 tabular-nums"
            value={text}
            disabled={disabled}
            placeholder={formatClockTime('09:00', locale)}
            onChange={event => setText(event.target.value)}
            onFocus={event => {
                setFocused(true)
                event.currentTarget.select()
            }}
            onBlur={() => {
                setFocused(false)
                const parsed = parseClockTime(text)
                if (parsed === null) {
                    setText(formatClockTime(value, locale))
                } else {
                    setText(formatClockTime(parsed, locale))
                    onCommit(parsed)
                }
            }}
            onKeyDown={event => {
                if (event.key === 'Enter') {
                    event.currentTarget.blur()
                } else if (event.key === 'ArrowUp') {
                    event.preventDefault()
                    step(1)
                } else if (event.key === 'ArrowDown') {
                    event.preventDefault()
                    step(-1)
                }
            }}
        />
    )
}

export function ChannelCadenceDialog({
    channel,
    projectId,
    workspaceId,
    timeZone,
    onClose,
    onChanged,
}: {
    channel: Pick<Channel, 'id' | 'name'>
    projectId?: string
    workspaceId?: string
    timeZone: string
    onClose: () => void
    onChanged: () => Promise<void>
}) {
    const query = useQuery({
        queryKey: ['channel-cadence', workspaceId, projectId, channel.id],
        queryFn: () =>
            workspaceId
                ? api.getWorkspaceChannelCadence(workspaceId, channel.id)
                : api.getChannelCadence(projectId!, channel.id),
    })
    // The best-time hint is project-scoped; workspace-only dialogs skip it.
    const bestTimeQuery = useQuery({
        queryKey: composerBestTimeQueryKey(projectId ?? '', channel.id),
        queryFn: () => api.getChannelBestTime(projectId!, channel.id),
        enabled: projectId !== undefined,
        retry: 1,
        staleTime: 60 * 60 * 1000,
    })
    return (
        <Dialog
            open
            onOpenChange={open => {
                if (!open) onClose()
            }}>
            <DialogContent className="flex max-h-[calc(100dvh-2rem)] flex-col overflow-hidden">
                <DialogHeader>
                    <DialogTitle>{m.cadence_title({ channel: channel.name })}</DialogTitle>
                    <DialogDescription>{m.cadence_description()}</DialogDescription>
                </DialogHeader>
                {query.isPending ? (
                    <SkeletonRegion className="grid gap-3" label={m.cadence_loading()}>
                        <Skeleton className="h-9 w-full rounded-md" />
                        <Skeleton className="h-9 w-full rounded-md" />
                        <Skeleton className="h-9 w-2/3 rounded-md" />
                    </SkeletonRegion>
                ) : null}
                {query.isError ? (
                    <Alert variant="destructive">
                        <AlertDescription>{formatApiError(query.error)}</AlertDescription>
                        <Button variant="outline" onClick={() => void query.refetch()}>
                            {m.cadence_retry()}
                        </Button>
                    </Alert>
                ) : null}
                {query.data ? (
                    <CadenceForm
                        key={query.data.rules?.revision ?? 0}
                        data={query.data}
                        timeZone={timeZone}
                        bestTime={bestTimeQuery.data}
                        onConfigure={input =>
                            workspaceId
                                ? api.configureWorkspaceChannelCadence(
                                      workspaceId,
                                      channel.id,
                                      input
                                  )
                                : api.configureChannelCadence(projectId!, channel.id, input)
                        }
                        onReload={() => query.refetch()}
                        onSaved={async () => {
                            await query.refetch()
                            await onChanged()
                            onClose()
                        }}
                    />
                ) : null}
            </DialogContent>
        </Dialog>
    )
}
function CadenceForm({
    data,
    timeZone,
    bestTime,
    onConfigure,
    onSaved,
    onReload,
}: {
    data: Awaited<ReturnType<typeof api.getChannelCadence>>
    timeZone: string
    bestTime?: Awaited<ReturnType<typeof api.getChannelBestTime>>
    onConfigure: (input: Parameters<typeof api.configureChannelCadence>[2]) => Promise<unknown>
    onReload: () => Promise<unknown>
    onSaved: () => Promise<void>
}) {
    const { locale } = useLanguage()
    const [zone, setZone] = useState(data.rules?.timeZone ?? timeZone)
    const [daily, setDaily] = useState(data.rules?.dailyMax?.toString() ?? '')
    const [weekly, setWeekly] = useState(data.rules?.weeklyMax?.toString() ?? '')
    const [spacing, setSpacing] = useState(
        data.rules?.minimumIntervalMs ? String(data.rules.minimumIntervalMs / 60000) : ''
    )
    const [slotTimes, setSlotTimes] = useState<Readonly<Record<number, readonly string[]>>>(() => {
        const grouped: Record<number, string[]> = {}
        for (const slot of data.rules?.slots ?? []) {
            const times = grouped[slot.weekday] ?? []
            times.push(slotClock(slot.minuteOfDay))
            grouped[slot.weekday] = times
        }
        return grouped
    })
    const weekdayName = (weekday: number) =>
        createDateTimeFormatter(locale, { weekday: 'long', timeZone: 'UTC' }).format(
            // 2026-01-04 is a Sunday, the storage origin (weekday 0).
            new Date(Date.UTC(2026, 0, 4 + weekday))
        )
    const setDayTimes = (weekday: number, times: readonly string[]) =>
        setSlotTimes(current => ({ ...current, [weekday]: times }))
    const [error, setError] = useState<string | null>(null)
    const [pending, setPending] = useState(false)
    const [stale, setStale] = useState(false)
    const disabled = pending || !data.canManage
    // The best-time suggestion names the hours this channel's own posts did
    // best in, as a hint for which slots to add. It stays silent when the
    // channel has too few measured posts to say anything honest.
    const bestTimeSuggestion =
        bestTime !== undefined && bestTime.status === 'ok'
            ? bestTime.slots
                  .map(slot => {
                      const instant = nextBestTimeInstant(
                          Date.now(),
                          { weekday: slot.weekday, hour: slot.hour },
                          bestTime.timeZone
                      )
                      return instant === null
                          ? null
                          : formatInstant(instant, {
                                locale,
                                timeZone: bestTime.timeZone,
                                parts: 'time',
                                weekday: true,
                            })
                  })
                  .filter((time): time is string => time !== null)
                  .join(', ')
            : null
    const limit = (
        id: string,
        label: string,
        before: string,
        after: string,
        value: string,
        set: (value: string) => void
    ) => (
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm">
            <span>{before}</span>
            <Input
                id={id}
                aria-label={label}
                type="number"
                inputMode="numeric"
                min={1}
                step={1}
                className="w-20 tabular-nums"
                value={value}
                disabled={disabled}
                onChange={event => set(event.target.value)}
            />
            <span>{after}</span>
        </div>
    )
    return (
        <form
            className="flex min-h-0 flex-col gap-5"
            onSubmit={async event => {
                event.preventDefault()
                setPending(true)
                setError(null)
                try {
                    await onConfigure({
                        expectedRevision: data.rules?.revision ?? 0,
                        timeZone: zone,
                        dailyMax: daily === '' ? null : Number(daily),
                        weeklyMax: weekly === '' ? null : Number(weekly),
                        minimumIntervalMs:
                            spacing === '' ? null : Math.round(Number(spacing) * 60000),
                        slots: weekdayOrder.flatMap(weekday =>
                            (slotTimes[weekday] ?? []).flatMap(time => {
                                const minuteOfDay = clockMinute(time)
                                return minuteOfDay === null ? [] : [{ weekday, minuteOfDay }]
                            })
                        ),
                    })
                    await onSaved()
                } catch (caught) {
                    setError(formatApiError(caught))
                    setStale(caught instanceof ApiError && caught.code === 'write_conflict')
                } finally {
                    setPending(false)
                }
            }}>
            <div className="min-h-0 space-y-5 overflow-y-auto px-0.5 pb-1">
                <div className="space-y-3">
                    {limit(
                        'cadence-daily',
                        m.cadence_daily(),
                        m.cadence_at_most(),
                        m.cadence_unit_day(),
                        daily,
                        setDaily
                    )}
                    {limit(
                        'cadence-weekly',
                        m.cadence_weekly(),
                        m.cadence_at_most(),
                        m.cadence_unit_week(),
                        weekly,
                        setWeekly
                    )}
                    <p className="text-xs text-muted-foreground">{m.cadence_limits_hint()}</p>
                </div>
                <div className="space-y-2">
                    {limit(
                        'cadence-spacing',
                        m.cadence_spacing(),
                        m.cadence_at_least(),
                        m.cadence_unit_minutes(),
                        spacing,
                        setSpacing
                    )}
                    <p className="text-xs text-muted-foreground">{m.cadence_spacing_hint()}</p>
                </div>
                <div className="space-y-2">
                    <Label htmlFor="cadence-timezone">{m.cadence_timezone()}</Label>
                    <TimeZoneCombobox
                        id="cadence-timezone"
                        label={m.cadence_timezone()}
                        value={zone}
                        disabled={disabled}
                        onValueChange={setZone}
                    />
                </div>
                <div className="space-y-2">
                    <Label>{m.slots_title()}</Label>
                    <p className="text-xs text-muted-foreground">{m.slots_description()}</p>
                    {bestTimeSuggestion !== null && bestTimeSuggestion !== '' ? (
                        <p
                            className="text-xs text-muted-foreground"
                            data-best-time-suggestion="true">
                            {m.cadence_best_time_hint({ times: bestTimeSuggestion })}
                        </p>
                    ) : null}
                    <div className="grid gap-1.5">
                        {weekdayOrder.map(weekday => {
                            const day = weekdayName(weekday)
                            const times = slotTimes[weekday] ?? []
                            return (
                                <div key={weekday} className="flex items-center gap-2 text-sm">
                                    <span className="w-28 shrink-0">{day}</span>
                                    <div className="flex min-w-0 items-center gap-2 overflow-x-auto pb-px">
                                        {times.map((time, index) => (
                                            <span
                                                key={index}
                                                className="flex shrink-0 items-center gap-0.5">
                                                <SlotTimeInput
                                                    value={time}
                                                    ariaLabel={m.slots_time_label({ day })}
                                                    disabled={disabled}
                                                    locale={locale}
                                                    onCommit={committed =>
                                                        setDayTimes(
                                                            weekday,
                                                            times.map((current, i) =>
                                                                i === index ? committed : current
                                                            )
                                                        )
                                                    }
                                                />
                                                <Button
                                                    type="button"
                                                    variant="ghost"
                                                    size="icon-xs"
                                                    aria-label={m.slots_remove_time({ day })}
                                                    disabled={disabled}
                                                    onClick={() =>
                                                        setDayTimes(
                                                            weekday,
                                                            times.filter((_, i) => i !== index)
                                                        )
                                                    }>
                                                    <CloseIcon
                                                        aria-hidden="true"
                                                        className="size-3.5"
                                                    />
                                                </Button>
                                            </span>
                                        ))}
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="xs"
                                            className="shrink-0"
                                            aria-label={`${m.slots_add_time_short()}: ${day}`}
                                            disabled={disabled}
                                            onClick={() =>
                                                setDayTimes(weekday, [...times, '09:00'])
                                            }>
                                            <AddIcon aria-hidden="true" className="size-3.5" />
                                            {m.slots_add_time_short()}
                                        </Button>
                                    </div>
                                </div>
                            )
                        })}
                    </div>
                </div>
                {error ? (
                    <Alert variant="destructive" role="alert">
                        <AlertDescription>{error}</AlertDescription>
                        {stale ? (
                            <Button type="button" variant="outline" onClick={() => void onReload()}>
                                {m.cadence_reload()}
                            </Button>
                        ) : null}
                    </Alert>
                ) : null}
            </div>
            {data.canManage ? (
                <DialogFooter>
                    <Button type="submit" disabled={pending}>
                        {m.cadence_save()}
                    </Button>
                </DialogFooter>
            ) : null}
        </form>
    )
}
