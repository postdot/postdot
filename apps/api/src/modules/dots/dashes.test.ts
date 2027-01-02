// cspell:ignore Elle Ouvert Regen Utilise Warszawa bref hält j’aime kommt ligne l’annonce nicht plaît prêt puis regarde reste stolica tirets vélo więc zaczynamy écrit
import { describe, expect, test } from 'bun:test'

import { asksForDashes, streamed, usesDashes, withoutDashes } from './dashes'

describe('long dashes in what a companion writes', () => {
    test.each([
        ['Je l’ai vu — c’est la photo qui plaît.', 'Je l’ai vu, c’est la photo qui plaît.'],
        ['The photo works—not the news.', 'The photo works, not the news.'],
        ['C’est prêt — Le reste attend.', 'C’est prêt. Le reste attend.'],
        ['Your friend — Nadia — is back.', 'Your friend, Nadia, is back.'],
        [
            'Das Wetter hält — Regen kommt nicht, und das ist gut.',
            'Das Wetter hält, Regen kommt nicht, und das ist gut.',
        ],
        ['Attends, — je regarde', 'Attends, je regarde'],
        ['— un\n— deux', '- un\n- deux'],
        ['Tout est là —', 'Tout est là'],
    ])('%p reads %p', (written, read) => {
        expect(withoutDashes(written)).toBe(read)
    })

    test.each([
        'Ouvert de 10 h – 17 h, 2024–2026, 10–12 €.',
        'La ligne Paris–Lyon',
        'Lance `a — b` puis regarde https://example.test/a—b',
        'Elle a écrit « le vélo — le rouge — est à moi »',
        'She wrote “no — never”',
        'Мастерская — это место, где чинят.',
        'Warszawa — stolica Polski, więc zaczynamy.',
        '自転車——それは自由。',
    ])('%p stays as it is', text => {
        expect(withoutDashes(text)).toBe(text)
    })

    test('an answer that arrives in pieces shows what will be kept', () => {
        const answer =
            'La photo plaît — pas l’annonce. Ouvert 10 h – 17 h. Elle dit « oui — non » — et rit.'
        for (const size of [1, 2, 3, 7, 200]) {
            const next = streamed(text => withoutDashes(text))
            let shown = ''
            for (let at = 0; at < answer.length; at += size) {
                const { reset, append } = next({
                    reset: at === 0,
                    append: answer.slice(at, at + size),
                })
                shown = (reset ? '' : shown) + append
                expect(shown).not.toMatch(/plaît —/u)
            }
            expect(shown).toBe(withoutDashes(answer))
        }
    })

    test('nothing is changed for somebody who likes them', () => {
        expect(asksForDashes('Utilise des tirets longs, j’aime ça')).toBe(true)
        expect(asksForDashes('Plus bref')).toBe(false)
        expect(usesDashes('Le vélo — le rouge')).toBe(true)
        expect(usesDashes('De 10 h – 17 h')).toBe(false)
    })
})
