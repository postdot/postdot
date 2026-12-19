import { describe, expect, test } from 'bun:test'

import { formatReleaseDate } from './latest-release'

describe('formatReleaseDate', () => {
    test('null and unparseable dates pass through', () => {
        expect(formatReleaseDate(null, 'ar')).toBeNull()
        expect(formatReleaseDate('not a date', 'en')).toBe('not a date')
    })

    test('arabic and persian render their own digits, never Latin ones', () => {
        // Bare-tag Intl defaults differ between engines: current ICU resolves
        // `ar` to Latin digits, which is how the release pill showed
        // "18 ديسمبر 2026" next to an Arabic-Indic "+١٦". The pin keeps the
        // pill in the same digits as the rest of the localized UI.
        const ar = formatReleaseDate('2026-12-18', 'ar')
        const fa = formatReleaseDate('2026-12-18', 'fa')
        expect(ar).not.toBeNull()
        expect(fa).not.toBeNull()
        expect(/[0-9]/.test(ar!)).toBe(false)
        expect(/[0-9]/.test(fa!)).toBe(false)
        expect(/[٠-٩]/.test(ar!)).toBe(true)
        expect(/[۰-۹]/.test(fa!)).toBe(true)
    })

    test('latin-digit locales keep Latin digits', () => {
        expect(formatReleaseDate('2026-12-18', 'en')).toContain('2026')
        expect(/[0-9]/.test(formatReleaseDate('2026-12-18', 'ur')!)).toBe(true)
        expect(/[0-9]/.test(formatReleaseDate('2026-12-18', 'fr')!)).toBe(true)
    })
})
