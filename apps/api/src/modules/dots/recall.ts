import { parseAssistantLocalTime } from '@postdot/core'
import {
    foldSearchText,
    searchTextTerms,
    type DotEntryRecord,
    type DotMessageRecord,
    type DotStore,
} from '@postdot/db'

import { daysNamed, subjectTerms, type SubjectTerm } from './text'

/**
 * What the past says about a subject, found without a model: a word few messages hold counts for
 * more, a day that is named brings back what was said that day, and part of the room is kept for
 * the newest mentions so a later change is never hidden by older talk.
 */

export type Recalled =
    | { readonly type: 'entry'; readonly entry: DotEntryRecord; readonly at: number }
    | {
          readonly type: 'message'
          readonly id: number
          readonly author: 'person' | 'dot'
          readonly text: string
          readonly at: number
      }

const messagesShown = 8
const newestKept = 3
const entriesShown = 8
const excerpt = 300

function holds(words: readonly string[], { term, prefix }: SubjectTerm): boolean {
    return words.some(word => (prefix ? word.startsWith(term) : word === term))
}

/** The part of a long message around the first word that was looked for. */
function around(text: string, terms: readonly SubjectTerm[]): string {
    if (text.length <= excerpt) return text
    let start = 0
    for (const word of text.matchAll(/[\p{L}\p{N}\p{M}]+/gu))
        if (terms.some(item => holds([foldSearchText(word[0])], item))) {
            start = Math.max(0, word.index - 80)
            break
        }
    const end = start + excerpt
    return `${start > 0 ? '…' : ''}${text.slice(start, end).trim()}${end < text.length ? '…' : ''}`
}

export async function recall(
    store: DotStore,
    input: {
        readonly dotId: string
        readonly subject: string
        readonly now: number
        readonly timeZone: string
        /** Entries that are not already in view. */
        readonly entries: readonly DotEntryRecord[]
        readonly visibleFrom: number
        readonly hides: (message: DotMessageRecord) => boolean
    }
): Promise<readonly Recalled[]> {
    const { dotId, now } = input
    const terms = subjectTerms(input.subject)
    const days = daysNamed(input.subject, now).flatMap(day => {
        const from = parseAssistantLocalTime(`${day} 00:00`, input.timeZone)
        return from === null ? [] : [[from, from + 86_400_000] as const]
    })
    if (terms.length === 0 && days.length === 0) return []
    const inDays = (at: number) => days.some(([from, to]) => at >= from && at < to)

    const total = await store.countMessages(dotId)
    const scores = new Map<number, number>()
    for (const item of terms) {
        const ids = await store.messageIdsWith(dotId, item.term, item.prefix)
        // A word said everywhere finds nothing.
        const weight =
            ids.length === 0 || (total >= 12 && ids.length > total / 3)
                ? 0
                : Math.log(1 + total / ids.length)
        if (weight > 0) for (const id of ids) scores.set(id, (scores.get(id) ?? 0) + weight)
    }
    const named = new Set<number>()
    for (const [from, to] of days)
        for (const id of await store.messageIdsBetween(dotId, from, to)) named.add(id)

    const best = Math.max(0, ...scores.values())
    const candidates = [...new Set([...scores.keys(), ...named])]
        .filter(id => id < input.visibleFrom)
        .map(id => ({ id, score: (scores.get(id) ?? 0) + (named.has(id) ? best + 1 : 0) }))
        .filter(item => item.score >= best * 0.35)
    const ranked = candidates.toSorted((a, b) => b.score - a.score || b.id - a.id)
    const newest = candidates.toSorted((a, b) => b.id - a.id).slice(0, newestKept)
    const chosen = new Set(
        [...ranked.slice(0, messagesShown - newestKept), ...newest, ...ranked].map(item => item.id)
    )
    const messages: Recalled[] = []
    for (const id of chosen) {
        if (messages.length === messagesShown) break
        const message = await store.message(dotId, id)
        if (message === null || input.hides(message)) continue
        messages.push({
            type: 'message',
            id,
            author: message.author,
            text: around(message.text, terms),
            at: message.saidAt,
        })
    }

    // Closed wordings the tidying put aside add nothing to the entry that took their place.
    const searched = input.entries
        .filter(entry => entry.closedAs !== 'tidied')
        .map(entry => ({
            entry,
            words: searchTextTerms(`${entry.statement} ${entry.quote ?? ''}`),
        }))
    const rarity = terms.map(item => {
        const count = searched.filter(({ words }) => holds(words, item)).length
        return searched.length >= 12 && count > searched.length / 3
            ? 0
            : Math.log(1 + searched.length / Math.max(1, count))
    })
    const scored = searched.map(({ entry, words }) => ({
        entry,
        score: terms.reduce(
            (sum, item, index) => (holds(words, item) ? sum + rarity[index]! : sum),
            inDays(entry.since) ? 3 : 0
        ),
    }))
    const bestEntry = Math.max(0, ...scored.map(item => item.score))
    const entries = scored
        .filter(item => item.score > 0 && item.score >= bestEntry * 0.35)
        .toSorted((a, b) => b.score - a.score || b.entry.since - a.entry.since)
        .slice(0, entriesShown)
        .map(({ entry }): Recalled => ({ type: 'entry', entry, at: entry.since }))

    return [...entries, ...messages].toSorted((a, b) => b.at - a.at)
}
