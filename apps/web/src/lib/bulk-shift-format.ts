import { createNumberFormatter } from './format'

/**
 * Signed shift text for the bulk-edit diff summary, e.g. "+1 day".
 *
 * Most locales keep the amount and sign inside the CLDR unit pattern.
 * Arabic drops both for the "one" and "two" categories (the day word
 * alone, and its dual),
 * which would hide how far posts move, so there the signed number is
 * composed with the unit word instead.
 */
export function formatSignedShift(amount: number, unit: 'hours' | 'days', locale: string): string {
    const unitFormatter = createNumberFormatter(locale, {
        signDisplay: 'exceptZero',
        style: 'unit',
        unit: unit === 'days' ? 'day' : 'hour',
        unitDisplay: 'long',
    })
    const formatted = unitFormatter.format(amount)
    if (/\p{N}/u.test(formatted)) return formatted
    const signedNumber = createNumberFormatter(locale, {
        signDisplay: 'exceptZero',
    }).format(amount)
    const unitPart = unitFormatter.formatToParts(amount).find(part => part.type === 'unit')?.value
    return unitPart === undefined ? formatted : `${signedNumber} ${unitPart}`
}
