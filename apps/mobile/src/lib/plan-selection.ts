import type { QueuePublication } from './queue'
import { studioKey, type StudioMessageKey } from './studio-messages'

export interface Shift {
    readonly amount: number
    readonly unit: 'hours' | 'days'
}

export const SHIFTS: readonly Shift[] = [
    { amount: 1, unit: 'hours' },
    { amount: 1, unit: 'days' },
    { amount: 7, unit: 'days' },
    { amount: -1, unit: 'days' },
]

export const opposite = ({ amount, unit }: Shift): Shift => ({ amount: -amount, unit })

export function shiftedTime(time: number, { amount, unit }: Shift): number {
    return time + amount * (unit === 'days' ? 24 : 1) * 3_600_000
}

/** What is chosen in the list, and what can be done with it. */
export interface PlanSelection {
    readonly postIds: readonly string[]
    /** The channels of these posts that still wait for their time. */
    readonly waiting: readonly QueuePublication[]
}

export function selectionOf(
    items: readonly QueuePublication[],
    chosen: ReadonlySet<string>
): PlanSelection {
    const ofChosen = items.filter(({ postId }) => chosen.has(postId))
    return {
        postIds: [...new Set(ofChosen.map(({ postId }) => postId))],
        waiting: ofChosen.filter(
            ({ state, scheduledAt }) =>
                (state === 'scheduled' || state === 'planned') && scheduledAt !== null
        ),
    }
}

/**
 * The times to go back to, or null when one of them is over by now: a post
 * cannot be sent back to a moment that passed.
 */
export function formerTimes(
    publications: readonly QueuePublication[],
    now: number
): Readonly<Record<string, number>> | null {
    const times = publications.flatMap(({ id, scheduledAt }) =>
        scheduledAt === null || scheduledAt <= now ? [] : [[id, scheduledAt] as const]
    )
    return times.length === publications.length ? Object.fromEntries(times) : null
}

/** What was seen before, brought up to date by what is on the screen now. */
export function choiceItems(
    before: readonly QueuePublication[],
    now: readonly QueuePublication[]
): readonly QueuePublication[] {
    if (before.length === 0) return now
    const current = new Set(now.map(({ id }) => id))
    const left = before.filter(({ id }) => !current.has(id))
    return left.length === 0 ? now : [...left, ...now]
}

export type TagUse = 'all' | 'some' | 'none'

/** Whether the chosen posts carry a tag: on every one, on some, or on none. */
export function tagUse(
    items: readonly QueuePublication[],
    postIds: readonly string[],
    tagId: string
): TagUse {
    const carrying = postIds.filter(id =>
        items.some(item => item.postId === id && item.tagIds.includes(tagId))
    ).length
    return carrying === 0 ? 'none' : carrying === postIds.length ? 'all' : 'some'
}

/** Whether the chosen posts go to a channel. A canceled one is behind them. */
export function channelUse(
    items: readonly QueuePublication[],
    postIds: readonly string[],
    channelId: string
): TagUse {
    const going = postIds.filter(id =>
        items.some(
            item => item.postId === id && item.channelId === channelId && item.state !== 'cancelled'
        )
    ).length
    return going === 0 ? 'none' : going === postIds.length ? 'all' : 'some'
}

/** What is asked of each channel; a channel that is not here stays as it is. */
export type ChannelWishes = Readonly<Record<string, 'add' | 'remove'>>

/** A tap on a channel: from some posts to all of them, to none, and back to how it was. */
export function wishAfterTap(wishes: ChannelWishes, channelId: string, use: TagUse): ChannelWishes {
    const { [channelId]: wish, ...others } = wishes
    if (wish === undefined) return { ...others, [channelId]: use === 'all' ? 'remove' : 'add' }
    return use === 'some' && wish === 'add' ? { ...others, [channelId]: 'remove' } : others
}

export function wishedUse(wish: 'add' | 'remove' | undefined, use: TagUse): TagUse {
    return wish === undefined ? use : wish === 'add' ? 'all' : 'none'
}

const refusals: Readonly<Record<string, StudioMessageKey>> = {
    published: studioKey('queue_bulk_edit_reason_published_message'),
    approval_required: studioKey('queue_bulk_edit_reason_approval_message'),
    cadence_limit: studioKey('queue_bulk_edit_reason_cadence_message'),
    not_found: studioKey('queue_bulk_edit_reason_not_found_message'),
}

export function refusalWord(code: string): StudioMessageKey {
    return refusals[code] ?? studioKey('queue_bulk_edit_reason_invalid_message')
}

/**
 * "+1 day" in the words of the language. Arabic says one and two days without
 * a number, which would hide how far the posts move: the number is then kept
 * beside the word. Null where the phone cannot name the unit: "+1" alone
 * would not say whether it is an hour or a day.
 */
export function shiftLabel({ amount, unit }: Shift, locale: string): string | null {
    const format = new Intl.NumberFormat(locale, {
        signDisplay: 'exceptZero',
        style: 'unit',
        unit: unit === 'days' ? 'day' : 'hour',
        unitDisplay: 'long',
    })
    const text = format.format(amount)
    if (!/\p{L}/u.test(text)) return null
    if (/\p{N}/u.test(text)) return text
    const number = new Intl.NumberFormat(locale, { signDisplay: 'exceptZero' }).format(amount)
    return `${number} ${text.replaceAll(/[+\-\u200e\u200f\u061c\u2212]/gu, '').trim()}`
}
