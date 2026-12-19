/**
 * The newest published release, read from the releases page when the site builds
 * (`vite.config.ts`). Components name the version through this, never by hand.
 */
export const latestRelease = JSON.parse(import.meta.env.VITE_LATEST_RELEASE ?? '{}') as {
    version: string
    released: string | null
}

/**
 * The one numbering system a locale uses for dates on this site, the same pin
 * Studio makes (apps/web/src/lib/format.ts): Arabic in Arabic-Indic digits,
 * Persian in extended Arabic-Indic, Urdu and every other locale in Latin
 * digits. Bare-tag Intl defaults differ between engines (current ICU resolves
 * `ar` to Latin digits), which is how the release pill showed
 * "18 ديسمبر 2026" next to an Arabic-Indic "+１６".
 */
const pinnedNumberingSystems: Record<string, string> = {
    ar: 'arab',
    fa: 'arabext',
    ur: 'latn',
}

function numberingSystemForLocale(locale: string): string {
    return pinnedNumberingSystems[locale.split('-')[0] ?? locale] ?? 'latn'
}

/**
 * The release date as written in releases.mdx ("December 18, 2026"), formatted
 * for the reader's locale. Arabic and Persian get their own month names,
 * calendar and digits through Intl, the same way Studio formats dates.
 */
export function formatReleaseDate(released: string | null, locale: string): string | null {
    if (!released) return null
    const date = new Date(released)
    if (Number.isNaN(date.getTime())) return released
    return new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
        numberingSystem: numberingSystemForLocale(locale),
    }).format(date)
}
