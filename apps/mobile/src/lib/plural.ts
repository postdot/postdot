import type { MobileLocale } from './i18n'

/**
 * Arabic cardinal plural categories (CLDR), computed arithmetically so the
 * rule is identical on Hermes and is unit testable without Intl data:
 * zero (0), one (1), two (2), few (remainder 3-10), many (remainder 11-99),
 * other (100, 101, ...). Studio declares the same categories in its
 * incoming [#514](https://github.com/postdot/postdot/pull/514) messages.
 */
export type ArabicPluralCategory = 'zero' | 'one' | 'two' | 'few' | 'many' | 'other'

export function arabicPluralCategory(count: number): ArabicPluralCategory {
    if (!Number.isSafeInteger(count) || count < 0) return 'other'
    if (count === 0) return 'zero'
    if (count === 1) return 'one'
    if (count === 2) return 'two'
    const mod100 = count % 100
    if (mod100 >= 3 && mod100 <= 10) return 'few'
    if (mod100 >= 11 && mod100 <= 99) return 'many'
    return 'other'
}

/** The agreeing form for a count, with every CLDR category declared. */
export function agreedArabicLabel(
    count: number,
    forms: Readonly<Record<ArabicPluralCategory, string>>
): string {
    return forms[arabicPluralCategory(count)]
}

/**
 * The CLDR cardinal category of a whole number in each language of the app.
 * Hermes has no `Intl.PluralRules`: asking for it closes the app.
 */
export function pluralCategory(
    locale: MobileLocale,
    count: number
): 'zero' | 'one' | 'two' | 'few' | 'many' | 'other' {
    const ten = count % 10
    const hundred = count % 100
    const few = ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14)
    const millions = count !== 0 && count % 1_000_000 === 0
    switch (locale) {
        case 'ar':
            return arabicPluralCategory(count)
        case 'en':
        case 'de':
        case 'nl':
        case 'tr':
        case 'ur':
            return count === 1 ? 'one' : 'other'
        case 'es':
        case 'it':
        case 'pt-pt':
            return count === 1 ? 'one' : millions ? 'many' : 'other'
        case 'fr':
        case 'pt':
            return count === 0 || count === 1 ? 'one' : millions ? 'many' : 'other'
        case 'hi':
        case 'fa':
        case 'vi':
            return count === 0 || count === 1 ? 'one' : 'other'
        case 'pl':
            return count === 1 ? 'one' : few ? 'few' : 'many'
        case 'ru':
            return ten === 1 && hundred !== 11 ? 'one' : few ? 'few' : 'many'
        case 'id':
        case 'ja':
        case 'ko':
        case 'th':
        case 'zh':
            return 'other'
    }
}
