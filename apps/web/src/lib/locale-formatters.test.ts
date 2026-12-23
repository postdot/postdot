import { describe, expect, test } from 'bun:test'

import { Glob } from 'bun'

import { formatList } from './format'

describe('locale formatters', () => {
    // The formatters in `format.ts` pin the digits of a locale. One built elsewhere shows
    // Latin digits beside Arabic ones on the same page. A fixed locale is for machine text.
    test('no page builds its own formatter for the reader’s locale', async () => {
        const root = `${import.meta.dir}/..`
        const offenders: string[] = []
        for await (const file of new Glob('**/*.{ts,tsx}').scan(root)) {
            if (/\.test\.|paraglide\/|date-fns-locale|lib\/format\.ts$/.test(file)) continue
            const source = await Bun.file(`${root}/${file}`).text()
            if (
                /new Intl\.(?:NumberFormat|DateTimeFormat)\((?!\s*'en-)|\.toLocale(?:Date|Time)?String\(/.test(
                    source
                )
            )
                offenders.push(file)
        }
        expect(offenders).toEqual([])
    })

    test('names keep their own direction inside a right-to-left list', () => {
        expect(formatList(['Field Notes', 'Harbour'], 'en')).toBe('Field Notes and Harbour')
        const arabic = formatList(['Field Notes', 'Harbour'], 'ar')
        expect(arabic).toContain('\u2068Field Notes\u2069')
        expect(arabic).toContain('\u2068Harbour\u2069')
    })
})
