/**
 * The newest published release, read from the releases page when the site builds
 * (`vite.config.ts`). Components name the version through this, never by hand.
 */
export const latestRelease = JSON.parse(import.meta.env.VITE_LATEST_RELEASE ?? '{}') as {
    version: string
    released: string | null
}

/**
 * The release date as written in releases.mdx ("December 18, 2026"), formatted
 * for the reader's locale. Arabic and Persian get their own month names and
 * digits through Intl, the same way Studio formats dates.
 */
export function formatReleaseDate(released: string | null, locale: string): string | null {
    if (!released) return null
    const date = new Date(released)
    if (Number.isNaN(date.getTime())) return released
    return new Intl.DateTimeFormat(locale, {
        year: 'numeric',
        month: 'long',
        day: 'numeric',
    }).format(date)
}
