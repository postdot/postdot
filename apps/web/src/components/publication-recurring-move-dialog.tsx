import { Button } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogDescription,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'

import type { PublicationSummary } from '@/lib/api'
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
