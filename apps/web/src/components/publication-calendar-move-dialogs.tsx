import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { useEffect, useState } from 'react'

import { DateTimePicker } from '@/components/date-time-picker'
import type { PublicationSummary } from '@/lib/api'
import {
    dateTimeLocalErrorMessage,
    formatProjectDateTime,
    futureScheduleSeed,
    parseDateTimeLocal,
    toDateTimeLocal,
} from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { formatMessageNumber } from '@/lib/message-number'
import * as m from '@/paraglide/messages.js'

export type CalendarMoveScope = 'occurrence' | 'following'

export function isRecurringMember(publication: PublicationSummary): boolean {
    return publication.recurrence?.active === true
}

export function entryIsRecurring(
    members: readonly PublicationSummary[]
): PublicationSummary | null {
    return members.find(isRecurringMember) ?? null
}

/** Work that can still change its time: scheduled, or planned and staying so. */
export function entryIsMovable(members: readonly PublicationSummary[]): boolean {
    return (
        members.length > 0 &&
        members.every(
            publication =>
                (publication.state === 'scheduled' || publication.state === 'planned') &&
                publication.scheduledAt !== null
        )
    )
}

/**
 * The question a drop of a recurring post must answer before anything is
 * saved: does the rest of the chain follow the new time, or keep its dates?
 */
export function PublicationRecurringMoveDialog({
    intervalDays,
    newTime,
    onChoose,
    onOpenChange,
    open,
}: {
    readonly intervalDays: number
    readonly newTime: string
    readonly onChoose: (scope: CalendarMoveScope) => void
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
}) {
    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.calendar_recur_move_title()}</DialogTitle>
                    <DialogDescription>
                        {m.calendar_recur_move_description({
                            days: formatMessageNumber(intervalDays),
                            time: newTime,
                        })}
                    </DialogDescription>
                </DialogHeader>
                <div className="grid gap-2" data-recurring-move-options="true">
                    <Button
                        type="button"
                        variant="secondary"
                        className="h-auto justify-start px-3 py-2.5 text-start whitespace-normal"
                        data-recurring-move-scope="occurrence"
                        onClick={() => onChoose('occurrence')}>
                        <span className="grid gap-0.5">
                            <span className="font-medium">
                                {m.calendar_recur_occurrence_label()}
                            </span>
                            <span className="text-xs font-normal text-muted-foreground">
                                {m.calendar_recur_occurrence_description()}
                            </span>
                        </span>
                    </Button>
                    <Button
                        type="button"
                        variant="secondary"
                        className="h-auto justify-start px-3 py-2.5 text-start whitespace-normal"
                        data-recurring-move-scope="following"
                        onClick={() => onChoose('following')}>
                        <span className="grid gap-0.5">
                            <span className="font-medium">
                                {m.calendar_recur_following_label()}
                            </span>
                            <span className="text-xs font-normal text-muted-foreground">
                                {m.calendar_recur_following_description()}
                            </span>
                        </span>
                    </Button>
                </div>
                <DialogFooter>
                    <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                        {m.common_cancel()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}

/**
 * "Move to…" from the entry menu: the keyboard path to the same move a drag
 * makes, choosing an absolute date and time. A recurring post answers the
 * same scope question here, before anything is saved.
 */
export function PublicationMoveToDialog({
    members,
    onConfirm,
    onOpenChange,
    open,
    timeZone,
}: {
    readonly members: readonly PublicationSummary[]
    readonly onConfirm: (
        next: Readonly<Record<string, number>>,
        previous: Readonly<Record<string, number>>,
        scope?: CalendarMoveScope
    ) => void
    readonly onOpenChange: (open: boolean) => void
    readonly open: boolean
    readonly timeZone: string
}) {
    const { locale } = useLanguage()
    const lead = members[0]
    const recurring = entryIsRecurring(members)
    const anyPlanned = members.some(publication => publication.state === 'planned')
    const [value, setValue] = useState('')
    const [error, setError] = useState<string | null>(null)
    const [scope, setScope] = useState<CalendarMoveScope>('following')

    useEffect(() => {
        if (!open || lead === undefined) return
        const seed = futureScheduleSeed(lead.scheduledAt, Date.now())
        setValue(toDateTimeLocal(seed, timeZone))
        setError(null)
        setScope('following')
    }, [open, lead, timeZone])

    function handleConfirm() {
        if (lead?.scheduledAt == null) return
        const parsed = parseDateTimeLocal(value, timeZone)
        if (parsed === null) {
            setError(m.queue_reschedule_required())
            return
        }
        if (typeof parsed !== 'number') {
            setError(dateTimeLocalErrorMessage(parsed, { timeZone }))
            return
        }
        if (parsed <= Date.now()) {
            setError(dateTimeLocalErrorMessage('past', { timeZone }))
            return
        }
        const shift = parsed - lead.scheduledAt
        const next: Record<string, number> = {}
        const previous: Record<string, number> = {}
        for (const member of members) {
            if (member.scheduledAt === null) continue
            previous[member.id] = member.scheduledAt
            next[member.id] = member.scheduledAt + shift
        }
        onConfirm(next, previous, recurring === null ? undefined : scope)
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>{m.calendar_move_to_title()}</DialogTitle>
                    {lead?.scheduledAt != null ? (
                        <DialogDescription>
                            {m.calendar_move_to_description({
                                time: formatProjectDateTime(lead.scheduledAt, timeZone, locale),
                            })}
                        </DialogDescription>
                    ) : null}
                </DialogHeader>
                <Field className="gap-1.5">
                    <FieldLabel htmlFor="calendar-move-to-at">
                        {m.calendar_move_to_label()}
                    </FieldLabel>
                    <DateTimePicker
                        id="calendar-move-to-at"
                        value={value}
                        ariaInvalid={error !== null}
                        onChange={nextValue => {
                            setValue(nextValue)
                            setError(null)
                        }}
                        autoFocus
                        dateLabel={m.date_time_picker_date()}
                        locale={locale}
                        placeholder={m.date_time_picker_placeholder()}
                        timeLabel={m.date_time_picker_time()}
                        timeZone={timeZone}
                        popoverSide="top"
                    />
                    {error !== null ? (
                        <p className="text-sm text-destructive" role="alert">
                            {error}
                        </p>
                    ) : null}
                </Field>
                {anyPlanned ? (
                    <p className="text-sm text-muted-foreground">
                        {m.calendar_move_to_planned_hint()}
                    </p>
                ) : null}
                {recurring === null ? null : (
                    <fieldset className="grid gap-2">
                        <legend className="text-sm font-medium">
                            {m.calendar_recur_move_title()}
                        </legend>
                        {(
                            [
                                ['occurrence', m.calendar_recur_occurrence_label()],
                                ['following', m.calendar_recur_following_label()],
                            ] as const
                        ).map(([option, label]) => (
                            <label
                                className="flex items-center gap-2 text-sm"
                                key={option}
                                data-move-to-scope={option}>
                                <input
                                    type="radio"
                                    name="calendar-move-to-scope"
                                    value={option}
                                    checked={scope === option}
                                    onChange={() => setScope(option)}
                                />
                                {label}
                            </label>
                        ))}
                    </fieldset>
                )}
                <DialogFooter>
                    <Button type="button" variant="ghost" onClick={() => onOpenChange(false)}>
                        {m.common_cancel()}
                    </Button>
                    <Button type="button" onClick={handleConfirm} data-move-to-confirm="true">
                        {m.calendar_move_to_submit()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
