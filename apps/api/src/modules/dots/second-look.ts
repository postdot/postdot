import { formatAssistantLocalTime } from '@postdot/core'
import type { DotHappeningRecord, DotLineRecord } from '@postdot/db'

import { sharedParts, shorten } from './text'

/**
 * The second look at a message a dot wants to send by itself. Rules first, without a model; one
 * short question to a small effort when they leave a doubt.
 */

const hour = 3_600_000
/** How long it waits after its last message when nobody answered: one, two, three of them... */
const patience = [0, 20 * hour, 72 * hour, 7 * 24 * hour, 14 * 24 * hour]

export interface TellFacts {
    readonly text: string
    readonly now: number
    readonly timeZone: string
    /** What it said lately, newest first. */
    readonly said: readonly DotLineRecord[]
    /** What it said by itself since they last gave a sign, newest first. */
    readonly unanswered: readonly DotLineRecord[]
    /** They wrote while it was working. */
    readonly theyWrote: boolean
    /** What this turn is about, and which of it somebody dealt with meanwhile. */
    readonly about: readonly DotHappeningRecord[]
    readonly settled: ReadonlySet<string>
    /** Something newer waits about the same thing. */
    readonly newer: boolean
    /** They said they want to hear about this. */
    readonly asked: boolean
    /** What they said of an absence that is not over. */
    readonly away: string | null
}

export type TellVerdict =
    | { readonly send: true }
    | { readonly send: false; readonly why: string }
    /** The rules cannot tell. */
    | { readonly send: 'doubt'; readonly doubt: string }

/** How much of the shorter text the other one holds, from 0 to 1. */
function likeness(left: string, right: string): number {
    const shared = sharedParts(left, right)
    const least = Math.min(sharedParts(left, left), sharedParts(right, right))
    return shared < 4 || least === 0 ? 0 : shared / least
}

export function lookAgain(facts: TellFacts): TellVerdict {
    const { now, timeZone } = facts
    const day = (at: number) => formatAssistantLocalTime(at, timeZone)
    const no = (why: string) => ({ send: false, why }) as const
    if (facts.theyWrote)
        return no('They wrote to you in the meantime. You will answer them in a moment.')
    if (facts.asked) return { send: true }
    if (facts.newer)
        return no(
            'Something new happened about this in the meantime. It comes with your next turn.'
        )
    if (facts.about.length > 0 && facts.about.every(item => facts.settled.has(item.id)))
        return no('It was dealt with in the meantime.')
    const closest = facts.said
        .map(line => ({ line, like: likeness(facts.text, line.text) }))
        .sort((a, b) => b.like - a.like)[0]
    if (closest !== undefined && closest.like >= 0.7)
        return no(
            `You told them already, on ${day(closest.line.saidAt)}: “${shorten(closest.line.text, 160)}”.`
        )
    const [last] = facts.unanswered
    if (last !== undefined) {
        const count = facts.unanswered.length
        const until = last.saidAt + patience[Math.min(count, patience.length - 1)]!
        if (until > now)
            return no(
                `They have not answered your last ${count === 1 ? 'message' : `${count} messages`}. Leave them in peace until ${day(until)}, unless they asked to hear about exactly this: then pass asked with the id of what you know.`
            )
    }
    const doubts = [
        facts.away === null ? '' : `They said: “${facts.away}”.`,
        last === undefined
            ? ''
            : `They have not answered this message of ${day(last.saidAt)}: “${shorten(last.text, 300)}”.`,
        closest === undefined || closest.like < 0.4
            ? ''
            : `On ${day(closest.line.saidAt)} they were told: “${shorten(closest.line.text, 300)}”.`,
    ].filter(doubt => doubt !== '')
    return doubts.length === 0 ? { send: true } : { send: 'doubt', doubt: doubts.join('\n') }
}

export const doubtInstructions = `A companion who works for a person wants to send them a message they did not ask for. You decide whether it leaves. You receive JSON: message, and doubt, which says what makes it uncertain.

It leaves when it brings something new they can use or must decide, or when waiting would cost them something. It does not leave when it repeats what they know, reminds them of something they have not answered, or disturbs an absence for something that can wait.

Answer with one JSON object only: {"send":true|false,"why":"a few words"}.`

export const askedInstructions = `You receive JSON: message, which a companion wants to send to a person, and said, something this person said before. Does what they said ask to be told about this kind of thing? A preference about how posts are written does not.

Answer with one JSON object only: {"send":true|false,"why":"a few words"}. send is true when they asked for it.`

export const addedInstructions = `You compare posts with what a person told their writer. You receive JSON: project, its name; said, all they told; and posts. Find in each post what it states as a fact and said does not hold: a moment, a place, a gesture, a reason, a result, a number, a promise. A joke, an opinion, another wording, a sum or an invitation to come is not one.

Answer with one JSON object only: {"added":["the words of the post, copied"]}. An empty list is right when nothing was added.`

/** The words that are really in the posts among those an answer names. */
export function readAdded(answer: string, posts: readonly string[]): readonly string[] {
    try {
        const { added } = JSON.parse(/\{[\s\S]*\}/.exec(answer)?.[0] ?? '') as { added?: unknown }
        return Array.isArray(added)
            ? [...new Set(added.filter(item => typeof item === 'string'))]
                  .filter(item => item.trim() !== '' && posts.some(post => post.includes(item)))
                  .slice(0, 8)
            : []
    } catch {
        return []
    }
}

export function readVerdict(
    answer: string,
    /** The word of the question that is answered yes or no. */
    asked = 'send'
): { readonly send: boolean; readonly why: string } | null {
    const found = /\{[\s\S]*\}/.exec(answer)?.[0]
    if (found === undefined) return null
    try {
        const { [asked]: send, why } = JSON.parse(found) as Record<string, unknown>
        return typeof send === 'boolean' ? { send, why: typeof why === 'string' ? why : '' } : null
    } catch {
        return null
    }
}

/** Whether a minute of the day is inside the quiet hours, which may go over midnight. */
export const isQuiet = (minute: number, from: number | null, to: number | null) =>
    from !== null &&
    to !== null &&
    from !== to &&
    (from < to ? minute >= from && minute < to : minute >= from || minute < to)
