import type { PublicationSummary } from '@/lib/api'
import { getZonedDateTimeParts } from '@/lib/date-time'

/** The slice of a channel's cadence rules a drag preview reads. */
export interface CalendarCadenceRules {
    readonly timeZone: string
    readonly dailyMax: number | null
    readonly weeklyMax: number | null
    readonly slots: readonly { readonly weekday: number; readonly minuteOfDay: number }[]
}

export interface CalendarMoveCadenceWarning {
    readonly channelId: string
    readonly rule: 'daily_max' | 'weekly_max'
    readonly maximum: number
    readonly count: number
}

/**
 * The period a cadence limit counts in, in the channel's own zone: the civil
 * day, or the Monday of the civil week. Mirrors the server's cadence period
 * (packages/db/src/channel-cadence.ts) so the preview names the same breach
 * the server would refuse.
 */
export function cadenceMovePeriod(
    at: number,
    timeZone: string,
    rule: 'daily_max' | 'weekly_max'
): string {
    const parts = getZonedDateTimeParts(at, timeZone)
    const day = `${parts.year}-${String(parts.month).padStart(2, '0')}-${String(parts.day).padStart(2, '0')}`
    if (rule === 'daily_max') return day
    const date = new Date(`${day}T12:00:00Z`)
    date.setUTCDate(date.getUTCDate() - ((date.getUTCDay() + 6) % 7))
    return date.toISOString().slice(0, 10)
}

/** States the server counts against a channel limit; planned never counts. */
function countsAgainstCadence(publication: PublicationSummary): boolean {
    return (
        publication.state === 'scheduled' ||
        publication.state === 'ready' ||
        publication.state === 'publishing' ||
        publication.state === 'published' ||
        publication.state === 'ambiguous'
    )
}

function countedAt(publication: PublicationSummary): number | null {
    return publication.publishedAt ?? publication.scheduledAt
}

/**
 * The channel limits a proposed move would break, counted over the
 * publications already loaded. This is a preview of the server's verdict,
 * not the verdict: the server recounts over every project on the channel
 * before anything is refused.
 */
export function calendarMoveCadenceWarnings({
    members,
    publications,
    rulesByChannel,
    shiftMs,
}: {
    readonly members: readonly PublicationSummary[]
    readonly publications: readonly PublicationSummary[]
    readonly rulesByChannel: ReadonlyMap<string, CalendarCadenceRules>
    readonly shiftMs: number
}): CalendarMoveCadenceWarning[] {
    const memberIds = new Set(members.map(member => member.id))
    const warnings = new Map<string, CalendarMoveCadenceWarning>()
    for (const member of members) {
        // Only work that will publish counts; a planned post may move anywhere.
        if (member.state !== 'scheduled' || member.scheduledAt === null) continue
        const rules = rulesByChannel.get(member.channelId)
        if (rules === undefined) continue
        const landsAt = member.scheduledAt + shiftMs
        for (const rule of ['daily_max', 'weekly_max'] as const) {
            const maximum = rule === 'daily_max' ? rules.dailyMax : rules.weeklyMax
            if (maximum === null) continue
            const period = cadenceMovePeriod(landsAt, rules.timeZone, rule)
            let count = 0
            for (const publication of publications) {
                if (publication.channelId !== member.channelId) continue
                if (memberIds.has(publication.id)) continue
                if (!countsAgainstCadence(publication)) continue
                const at = countedAt(publication)
                if (at === null) continue
                if (cadenceMovePeriod(at, rules.timeZone, rule) === period) count += 1
            }
            for (const fellow of members) {
                if (fellow.channelId !== member.channelId) continue
                if (fellow.state !== 'scheduled' || fellow.scheduledAt === null) continue
                if (
                    cadenceMovePeriod(fellow.scheduledAt + shiftMs, rules.timeZone, rule) === period
                )
                    count += 1
            }
            if (count <= maximum) continue
            const key = `${member.channelId}:${rule}`
            const existing = warnings.get(key)
            if (existing === undefined || count > existing.count)
                warnings.set(key, { channelId: member.channelId, rule, maximum, count })
        }
    }
    return [...warnings.values()]
}

/**
 * The channels of the move whose new time is exactly one of the channel's
 * queue slots, in the channel's cadence zone.
 */
export function calendarMoveSlotChannels({
    members,
    rulesByChannel,
    shiftMs,
}: {
    readonly members: readonly PublicationSummary[]
    readonly rulesByChannel: ReadonlyMap<string, CalendarCadenceRules>
    readonly shiftMs: number
}): string[] {
    const matched = new Set<string>()
    for (const member of members) {
        if (member.scheduledAt === null) continue
        if (member.state !== 'scheduled' && member.state !== 'planned') continue
        const rules = rulesByChannel.get(member.channelId)
        if (rules === undefined || rules.slots.length === 0) continue
        const parts = getZonedDateTimeParts(member.scheduledAt + shiftMs, rules.timeZone)
        const weekday = new Date(Date.UTC(parts.year, parts.month - 1, parts.day)).getUTCDay()
        const minuteOfDay = parts.hour * 60 + parts.minute
        if (rules.slots.some(slot => slot.weekday === weekday && slot.minuteOfDay === minuteOfDay))
            matched.add(member.channelId)
    }
    return [...matched]
}
