/**
 * Locale list separators for short inline metadata (a provider and its
 * state, a channel and a time). `Intl.ListFormat` is deliberately not used:
 * for these two-part lines it writes a conjunction in many locales
 * ("Bluesky et Non connecté", "Bluesky وغير متصلة"), while a metadata line
 * reads as a list. The separator itself still follows the locale.
 */
export function formatList(locale: string, parts: readonly string[]): string {
    const present = parts.filter(part => part.length > 0)
    if (present.length === 0) return ''
    if (present.length === 1) return present[0]!
    const language = locale.split('-')[0] ?? ''
    const separator =
        language === 'ar' || language === 'fa' || language === 'ur'
            ? '، '
            : language === 'ja' || language === 'zh' || language === 'ko'
              ? '、'
              : ', '
    return present.join(separator)
}
