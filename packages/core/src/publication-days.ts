/** One civil day of a project, as `YYYY-MM-DD`, with what became of its publications. */
export interface PublicationDay {
    readonly date: string
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
}

export interface PublicationDaysView {
    /** From the first publication on, a week at least: what was before it says nothing. */
    readonly days: readonly PublicationDay[]
    /** Few enough for each day to carry its name and its number. */
    readonly named: boolean
    /** The days that carry a date when there are many, by their place. */
    readonly marks: readonly number[]
    /** The day with the most publications, by its place; the latest of them. */
    readonly busiest: number
    /** The highest column. */
    readonly most: number
    /** Days with something in them, and the first of these. */
    readonly active: number
    readonly since: string
}

const week = 7
export const totalOfDay = (day: PublicationDay) => day.published + day.failed + day.ambiguous

/** How to draw the days of a period; null when nothing happened in it. */
export function viewPublicationDays(all: readonly PublicationDay[]): PublicationDaysView | null {
    const first = all.findIndex(day => totalOfDay(day) > 0)
    if (first === -1) return null
    const days = all.slice(Math.max(0, Math.min(first, all.length - week)))
    const totals = days.map(totalOfDay)
    const most = Math.max(...totals)
    const named = days.length <= week
    const steps = Math.min(4, days.length - 1)
    return {
        days,
        named,
        marks: named
            ? days.map((_, index) => index)
            : Array.from({ length: steps + 1 }, (_, step) =>
                  Math.round((step * (days.length - 1)) / steps)
              ),
        busiest: totals.lastIndexOf(most),
        most,
        active: totals.filter(total => total > 0).length,
        since: all[first]!.date,
    }
}

/**
 * How to name some days side by side under narrow bars: shortened, or with one letter in the
 * languages whose shortened names are nearly whole words. All alike, and none cut.
 */
export const weekdayStyle = (
    days: readonly Pick<PublicationDay, 'date'>[],
    short: (date: string) => string
): 'short' | 'narrow' => (days.some(({ date }) => short(date).length > 6) ? 'narrow' : 'short')
