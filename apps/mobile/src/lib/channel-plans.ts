import { civilFromTimestamp, timestampFromCivil, type CivilDateTime } from './dates'
import type { Delivery } from './delivery'

/**
 * What some channels do apart from the others: their own time, or their own way of publishing.
 * A channel that is not named follows the post.
 */
export interface ChannelPlan {
    /** Its own time. Null leaves the channel a draft while the others go out. */
    readonly civil?: CivilDateTime | null
    readonly delivery?: Delivery
}

export type ChannelPlans = Readonly<Record<string, ChannelPlan>>

/** Changes one channel's plan. A plan that says nothing is not kept. */
export function withPlan(
    plans: ChannelPlans,
    channelId: string,
    change: {
        readonly civil?: CivilDateTime | null | undefined
        readonly delivery?: Delivery | undefined
    }
): ChannelPlans {
    const { [channelId]: current, ...others } = plans
    const merged = { ...current, ...change }
    const next: ChannelPlan = {
        ...(merged.civil === undefined ? {} : { civil: merged.civil }),
        ...(merged.delivery === undefined ? {} : { delivery: merged.delivery }),
    }
    return Object.keys(next).length === 0 ? others : { ...others, [channelId]: next }
}

/** Only the plans of the channels the post goes to. */
export function plansFor(plans: ChannelPlans, channelIds: Iterable<string>): ChannelPlans {
    return Object.fromEntries(
        [...channelIds].flatMap(id => (plans[id] === undefined ? [] : [[id, plans[id]]]))
    )
}

/** When a channel goes out, on the wall clock of the project. Null stays a draft. */
export function civilOf(
    plans: ChannelPlans,
    channelId: string,
    shared: CivilDateTime
): CivilDateTime | null {
    const own = plans[channelId]?.civil
    return own === undefined ? shared : own
}

export type ChannelTimes =
    | { readonly ok: true; readonly times: ReadonlyMap<string, number | null> }
    | { readonly ok: false; readonly channelId: string; readonly reason: unknown }

/** Every channel's time, or the first one that is not a time a post can take. */
export function channelTimes(input: {
    readonly channelIds: readonly string[]
    readonly plans: ChannelPlans
    readonly shared: CivilDateTime
    readonly timeZone: string
    /** Times before this are refused; an edit may keep a time that has passed. */
    readonly after?: number
}): ChannelTimes {
    const times = new Map<string, number | null>()
    for (const channelId of input.channelIds) {
        const civil = civilOf(input.plans, channelId, input.shared)
        const at = civil === null ? null : timestampFromCivil(civil, input.timeZone)
        if (at !== null && typeof at !== 'number') return { ok: false, channelId, reason: at }
        if (at !== null && input.after !== undefined && at <= input.after)
            return { ok: false, channelId, reason: 'past' }
        times.set(channelId, at)
    }
    return { ok: true, times }
}

/** The plans an existing post opens on: channels whose time is not the one shown for the post. */
export function plansFromPublications(
    publications: readonly { readonly channelId: string; readonly scheduledAt: number | null }[],
    sharedAt: number | null,
    timeZone: string
): ChannelPlans {
    if (sharedAt === null) return {}
    return Object.fromEntries(
        publications.flatMap(({ channelId, scheduledAt }) =>
            sameMinute(scheduledAt, sharedAt)
                ? []
                : [
                      [
                          channelId,
                          {
                              civil:
                                  scheduledAt === null
                                      ? null
                                      : civilFromTimestamp(scheduledAt, timeZone),
                          },
                      ],
                  ]
        )
    )
}

/** Times are chosen to the minute: the seconds a server holds are not a change. */
export function sameMinute(a: number | null, b: number | null): boolean {
    if (a === null || b === null) return a === b
    return Math.floor(a / 60_000) === Math.floor(b / 60_000)
}

/** The first departure, and how many other times follow it. */
export function planSummary(
    times: ReadonlyMap<string, number | null>
): { readonly first: number; readonly others: number } | null {
    const distinct = [...new Set([...times.values()].filter(at => at !== null))].sort(
        (a, b) => a - b
    )
    const first = distinct[0]
    return first === undefined ? null : { first, others: distinct.length - 1 }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Reads plans back from storage; what does not read as a plan is dropped. */
export function parsePlans(
    value: unknown,
    readCivil: (value: unknown) => CivilDateTime | null
): ChannelPlans {
    if (!isRecord(value)) return {}
    return Object.entries(value).reduce<ChannelPlans>((plans, [channelId, plan]) => {
        if (!isRecord(plan)) return plans
        const civil = plan.civil === null ? null : (readCivil(plan.civil) ?? undefined)
        const delivery =
            plan.delivery === 'manual' || plan.delivery === 'automatic' ? plan.delivery : undefined
        return withPlan(plans, channelId, { civil, delivery })
    }, {})
}
