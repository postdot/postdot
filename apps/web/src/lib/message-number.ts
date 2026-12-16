import { getLocale } from '@/paraglide/runtime.js'

import { formatNumber } from './format'

/**
 * Formats a number for interpolation into a catalog message, in the current
 * locale's pinned digits (ADR-103 §7), so a count inside a sentence reads in
 * the same numerals as every count and time outside it. The locale defaults
 * to the message's own locale; pass one only where the call site already
 * carries the locale the message is rendered in.
 *
 * Kept out of `./format` on purpose: that module is imported directly by an
 * e2e spec, where the generated paraglide runtime does not exist yet and the
 * `@` alias does not resolve.
 */
export function formatMessageNumber(
    value: number,
    locale: string = getLocale(),
    options?: Intl.NumberFormatOptions
): string {
    return formatNumber(value, locale, options)
}
