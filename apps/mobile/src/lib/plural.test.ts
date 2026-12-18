// cspell:ignore أيام آخر ديسمبر فاشل فاشلان فاشلات فاشلة فاشلتان مؤكد مؤكدان مؤكدات مجدولة مجدولتان مجدولات منشور منشورات منشوران يوم يومان يومًا
import { describe, expect, it } from 'bun:test'

import { agreedArabicLabel, arabicPluralCategory } from './plural'

describe('arabicPluralCategory', () => {
    it('classifies the CLDR categories at their boundaries', () => {
        expect(arabicPluralCategory(0)).toBe('zero')
        expect(arabicPluralCategory(1)).toBe('one')
        expect(arabicPluralCategory(2)).toBe('two')
        expect(arabicPluralCategory(3)).toBe('few')
        expect(arabicPluralCategory(10)).toBe('few')
        expect(arabicPluralCategory(11)).toBe('many')
        expect(arabicPluralCategory(99)).toBe('many')
        expect(arabicPluralCategory(100)).toBe('other')
        expect(arabicPluralCategory(102)).toBe('other')
        expect(arabicPluralCategory(103)).toBe('few')
        expect(arabicPluralCategory(111)).toBe('many')
        expect(arabicPluralCategory(1000)).toBe('other')
    })

    it('picks the agreeing scheduled form Studio #514 declares', () => {
        const forms = {
            zero: 'مجدولة',
            one: 'مجدولة',
            two: 'مجدولتان',
            few: 'مجدولات',
            many: 'مجدولة',
            other: 'مجدولة',
        } as const
        expect(agreedArabicLabel(20, forms)).toBe('مجدولة')
        expect(agreedArabicLabel(2, forms)).toBe('مجدولتان')
        expect(agreedArabicLabel(5, forms)).toBe('مجدولات')
        expect(agreedArabicLabel(100, forms)).toBe('مجدولة')
    })
})
