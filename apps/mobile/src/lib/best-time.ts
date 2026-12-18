import { nextBestTimeInstant, type BestTimeResponse } from '@postdot/core'

export interface BestTimeSlotInstant {
    readonly instant: number
    /** 0 = Sunday to 6 = Saturday, in the response time zone. */
    readonly weekday: number
    readonly hour: number
}

/** The next instant of every ranked slot, soonest first, past slots dropped. */
export function bestTimeSlotInstants(
    response: BestTimeResponse,
    now: number
): readonly BestTimeSlotInstant[] {
    if (response.status !== 'ok') return []
    return response.slots.flatMap(slot => {
        const instant = nextBestTimeInstant(now, slot, response.timeZone)
        return instant === null ? [] : [{ instant, weekday: slot.weekday, hour: slot.hour }]
    })
}

/** The sample note under the slots: `from {count} posts` in the locale wording. */
export function fillBestTimeNote(template: string, count: number): string {
    return template.replace('{count}', String(count))
}
