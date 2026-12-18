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
