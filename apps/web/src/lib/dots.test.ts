// cspell:ignore Aujourd’hui Hier Mercredi décembre
import { describe, expect, test } from 'bun:test'

import {
    dayLabel,
    linesPerPage,
    mergeNewest,
    mergeOlder,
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
