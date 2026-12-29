import { DomainInvariantError } from '@postdot/core'

import { cadencePeriod, type ChannelCadence } from './channel-cadence'
import type { DatabaseHandle } from './client'
import { chunksOf } from './sql/sequential'

/** One weekly posting slot: weekday 0 (Sunday) to 6 (Saturday), minute of day 0 to 1439. */
export interface ChannelSlot {
    readonly weekday: number
    readonly minuteOfDay: number
}

export interface FreeSlotResult {
    /** At least one requested channel defines slots. */
    readonly hasSlots: boolean
    /** Fewer than the requested slots were free within the eight-week search horizon. */
    readonly exhausted: boolean
    readonly slots: { at: number }[]
}

const dayMs = 86400000
/** Slot searches look at most eight weeks ahead; after that the answer is "full". */
export const slotSearchHorizonMs = 8 * 7 * dayMs

export function validateSlots(input: readonly ChannelSlot[]): ChannelSlot[] {
    const seen = new Set<string>()
    const slots: ChannelSlot[] = []
    for (const slot of input) {
        if (
            !Number.isSafeInteger(slot.weekday) ||
            slot.weekday < 0 ||
            slot.weekday > 6 ||
            !Number.isSafeInteger(slot.minuteOfDay) ||
            slot.minuteOfDay < 0 ||
            slot.minuteOfDay > 1439
        ) {
            throw new DomainInvariantError(
                'invalid_input',
                'Slots need a weekday from 0 to 6 and a minute of day from 0 to 1439'
            )
        }
        const key = `${slot.weekday}:${slot.minuteOfDay}`
        if (seen.has(key)) continue
        seen.add(key)
        slots.push({ weekday: slot.weekday, minuteOfDay: slot.minuteOfDay })
    }
    slots.sort((a, b) => a.weekday - b.weekday || a.minuteOfDay - b.minuteOfDay)
    return slots
}

const partsFormatters = new Map<string, Intl.DateTimeFormat>()

function zonedParts(at: number, timeZone: string) {
    let formatter = partsFormatters.get(timeZone)
    if (formatter === undefined) {
        formatter = new Intl.DateTimeFormat('en-CA', {
            timeZone,
            year: 'numeric',
            month: '2-digit',
            day: '2-digit',
            hour: '2-digit',
            minute: '2-digit',
            hourCycle: 'h23',
        })
        partsFormatters.set(timeZone, formatter)
    }
    const parts = formatter.formatToParts(at)
    const part = (name: string) => Number(parts.find(item => item.type === name)!.value)
    return {
        year: part('year'),
        month: part('month'),
        day: part('day'),
        hour: part('hour') % 24,
        minute: part('minute'),
    }
}

function sameCivil(
    a: ReturnType<typeof zonedParts>,
    b: { year: number; month: number; day: number; hour: number; minute: number }
) {
    return (
        a.year === b.year &&
        a.month === b.month &&
        a.day === b.day &&
        a.hour === b.hour &&
        a.minute === b.minute
    )
}

/**
 * The instant a local date and time in a zone refers to, or null when that
 * local time does not exist (the spring-forward gap). When it happens twice
 * (the fall-back overlap) the earlier instant wins.
 */
export function slotInstant(
    civil: { year: number; month: number; day: number; hour: number; minute: number },
    timeZone: string
): number | null {
    const naive = Date.UTC(civil.year, civil.month - 1, civil.day, civil.hour, civil.minute)
    const offsets = new Set<number>()
    for (let probe = naive - 36 * 3600000; probe <= naive + 36 * 3600000; probe += 1800000) {
        const zoned = zonedParts(probe, timeZone)
        offsets.add(
            (Date.UTC(zoned.year, zoned.month - 1, zoned.day, zoned.hour, zoned.minute) - probe) /
                60000
        )
    }
    const candidates = [...offsets]
        .map(offset => naive - offset * 60000)
        .filter(candidate => sameCivil(zonedParts(candidate, timeZone), civil))
        .sort((a, b) => a - b)
    return candidates[0] ?? null
}

/** Slot instants one channel offers in [fromMs, fromMs + horizon], in its zone. */
function channelSlotInstants(
    slots: readonly ChannelSlot[],
    timeZone: string,
    fromMs: number
): Set<number> {
    const horizon = fromMs + slotSearchHorizonMs
    const start = zonedParts(fromMs, timeZone)
    const startCivil = Date.UTC(start.year, start.month - 1, start.day)
    const byWeekday = new Map<number, ChannelSlot[]>()
    for (const slot of slots) {
        const list = byWeekday.get(slot.weekday) ?? []
        list.push(slot)
        byWeekday.set(slot.weekday, list)
    }
    const instants = new Set<number>()
    const end = zonedParts(horizon, timeZone)
    const endCivil = Date.UTC(end.year, end.month - 1, end.day)
    for (let date = startCivil; date <= endCivil; date += dayMs) {
        const civilDate = new Date(date)
        const weekdaySlots = byWeekday.get(civilDate.getUTCDay())
        if (weekdaySlots === undefined) continue
        for (const slot of weekdaySlots) {
            const at = slotInstant(
                {
                    year: civilDate.getUTCFullYear(),
                    month: civilDate.getUTCMonth() + 1,
                    day: civilDate.getUTCDate(),
                    hour: Math.floor(slot.minuteOfDay / 60),
                    minute: slot.minuteOfDay % 60,
                },
                timeZone
            )
            if (at !== null && at >= fromMs && at <= horizon) instants.add(at)
        }
    }
    return instants
}

export function createChannelSlotStore(database: DatabaseHandle) {
    const sql = database.sql
    const get = async (channelId: string): Promise<ChannelSlot[]> =>
        await sql
            .statement<ChannelSlot, [string]>(
                'select weekday, minute_of_day as minuteOfDay from channel_slots where channel_id=? order by weekday, minute_of_day'
            )
            .all(channelId)
    const getMany = async (channelIds: readonly string[]): Promise<Map<string, ChannelSlot[]>> => {
        const byChannel = new Map<string, ChannelSlot[]>()
        for (const chunk of chunksOf(channelIds)) {
            const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ')
            const rows = await sql
                .statement<ChannelSlot & { channelId: string }, [string, ...string[]]>(
                    `select channel_id as channelId, weekday, minute_of_day as minuteOfDay from channel_slots where channel_id in (${placeholders}) order by weekday, minute_of_day`
                )
                .all(chunk[0]!, ...chunk.slice(1))
            for (const row of rows) {
                const list = byChannel.get(row.channelId) ?? []
                list.push({ weekday: row.weekday, minuteOfDay: row.minuteOfDay })
                byChannel.set(row.channelId, list)
            }
        }
        return byChannel
    }
    /** Replaces a channel's slots. Called inside the cadence writer's transaction. */
    const replace = async (channelId: string, slots: readonly ChannelSlot[]) => {
        await sql.statement('delete from channel_slots where channel_id=?').run(channelId)
        for (const slot of slots) {
            await sql
                .statement(
                    'insert into channel_slots (channel_id, weekday, minute_of_day) values (?,?,?)'
                )
                .run(channelId, slot.weekday, slot.minuteOfDay)
        }
    }
    return {
        get,
        getMany,
        replace,
        /**
         * The next free slot instants shared by every slot-bearing channel.
         * A channel without slots adds no weekday constraint, but no slot
         * is offered until at least one channel defines slots. Cadence
         * limits still apply: a candidate that would pass a channel's daily
         * or weekly maximum, or sit inside its minimum gap, is skipped.
         * Planned publications neither occupy a slot nor count here.
         */
        async findFree(input: {
            projectTimeZone: string
            channelIds: readonly string[]
            fromMs: number
            count: number
        }): Promise<FreeSlotResult> {
            return database.sql.transaction(async () => {
                const channelIds = [...new Set(input.channelIds)]
                const slotsByChannel = await getMany(channelIds)
                const constrained = channelIds.filter(
                    channelId => (slotsByChannel.get(channelId)?.length ?? 0) > 0
                )
                if (constrained.length === 0)
                    return { hasSlots: false, exhausted: false, slots: [] }
                const lastEffectAt = new Map<string, number>()
                const rulesByChannel = new Map<string, ChannelCadence>()
                for (const chunk of chunksOf(channelIds)) {
                    const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ')
                    const rows = await sql
                        .statement<
                            ChannelCadence & { lastEffectAt: number | null },
                            [string, ...string[]]
                        >(
                            `select channel_id as channelId, revision, time_zone as timeZone, daily_max as dailyMax, weekly_max as weeklyMax, minimum_interval_ms as minimumIntervalMs, last_effect_at as lastEffectAt from channel_cadence where channel_id in (${placeholders})`
                        )
                        .all(chunk[0]!, ...chunk.slice(1))
                    for (const row of rows) {
                        rulesByChannel.set(row.channelId, row)
                        if (row.lastEffectAt !== null)
                            lastEffectAt.set(row.channelId, row.lastEffectAt)
                    }
                }
                const zoneFor = (channelId: string) =>
                    rulesByChannel.get(channelId)?.timeZone ?? input.projectTimeZone
                let candidates: Set<number> | null = null
                for (const channelId of constrained) {
                    const instants = channelSlotInstants(
                        slotsByChannel.get(channelId)!,
                        zoneFor(channelId),
                        input.fromMs
                    )
                    if (candidates === null) {
                        candidates = instants
                    } else {
                        const prior: Set<number> = candidates
                        candidates = new Set([...prior].filter(at => instants.has(at)))
                    }
                    if (candidates.size === 0) break
                }
                const horizon = input.fromMs + slotSearchHorizonMs
                const occupied = new Map<string, Set<number>>()
                const dayCounts = new Map<string, Map<string, number>>()
                const weekCounts = new Map<string, Map<string, number>>()
                const countFor = (
                    counts: Map<string, Map<string, number>>,
                    channelId: string,
                    period: string
                ) => counts.get(channelId)?.get(period) ?? 0
                const bump = (
                    counts: Map<string, Map<string, number>>,
                    channelId: string,
                    period: string
                ) => {
                    const periods = counts.get(channelId) ?? new Map<string, number>()
                    periods.set(period, (periods.get(period) ?? 0) + 1)
                    counts.set(channelId, periods)
                }
                for (const chunk of chunksOf(channelIds)) {
                    const placeholders = chunk.map((_, index) => `?${index + 1}`).join(', ')
                    const rows = await sql
                        .statement<
                            { channelId: string; at: number; publishedAt: number | null },
                            [string, ...string[]]
                        >(
                            `select channel_id as channelId, coalesce(published_at, scheduled_at, updated_at) as at, published_at as publishedAt
                             from publications where channel_id in (${placeholders})
                             and imported_at is null
                             and state in ('scheduled','ready','publishing','published','ambiguous')`
                        )
                        .all(chunk[0]!, ...chunk.slice(1))
                    for (const row of rows) {
                        if (row.publishedAt !== null)
                            lastEffectAt.set(
                                row.channelId,
                                Math.max(lastEffectAt.get(row.channelId) ?? 0, row.publishedAt)
                            )
                        // Count full calendar weeks at both edges, including clock changes.
                        if (row.at < input.fromMs - 8 * dayMs || row.at > horizon + 8 * dayMs)
                            continue
                        const taken = occupied.get(row.channelId) ?? new Set<number>()
                        taken.add(row.at)
                        occupied.set(row.channelId, taken)
                        const zone = zoneFor(row.channelId)
                        const period = cadencePeriod(row.at, zone)
                        bump(dayCounts, row.channelId, period.day)
                        bump(weekCounts, row.channelId, period.week)
                    }
                }
                const lastSelected = new Map<string, number>()
                const accepted: number[] = []
                for (const at of [...(candidates ?? [])].sort((a, b) => a - b)) {
                    if (accepted.length >= input.count) break
                    let free = true
                    for (const channelId of channelIds) {
                        if (occupied.get(channelId)?.has(at) === true) {
                            free = false
                            break
                        }
                        const rules = rulesByChannel.get(channelId)
                        if (rules === undefined) continue
                        const period = cadencePeriod(at, rules.timeZone)
                        if (
                            rules.dailyMax !== null &&
                            countFor(dayCounts, channelId, period.day) >= rules.dailyMax
                        ) {
                            free = false
                            break
                        }
                        if (
                            rules.weeklyMax !== null &&
                            countFor(weekCounts, channelId, period.week) >= rules.weeklyMax
                        ) {
                            free = false
                            break
                        }
                        if (rules.minimumIntervalMs !== null) {
                            const earliest = Math.max(
                                (lastEffectAt.get(channelId) ?? 0) + rules.minimumIntervalMs,
                                (lastSelected.get(channelId) ?? 0) + rules.minimumIntervalMs
                            )
                            if (at < earliest) {
                                free = false
                                break
                            }
                        }
                    }
                    if (!free) continue
                    accepted.push(at)
                    for (const channelId of channelIds) {
                        lastSelected.set(channelId, at)
                        const rules = rulesByChannel.get(channelId)
                        if (rules === undefined) continue
                        const period = cadencePeriod(at, rules.timeZone)
                        bump(dayCounts, channelId, period.day)
                        bump(weekCounts, channelId, period.week)
                    }
                }
                return {
                    hasSlots: true,
                    exhausted: accepted.length < input.count,
                    slots: accepted.map(at => ({ at })),
                }
            }, 'deferred')
        },
    }
}
