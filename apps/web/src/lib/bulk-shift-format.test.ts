import { describe, expect, test } from 'bun:test'

import { formatSignedShift } from './bulk-shift-format'

describe('formatSignedShift', () => {
    test('keeps the CLDR unit pattern where it carries the amount', () => {
        expect(formatSignedShift(1, 'days', 'en')).toBe('+1 day')
        expect(formatSignedShift(-2, 'days', 'fr')).toContain('2')
        expect(formatSignedShift(1, 'days', 'ja')).toBe('+1 日')
        expect(formatSignedShift(5, 'days', 'ar-EG')).toContain('٥')
    })

    test('composes amount and sign where Arabic CLDR drops them', () => {
        expect(formatSignedShift(1, 'days', 'ar-EG')).toContain('+١ يوم')
        expect(formatSignedShift(1, 'days', 'ar-EG')).toContain('١')
        expect(formatSignedShift(-1, 'days', 'ar-EG')).toContain('١')
        expect(formatSignedShift(-1, 'days', 'ar-EG')).not.toBe(
            formatSignedShift(1, 'days', 'ar-EG')
        )
        expect(formatSignedShift(2, 'days', 'ar-EG')).toContain('٢')
        expect(formatSignedShift(1, 'hours', 'ar-EG')).toContain('١')
        expect(formatSignedShift(1, 'hours', 'ar-EG')).not.toBe(
            formatSignedShift(1, 'days', 'ar-EG')
        )
    })
})
