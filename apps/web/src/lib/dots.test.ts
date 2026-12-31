// cspell:ignore Aujourd’hui Hier Mercredi décembre
import { describe, expect, test } from 'bun:test'

import {
    dayLabel,
    linesPerPage,
    mergeAround,
    mergeNewer,
    mergeNewest,
    mergeOlder,
    trimConversation,
    wentSilent,
    type DotCard,
    type DotLine,
} from './dots'

const lines = (from: number, to: number): DotLine[] =>
    Array.from({ length: to - from + 1 }, (_, index) => ({
        id: from + index,
        kind: 'said',
        author: 'dot',
        text: `Line ${from + index}`,
        cause: null,
        projectId: null,
        cardId: null,
        saidAt: 0,
    }))
const ids = ({ lines: all }: { readonly lines: readonly DotLine[] }) => all.map(({ id }) => id)
const card = (state: DotCard['state']) => ({ id: 'c', state }) as DotCard

describe('a conversation read a page at a time', () => {
    test('what arrives joins the past that was read, and an answered card changes', () => {
        const first = mergeNewest(undefined, { lines: lines(41, 80), cards: [card('waiting')] })
        expect(first.complete).toBe(false)
        const whole = mergeOlder(first, { lines: lines(5, 40).slice(0, linesPerPage), cards: [] })
        expect(whole.complete).toBe(true)
        const later = mergeNewest(whole, { lines: lines(43, 82), cards: [card('done')] })
        expect(ids(later)).toEqual(ids({ lines: lines(5, 82) }))
        expect(later.complete).toBe(true)
        expect(later.cards.get('c')?.state).toBe('done')
    })

    test('a line erased elsewhere goes, and an older page never brings an old card back', () => {
        const known = mergeNewest(undefined, { lines: lines(1, 50).slice(-40), cards: [] })
        const without = lines(10, 50).filter(({ id }) => id !== 30)
        expect(ids(mergeNewest(known, { lines: without, cards: [] }))).not.toContain(30)
        const answered = { ...known, cards: new Map([['c', card('refused')]]) }
        const older = mergeOlder(answered, { lines: lines(1, 10), cards: [card('waiting')] })
        expect(older.cards.get('c')?.state).toBe('refused')
    })

    test('after a long absence nothing is missing in the middle', () => {
        const known = { lines: lines(1, 20), cards: new Map(), complete: true }
        const back = mergeNewest(known, { lines: lines(100, 139), cards: [] })
        expect(ids(back)).toEqual(ids({ lines: lines(100, 139) }))
        expect(back.complete).toBe(false)
    })

    test('a page read where a line stands is kept while the newest arrives, and joins as the way back reaches it', () => {
        const jumped = mergeAround({ lines: lines(61, 100), cards: [] })
        expect(jumped.hasNewer).toBe(true)
        const older = mergeOlder(jumped, { lines: lines(21, 60), cards: [] })
        expect(ids(older)).toEqual(ids({ lines: lines(21, 100) }))
        expect(older.hasNewer).toBe(true)
        // The newest page is far ahead: the page being read stays.
        const far = mergeNewest(older, { lines: lines(122, 161), cards: [] })
        expect(ids(far)).toEqual(ids({ lines: lines(21, 100) }))
        expect(far.hasNewer).toBe(true)
        // One page towards the newest at a time, until the end is here.
        const nearer = mergeNewer(far, { lines: lines(101, 141), cards: [] })
        expect(ids(nearer)).toEqual(ids({ lines: lines(21, 141) }))
        expect(nearer.hasNewer).toBe(true)
        const end = mergeNewer(nearer, { lines: lines(142, 161), cards: [] })
        expect(ids(end)).toEqual(ids({ lines: lines(21, 161) }))
        expect(end.hasNewer).toBe(false)
        // A newest page that reaches the page being read joins it instead of replacing it.
        const reached = mergeNewest(jumped, { lines: lines(95, 134), cards: [] })
        expect(ids(reached)).toEqual(ids({ lines: lines(61, 134) }))
        expect(reached.hasNewer).toBe(false)
    })

    test('letting go of the far end keeps the end being read, and asks for the other again', () => {
        const known = {
            lines: lines(1, 100),
            cards: new Map([['c', card('done')]]),
            complete: true,
        }
        const withCard = {
            ...known,
            lines: lines(1, 100).map(line => (line.id === 100 ? { ...line, cardId: 'c' } : line)),
        }
        const keptOldest = trimConversation(withCard, 10, 'oldest')
        expect(ids(keptOldest)).toEqual(ids({ lines: lines(1, 10) }))
        expect(keptOldest.hasNewer).toBe(true)
        expect(keptOldest.complete).toBe(true)
        expect(keptOldest.cards.has('c')).toBe(false)
        const keptNewest = trimConversation(withCard, 10, 'newest')
        expect(ids(keptNewest)).toEqual(ids({ lines: lines(91, 100) }))
        expect(keptNewest.complete).toBe(false)
        expect(keptNewest.hasNewer).toBe(false)
        expect(keptNewest.cards.has('c')).toBe(true)
        expect(trimConversation(known, 400, 'oldest')).toBe(known)
    })
})

test('days are said as people say them', () => {
    const now = new Date(2026, 11, 30, 15).getTime()
    const day = 86_400_000
    expect(dayLabel(now, 'fr', now)).toBe('Aujourd’hui')
    expect(dayLabel(now - day, 'fr', now)).toBe('Hier')
    expect(dayLabel(now - 21 * day, 'fr', now)).toBe('Mercredi 9 décembre')
    expect(dayLabel(now - 365 * day, 'fr', now)).toBe('Mardi 30 décembre 2025')
})

test('a message went without a word when nothing answers it, not when a later one is answered', () => {
    const line = (author: DotLine['author'], over: Partial<DotLine> = {}): DotLine => ({
        ...lines(1, 1)[0]!,
        author,
        ...over,
    })
    const later = line('dot', { cause: { kind: 'wake', what: '' } })
    expect(wentSilent([line('person')], 0)).toBe(true)
    expect(wentSilent([line('person'), later], 0)).toBe(true)
    expect(wentSilent([line('person'), line('person'), line('dot')], 0)).toBe(false)
    expect(wentSilent([line('person'), line('postdot', { kind: 'notice' })], 0)).toBe(false)
    expect(wentSilent([line('dot')], 0)).toBe(false)
})
