/**
 * Link tracking (UTM) composition, provider-neutral.
 *
 * Marketing tools are an opt-in mode per project. When the mode is on, the
 * publish dispatch rewrites the links of a post's target content so the
 * destination analytics can attribute the visit: utm_source names the
 * destination (the provider id, a slug the caller derives), utm_medium is
 * fixed, and utm_campaign carries the post's campaign name when it has one.
 *
 * The rules are deliberately conservative so tracking never surprises the
 * person who wrote the post:
 *
 * - only http and https URLs are touched; mailto, tel and relative references
 *   stay as written;
 * - a URL that already carries any utm_* parameter is left untouched, so a
 *   link a person tracked by hand is never rewritten and a retry of the same
 *   publish derives the same result;
 * - an unparseable URL is left untouched;
 * - trailing prose punctuation stays outside the URL;
 * - only string values change: media references, ids and numbers are never
 *   rewritten, and the walk is immutable (the stored content stays clean).
 */

export interface UtmParams {
    /** The utm_source value, derived by the caller (the destination's provider id). */
    readonly source: string
    /** The utm_medium value; Postdot fixes it to "social". */
    readonly medium: string
    /** The utm_campaign value; absent when the post has no campaign. */
    readonly campaign?: string | null
}

const urlInTextPattern = /https?:\/\/[^\s<>"'`]+/gi
// Punctuation that prose puts right after a URL but that is not part of it.
const trailingPunctuation = /[.,;:!?)\]}]+$/

function isTrackableUrl(value: string): boolean {
    return value.startsWith('http://') || value.startsWith('https://')
}

/**
 * The tracked form of one URL, or the URL unchanged when it may not be
 * tracked. Existing utm_* parameters always win over the defaults.
 */
export function composeTrackedUrl(rawUrl: string, params: UtmParams): string {
    const trimmed = rawUrl.trim()
    if (!isTrackableUrl(trimmed)) return rawUrl
    let url: URL
    try {
        url = new URL(trimmed)
    } catch {
        return rawUrl
    }
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return rawUrl
    for (const key of url.searchParams.keys()) {
        if (key.toLowerCase().startsWith('utm_')) return rawUrl
    }
    url.searchParams.set('utm_source', params.source)
    url.searchParams.set('utm_medium', params.medium)
    const campaign = params.campaign?.trim()
    if (campaign) url.searchParams.set('utm_campaign', campaign)
    return url.toString()
}

/** Track every http(s) URL inside a prose string, keeping surrounding punctuation. */
export function trackUrlsInText(text: string, params: UtmParams): string {
    return text.replace(urlInTextPattern, match => {
        const trailing = match.match(trailingPunctuation)?.[0] ?? ''
        const url = trailing === '' ? match : match.slice(0, match.length - trailing.length)
        return composeTrackedUrl(url, params) + trailing
    })
}

function isBareUrl(value: string): boolean {
    const trimmed = value.trim()
    return isTrackableUrl(trimmed) && !/\s/.test(trimmed)
}

function trackValue(value: unknown, params: UtmParams): unknown {
    if (typeof value === 'string') {
        if (isBareUrl(value)) return composeTrackedUrl(value, params)
        return value.includes('http://') || value.includes('https://')
            ? trackUrlsInText(value, params)
            : value
    }
    if (Array.isArray(value)) {
        return value.map(item => trackValue(item, params))
    }
    if (value !== null && typeof value === 'object') {
        const record = value as Record<string, unknown>
        const tracked: Record<string, unknown> = {}
        for (const [key, item] of Object.entries(record)) {
            tracked[key] = trackValue(item, params)
        }
        return tracked
    }
    return value
}

/**
 * The tracked form of a publication's target content: every link field (a
 * bare URL string, such as a link card) and every URL inside prose text is
 * rewritten, including the continuation messages a thread carries under
 * `/thread`. The input is not mutated.
 */
export function trackTargetContent<T>(content: T, params: UtmParams): T {
    return trackValue(content, params) as T
}
