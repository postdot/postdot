import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { weeklyDigestTexts, type WeeklyDigestPlural } from './digest'

/**
 * The digest is read next to Studio, sometimes minutes apart: a member sees "À confirmer" in the
 * queue and the same post counted in the digest mail. So the two catalogs must use one set of
 * words. Studio owns the vocabulary (#501); this test fails the moment a digest locale drifts from
 * it, which is how the Arabic "Planned" was caught reading as "for documentation".
 */

const messagesDirectory = join(import.meta.dir, '../../../../../web/messages')
const locales = Object.keys(weeklyDigestTexts) as (keyof typeof weeklyDigestTexts)[]

const order = ['zero', 'one', 'two', 'few', 'many', 'other'] as const

/** inlang writes `{c}`, `{cA}` and `{cE}` for the same count; the digest writes `{count}`. */
function flatten(plural: unknown): Record<string, string> {
    const entries = Array.isArray(plural) ? plural : [plural]
    const forms: Record<string, string> = {}
    for (const entry of entries) {
        const match = (entry as { match?: Record<string, string> }).match ?? {}
        for (const [selector, template] of Object.entries(match))
            forms[selector.split('=')[1]!] = template.replace(/\{c[A-Z]?\}/gu, '{count}')
    }
    return forms
}

function ideas(forms: WeeklyDigestPlural): Record<string, string> {
    const filled: Record<string, string> = {}
    for (const category of order) {
        const template = forms[category]
        if (template !== undefined) filled[category] = template
    }
    return filled
}

function studio(locale: string): Record<string, unknown> {
    return JSON.parse(readFileSync(join(messagesDirectory, `${locale}.json`), 'utf8')) as Record<
        string,
        unknown
    >
}

describe('the digest speaks with Studio vocabulary', () => {
    test('every locale the digest writes is one Studio writes', () => {
        expect(locales).toHaveLength(21)
        for (const locale of locales) expect(() => studio(locale)).not.toThrow()
    })

    for (const locale of locales) {
        test(`counts scheduled posts the way Studio counts them (${locale})`, () => {
            const expected = flatten(studio(locale).common_scheduled_count)
            expect(ideas(weeklyDigestTexts[locale].nextScheduled)).toEqual(expected)
        })
    }

    for (const locale of locales) {
        test(`names a Planned post the way Studio names it (${locale})`, () => {
            const label = studio(locale).publication_state_planned_label as string
            /* Mid-sentence the label starts lower case: "2 à confirmer", "2 planned". */
            const inSentence = `${label[0]!.toLocaleLowerCase(locale)}${label.slice(1)}`
            const written: string = weeklyDigestTexts[locale].nextToConfirm.other
            expect(written).toBe(`{count} ${inSentence}`)
        })
    }
})
