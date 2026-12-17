import { spawnSync } from 'node:child_process'

import { describe, expect, test } from 'bun:test'

import { countCodeUnits, countGraphemes, foldText, textMeasureFor, type TextMeasure } from './index'

/** X's own weighting, reduced to the rules this module has to honour. */
function xWeight(text: string): number {
    const urls = text.match(/https?:\/\/\S+/gu) ?? []
    let weighted = 0
    for (const character of text) weighted += character.codePointAt(0)! > 0xff ? 2 : 1
    return Math.max(weighted - urls.reduce((total, url) => total + url.length - 23, 0), 0)
}

const xMeasure: TextMeasure = { count: xWeight, unit: 'weighted', limit: 280 }

const graphemeMeasure: TextMeasure = { count: countGraphemes, unit: 'graphemes', limit: 10 }

describe('grapheme and code-unit counting', () => {
    test('counts a joined emoji family as one character', () => {
        expect(countGraphemes('👨‍👩‍👧‍👦')).toBe(1)
        expect(countGraphemes('Hello 👨‍👩‍👧‍👦')).toBe(7)
        expect(countGraphemes('👍🏽')).toBe(1)
        expect(countGraphemes('🇫🇷')).toBe(1)
        expect(countCodeUnits('👨‍👩‍👧‍👦')).toBe(11)
    })

    test('counts CJK and Arabic by character, not by byte', () => {
        expect(countGraphemes('日本語')).toBe(3)
        expect(countGraphemes('한글')).toBe(2)
        expect(countGraphemes('مرحبا بالعالم')).toBe(13)
    })
})

/**
 * Hermes (React Native) has no `Intl.Segmenter`. A fresh process with the
 * constructor deleted must still import the whole core barrel the mobile
 * app loads, and the text functions must keep counting by character there:
 * the fallback splitter is what runs. This fails on the old code, which
 * built a segmenter at module scope and threw during import.
 */
describe('without Intl.Segmenter (Hermes)', () => {
    const samples: readonly string[] = [
        '👨‍👩‍👧‍👦',
        'Hello 👨‍👩‍👧‍👦',
        '👍🏽',
        '🇫🇷🇩🇪',
        'é',
        '#️⃣',
        'a\r\nb',
        '日本語',
        'مرحبا بالعالم',
        '👩‍💻a',
        '🏳️‍🌈',
        '각',
    ]

    test('imports the core barrel and counts sensibly with Segmenter deleted', () => {
        const expected = samples.map(text => countGraphemes(text))
        const indexPath = new URL('./index.ts', import.meta.url).pathname
        const program = `
            delete Intl.Segmenter
            const core = await import(${JSON.stringify(indexPath)})
            const samples = ${JSON.stringify(samples)}
            const counts = samples.map(text => core.countGraphemes(text))
            const measure = core.textMeasureFor({ maxGraphemes: 2 })
            const folded = core.foldText('👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦', measure)
            const parts = core.splitThreadText('aaaa bbbb cccc dddd eeee ffff', {
                measure: core.textMeasureFor({ maxGraphemes: 5 }),
            })
            console.log(JSON.stringify({ counts, folded: folded.shown, parts }))
        `
        const result = spawnSync(process.execPath, ['-e', program], { encoding: 'utf8' })
        expect(result.status, result.stderr).toBe(0)
        const output = JSON.parse(result.stdout.trim()) as {
            readonly counts: readonly number[]
            readonly folded: string
            readonly parts: readonly string[] | null
        }
        expect(output.counts).toEqual(expected)
        expect(output.folded).toBe('👨‍👩‍👧‍👦👨‍👩‍👧‍👦')
        expect(output.parts).not.toBeNull()
        for (const part of output.parts ?? []) expect(countGraphemes(part)).toBeLessThanOrEqual(5)
    })
})

describe('text folding', () => {
    test('shows a text that fits as it is', () => {
        expect(foldText('日本語', graphemeMeasure)).toEqual({
            shown: '日本語',
            folded: false,
            hidden: 0,
            count: 3,
            limit: 10,
            unit: 'graphemes',
        })
    })

    test('cuts on a grapheme boundary, never inside an emoji', () => {
        const measure: TextMeasure = { count: countGraphemes, unit: 'graphemes', limit: 2 }
        const folded = foldText('👨‍👩‍👧‍👦👨‍👩‍👧‍👦👨‍👩‍👧‍👦', measure)
        expect(folded.shown).toBe('👨‍👩‍👧‍👦👨‍👩‍👧‍👦')
        expect(folded.folded).toBe(true)
        expect(folded.hidden).toBe(1)
    })

    test('cuts weighted text where the weight runs out, not where characters do', () => {
        // 280 weighted characters: a CJK character weighs 2, so 140 of them fill X's post.
        const folded = foldText('日'.repeat(150), xMeasure)
        expect(countGraphemes(folded.shown)).toBe(140)
        expect(folded).toMatchObject({ folded: true, count: 300, limit: 280, unit: 'weighted' })
    })

    test('keeps a link at its platform weight instead of its length', () => {
        const url = `https://example.com/${'a'.repeat(200)}`
        // 452 raw characters, but the link counts 23: 251 prose plus 23 stays inside 280.
        expect(foldText(`${'a'.repeat(250)} ${url}`, xMeasure).folded).toBe(false)

        const folded = foldText(`${'a'.repeat(300)} ${url}`, xMeasure)
        expect(folded.folded).toBe(true)
        expect(folded.count).toBe(324)
        // The first 280 characters are exactly the weighted budget.
        expect(folded.shown).toBe('a'.repeat(280))
    })

    test('folds an Arabic text without splitting its characters', () => {
        const text = 'مرحبا '.repeat(4).trim()
        const folded = foldText(text, graphemeMeasure)
        expect(folded.shown).toBe('مرحبا مرحب')
        expect(folded.folded).toBe(true)
    })

    test('folds at the feed point when it sits before the limit', () => {
        const measure: TextMeasure = { count: countGraphemes, unit: 'graphemes', limit: 3_000 }
        const folded = foldText('a'.repeat(40), measure, 21)
        expect(folded.shown).toBe('a'.repeat(21))
        expect(folded).toMatchObject({ folded: true, count: 40, limit: 3_000 })
    })
})

describe('the measure a text field declares', () => {
    test('prefers the weighted rule when a counter is available', () => {
        expect(
            textMeasureFor({ maxLength: 1_000, maxGraphemes: 300, maxWeightedLength: 280 }, xWeight)
        ).toEqual({ count: xWeight, unit: 'weighted', limit: 280 })
    })

    test('falls back to graphemes when the weighted counter is unknown', () => {
        expect(
            textMeasureFor({ maxLength: 1_000, maxGraphemes: 300, maxWeightedLength: 280 })
        ).toEqual({ count: countGraphemes, unit: 'graphemes', limit: 300 })
    })

    test('counts a schema limit in the units the schema counts', () => {
        expect(textMeasureFor({ maxLength: 2_200 })).toEqual({
            count: countCodeUnits,
            unit: 'code_units',
            limit: 2_200,
        })
    })

    test('reports no measure for a field with no declared limit', () => {
        expect(textMeasureFor({ maxLength: null })).toBeNull()
    })
})
