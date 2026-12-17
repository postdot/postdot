import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { Field, FieldLabel } from '@postdot/ui/components/field'
import { CalendarAddIcon } from '@solar-icons/react/linear/calendar-add'
import { useEffect, useState } from 'react'

import { DateTimePicker } from '@/components/date-time-picker'
import {
    dateTimeLocalErrorMessage,
    futureScheduleSeed,
    parseDateTimeLocal,
    toDateTimeLocal,
} from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

export function PublicationBulkScheduleDialog({
    currentScheduledAt,
    onOpenChange,
    onSchedule,
    open,
    pending,
    publicationCount,
    selectedCount,
    timeZone,
    title,
}: {
    /** The selection's current time, when every selected publication shares one (PUB-07). */
    readonly currentScheduledAt?: number | null
    readonly onOpenChange: (open: boolean) => void
    readonly onSchedule: (scheduledAt: number) => Promise<boolean>
    readonly open: boolean
    readonly pending: boolean
    /**
     * Channel publications the action will move. The title names the selected
     * posts (what the selection bar counted); when the posts fan out to more
     * channel publications, one muted line reconciles the two counts (P3).
     */
    readonly publicationCount?: number
    readonly selectedCount: number
    readonly timeZone: string
    /** First scheduling (PUB-11) is not a reschedule: the caller names it. */
    readonly title?: string
}) {
    const { locale } = useLanguage()
    const [scheduleValue, setScheduleValue] = useState('')
    const [scheduleError, setScheduleError] = useState<string | null>(null)

    useEffect(() => {
        if (!open) return
        // Rescheduling starts from where the work already sits, not from today (PUB-07),
        // but never on a past time: overdue work seeds the next valid future time.
        const seed = futureScheduleSeed(currentScheduledAt, Date.now())
        setScheduleValue(toDateTimeLocal(seed, timeZone))
        setScheduleError(null)
    }, [open, timeZone, currentScheduledAt])

    function handleSchedule() {
        const parsed = parseDateTimeLocal(scheduleValue, timeZone)
        if (parsed === null) {
            setScheduleError(m.queue_reschedule_required())
            return
        }
        if (typeof parsed !== 'number') {
            setScheduleError(dateTimeLocalErrorMessage(parsed, { timeZone }))
            return
        }
        if (parsed < Date.now()) {
            setScheduleError(dateTimeLocalErrorMessage('past', { timeZone }))
            return
        }

        void onSchedule(parsed).then(succeeded => {
            if (succeeded) onOpenChange(false)
        })
    }

    return (
        <Dialog open={open} onOpenChange={onOpenChange}>
            <DialogContent>
                <DialogHeader>
                    <DialogTitle>
                        {title ?? m.queue_reschedule_title({ count: selectedCount })}
                    </DialogTitle>
                    {publicationCount !== undefined && publicationCount !== selectedCount ? (
                        <p className="text-sm text-muted-foreground">
                            {m.queue_reschedule_together_message({ count: publicationCount })}
                        </p>
                    ) : null}
                </DialogHeader>

                <Field className="gap-1.5">
                    <FieldLabel htmlFor="bulk-publication-schedule">
                        {m.queue_reschedule_deliver_at()}
                    </FieldLabel>
                    <DateTimePicker
                        id="bulk-publication-schedule"
                        value={scheduleValue}
                        ariaInvalid={scheduleError !== null}
                        onChange={value => {
                            setScheduleValue(value)
                            setScheduleError(null)
                        }}
                        disabled={pending}
                        autoFocus
                        dateLabel={m.date_time_picker_date()}
                        locale={locale}
                        placeholder={m.date_time_picker_placeholder()}
                        timeLabel={m.date_time_picker_time()}
                        timeZone={timeZone}
                        popoverSide="top"
                    />
                    {scheduleError !== null ? (
                        <p className="text-sm text-destructive" role="alert">
                            {scheduleError}
                        </p>
                    ) : null}
                </Field>

                <DialogFooter>
                    <Button
                        type="button"
                        variant="ghost"
                        onClick={() => onOpenChange(false)}
                        disabled={pending}>
                        {m.common_cancel()}
                    </Button>
                    <Button type="button" onClick={handleSchedule} disabled={pending}>
                        <CalendarAddIcon aria-hidden="true" />
                        {m.queue_reschedule_submit()}
                    </Button>
                </DialogFooter>
            </DialogContent>
        </Dialog>
    )
}
