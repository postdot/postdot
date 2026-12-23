// cspell:ignore أيام آخر ديسمبر فاشل فاشلان فاشلات فاشلة فاشلتان مؤكد مؤكدان مؤكدات مجدولة مجدولتان مجدولات منشور منشورات منشوران يوم يومان يومًا
import { describe, expect, it } from 'bun:test'

import { catalogs, type MobileLocale } from './i18n'
import { agreedArabicLabel, arabicPluralCategory, pluralCategory } from './plural'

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

describe('pluralCategory', () => {
    it('agrees with the language data in every language', () => {
        const counts = [...Array.from({ length: 230 }, (_, count) => count), 1_000, 1_000_000]
        for (const locale of Object.keys(catalogs) as MobileLocale[]) {
            const rules = new Intl.PluralRules(locale)
            expect(
                counts.filter(count => pluralCategory(locale, count) !== rules.select(count)),
                locale
            ).toEqual([])
        }
    })
})
