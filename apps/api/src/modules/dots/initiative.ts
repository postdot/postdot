import type { BotInitiative } from '@postdot/core/bots'
import type { DotCardRecord, DotLineRecord } from '@postdot/db'

import { asksForPost } from './claims'

/**
 * How much a bot proposes by itself (ADR-120 §4). The level changes how often it proposes, asks and
 * writes first; what it may do is decided by its permissions, and a warning is said at every level.
 */

const day = 86_400_000

/** What the model reads of it, in the instructions that never change otherwise. */
export const initiativeLines: Readonly<Record<BotInitiative, string>> = {
    little: 'They want few proposals. Do what they ask, warn them when something is false, broken or misplaced, keep what you promised, and stop there: no idea, no offer and no question at the end, unless you cannot do what they asked without the answer.',
    some: 'Beside what they ask, propose the next useful step when there is one: a single one, only if it helps them now.',
    lot: 'They like you to bring ideas. Look for occasions by yourself, in what is coming, what went well and what their sources hold, and bring one at a time, ready to use.',
}

/** Cards that may wait at once after turns the person did not start. */
export const waitingCardsMax: Readonly<Record<BotInitiative, number>> = {
    little: 1,
    some: 3,
    lot: 5,
}

const order: readonly BotInitiative[] = ['little', 'some', 'lot']
export const stepFrom = (level: BotInitiative, to: 'less' | 'more'): BotInitiative =>
    order[Math.min(order.length - 1, Math.max(0, order.indexOf(level) + (to === 'less' ? -1 : 1)))]!

/** Proposals in a row that nobody wanted before it proposes less. */
const rowOfRefusals = 3
/** A message left without a word, and a card left without an answer, for so long. */
const messageLeft = 2 * day
const cardLeft = 3 * day

/** What became of one proposal; null when nothing can be told of it yet. */
type Reception = 'wanted' | 'unwanted' | null

const causeOf = (line: DotLineRecord) =>
    line.cause === null ? null : (JSON.parse(line.cause) as { kind?: string; asked?: true })

function ofCard(card: DotCardRecord, now: number): Reception {
    switch (card.state) {
        case 'refused':
            // Said why, a refusal is about this post and not about how much it proposes.
            return card.answer === null ? 'unwanted' : 'wanted'
        case 'waiting':
            return now - card.createdAt >= cardLeft ? 'unwanted' : null
        case 'withdrawn':
            return null
        default:
            return 'wanted'
    }
}

/**
 * Whether the last things it proposed by itself were all refused without a word, or left there. A
 * post that could not leave, a reminder, what they asked for and what they said a word about are no sign.
 */
export function tiresThem(
    /** The conversation, oldest first. */
    lines: readonly DotLineRecord[],
    cards: ReadonlyMap<string, DotCardRecord>,
    now: number
): boolean {
    const proposals: { reception: Reception; hasCard: boolean; turnId: string | null }[] = []
    let asked = ''
    for (const [index, line] of lines.entries()) {
        if (line.author === 'person') {
            if (line.cardId === null) asked = line.text
            continue
        }
        // What it did has its subject there, in plain words.
        if (line.kind !== 'card' && line.kind !== 'said') continue
        const card =
            line.kind === 'card' && line.cardId !== null ? cards.get(line.cardId) : undefined
        const cause = causeOf(line)
        const byItself = cause !== null && cause.kind !== 'reminder' && cause.kind !== 'failed'
        let reception: Reception
        if (card !== undefined) {
            const isPost =
                card.tool === 'schedule_publications' || card.tool === 'submit_for_approval'
            if (!byItself && (cause !== null || !isPost || asksForPost(asked))) continue
            reception = ofCard(card, now)
        } else if (line.kind === 'said' && byItself && cause.asked !== true) {
            const next = lines.slice(index + 1).find(item => item.kind === 'said')
            reception =
                next?.author === 'person'
                    ? 'wanted'
                    : now - line.saidAt >= messageLeft
                      ? 'unwanted'
                      : null
        } else continue
        // One turn brings one proposal: what became of the card says more than the words beside it.
        const same = proposals.find(item => item.turnId !== null && item.turnId === line.turnId)
        if (same === undefined)
            proposals.push({ reception, hasCard: card !== undefined, turnId: line.turnId })
        else if (card !== undefined && !same.hasCard)
            Object.assign(same, { reception, hasCard: true })
    }
    const known = proposals.map(item => item.reception).filter(item => item !== null)
    return (
        known.length >= rowOfRefusals &&
        known.slice(-rowOfRefusals).every(item => item === 'unwanted')
    )
}

export const warningInstructions = `A companion wants to send a message to a person who asked it to propose little. It may still write first to warn them or to keep a promise. You receive JSON: message; because, what woke it; promises, what it owes them.

It leaves when the message says that something is false, broken, urgent, misplaced or would cost them something, when somebody waits for an answer only they can give, or when it keeps a promise. An idea, a suggestion, good news or a report nobody asked for does not leave.

Answer with one JSON object only: {"send":true|false,"why":"a few words"}.`
