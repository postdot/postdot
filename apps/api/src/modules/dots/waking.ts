import { formatAssistantLocalTime, parseAssistantLocalTime } from '@postdot/core'
import type {
    DotLifeStore,
    DotRhythm,
    DotWakeupRecord,
    DotWatchKind,
    DotWatchRecord,
} from '@postdot/db'

import { nextAutomationRunAt } from '../assistant/automation-schedule'
import { AssistantToolError } from '../assistant/tool-support'
import { shortEntryId } from './context'
import { plain, shorten } from './text'

/** What wakes a dot: moments it chose and things it watches. It sets them itself, within limits. */

export const wakeupsMax = 10
export const watchesMax = 15
const day = 86_400_000
const soonest = 5 * 60_000
const everyDay = [0, 1, 2, 3, 4, 5, 6]

export const weekdays = [
    'sunday',
    'monday',
    'tuesday',
    'wednesday',
    'thursday',
    'friday',
    'saturday',
] as const
export const watchKinds: readonly DotWatchKind[] = [
    'comment',
    'published',
    'failed',
    'results',
    'article',
]

/**
 * What it watches from the start (ADR-118 §3). What it takes care of keeps some of these, and never
 * adds one.
 */
export const bornWatching = ['comment', 'failed', 'article'] as const

export const concernInstructions = `A companion takes care of one part of the communication of a person. You receive JSON: takes_care_of, in the words of the person. It may be told when:
- comment: somebody writes a public comment under a post
- failed: a planned post could not go out
- article: a site the project follows has a new article

Which of these does this part need? Leave out the others: they are not its business. Answer with one JSON object only: {"watch":["comment"]}. An empty list is right when none of them is.`

/** The kinds an answer names; all of them when nothing can be read in it. */
export function readConcerns(answer: string): readonly (typeof bornWatching)[number][] {
    try {
        const { watch } = JSON.parse(/\{[\s\S]*\}/.exec(answer)?.[0] ?? '') as { watch?: unknown }
        if (Array.isArray(watch)) return bornWatching.filter(kind => watch.includes(kind))
    } catch {
        // It keeps its eyes open rather than closed.
    }
    return bornWatching
}

const twoDigits = (value: number) => String(value).padStart(2, '0')
export const clock = (minute: number) =>
    `${twoDigits(Math.floor(minute / 60))}:${twoDigits(minute % 60)}`

export function readClock(text: string): number | null {
    const match = /^([01]?\d|2[0-3])[:h]([0-5]\d)$/.exec(text.trim())
    return match === null ? null : Number(match[1]) * 60 + Number(match[2])
}

/** The next time a daily or weekly wake-up comes, after a moment. */
export function nextTime(
    wakeup: Pick<DotWakeupRecord, 'rhythm' | 'minute' | 'weekday'>,
    after: number,
    timeZone: string
): number {
    return nextAutomationRunAt(
        {
            daysOfWeek: wakeup.rhythm === 'weekly' ? [wakeup.weekday!] : everyDay,
            hour: Math.floor(wakeup.minute / 60),
            minute: wakeup.minute % 60,
            timeZone,
        },
        after
    )
}

export interface WakeupInput {
    readonly rhythm: DotRhythm
    /** `YYYY-MM-DD HH:MM` for once, `HH:MM` for the others. */
    readonly at: string
    readonly weekday?: string | undefined
    readonly why: string
}

function reason(why: string): string {
    const text = shorten(plain(why), 200)
    if (text === '') throw new AssistantToolError('Say why in one sentence.')
    return text
}

/** Reads what the dot or the person asks for, or says what to change. */
export function readWakeup(
    input: WakeupInput,
    now: number,
    timeZone: string
): Pick<DotWakeupRecord, 'rhythm' | 'minute' | 'weekday' | 'why' | 'nextAt'> {
    const why = reason(input.why)
    if (input.rhythm === 'once') {
        const nextAt = parseAssistantLocalTime(input.at, timeZone)
        const minute = readClock(input.at.trim().slice(-5))
        if (nextAt === null || minute === null)
            throw new AssistantToolError(
                `For once, write at as YYYY-MM-DD HH:MM. It is now ${formatAssistantLocalTime(now, timeZone)}.`
            )
        if (nextAt < now + soonest)
            throw new AssistantToolError(
                `This is too soon: a wake-up is at least 5 minutes away. It is now ${formatAssistantLocalTime(now, timeZone)}.`
            )
        if (nextAt > now + 366 * day) throw new AssistantToolError('Choose a moment within a year.')
        return { rhythm: 'once', minute, weekday: null, why, nextAt }
    }
    const minute = readClock(input.at.trim().slice(-5))
    if (minute === null) throw new AssistantToolError('Write at as HH:MM.')
    const weekday =
        input.rhythm === 'weekly'
            ? weekdays.findIndex(name => name === input.weekday?.trim().toLowerCase())
            : null
    if (weekday === -1) throw new AssistantToolError('For weekly, give a weekday, such as sunday.')
    const wakeup = { rhythm: input.rhythm, minute, weekday, why }
    return { ...wakeup, nextAt: nextTime(wakeup, now, timeZone) }
}

export async function saveWakeup(
    store: DotLifeStore,
    dotId: string,
    input: WakeupInput & { readonly id?: string | undefined },
    options: { readonly now: number; readonly timeZone: string; readonly createId: () => string }
): Promise<DotWakeupRecord> {
    const existing = await store.wakeups(dotId)
    const changed =
        input.id === undefined
            ? undefined
            : existing.find(item => item.id === input.id || shortEntryId(item.id) === input.id)
    if (input.id !== undefined && changed === undefined)
        throw new AssistantToolError(`No wake-up ${input.id}. Leave id out to add one.`)
    if (changed === undefined && existing.length >= wakeupsMax)
        throw new AssistantToolError(
            `You already have ${wakeupsMax} wake-ups, the most a dot may have. Change one, or stop one that no longer serves.`
        )
    const wakeup = {
        ...readWakeup(input, options.now, options.timeZone),
        id: changed?.id ?? options.createId(),
        createdAt: changed?.createdAt ?? options.now,
    }
    await store.saveWakeup(dotId, wakeup)
    return wakeup
}

export interface WatchInput {
    readonly kind: DotWatchKind
    readonly projectId: string | null
    readonly feedId?: string | null
    readonly afterHours?: number | null
    readonly why: string
}

export async function addWatch(
    store: DotLifeStore,
    dotId: string,
    input: WatchInput,
    options: { readonly now: number; readonly createId: () => string }
): Promise<DotWatchRecord> {
    const existing = await store.watches(dotId)
    const afterHours = input.kind === 'results' ? Math.round(input.afterHours ?? 72) : null
    if (afterHours !== null && !(afterHours >= 1 && afterHours <= 24 * 60))
        throw new AssistantToolError('Look at results between 1 hour and 60 days after a post.')
    const feedId = input.kind === 'article' ? (input.feedId ?? null) : null
    if (
        existing.some(
            item =>
                item.kind === input.kind &&
                (item.projectId === null || item.projectId === input.projectId) &&
                (item.feedId === null || item.feedId === feedId) &&
                item.afterHours === afterHours
        )
    )
        throw new AssistantToolError('You already watch this.')
    if (existing.length >= watchesMax)
        throw new AssistantToolError(
            `You already watch ${watchesMax} things, the most a dot may. Stop one that no longer serves.`
        )
    const watch: DotWatchRecord = {
        id: options.createId(),
        kind: input.kind,
        projectId: input.projectId,
        feedId,
        afterHours,
        why: reason(input.why),
        seenFrom: options.now,
        createdAt: options.now,
    }
    await store.addWatch(dotId, watch)
    return watch
}

const watched: Readonly<Record<DotWatchKind, string>> = {
    comment: 'a new comment under a post',
    published: 'a post that went out',
    failed: 'a post that could not go out',
    results: 'the results of a post',
    article: 'a new article in a followed site',
}

/** What wakes it, as it reads it. The same words until something changes. */
export function wakingLines(
    wakeups: readonly DotWakeupRecord[],
    watches: readonly DotWatchRecord[],
    projects: ReadonlyMap<string, string>,
    timeZone: string
): string {
    const lines = [
        ...wakeups
            .toSorted((a, b) => a.createdAt - b.createdAt || (a.id < b.id ? -1 : 1))
            .map(item => {
                const when =
                    item.rhythm === 'once'
                        ? formatAssistantLocalTime(item.nextAt, timeZone)
                        : item.rhythm === 'daily'
                          ? `every day at ${clock(item.minute)}`
                          : `every ${weekdays[item.weekday!]} at ${clock(item.minute)}`
                return `- [${shortEntryId(item.id)}] ${when}: ${item.why}`
            }),
        ...watches
            .filter(item => item.projectId === null || projects.has(item.projectId))
            .map(item => {
                const where =
                    item.projectId === null ? '' : ` in ${plain(projects.get(item.projectId)!)}`
                const when = item.afterHours === null ? '' : `, ${item.afterHours} hours later`
                return `- [${shortEntryId(item.id)}] ${watched[item.kind]}${where}${when}${item.why === '' ? '' : `: ${item.why}`}`
            }),
    ]
    return `What wakes you\n${lines.length === 0 ? '- Nothing yet.' : lines.join('\n')}`
}
