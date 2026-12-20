/**
 * Link tracking (UTM) composition, provider-neutral.
 *
 * Marketing tools are an opt-in mode per project. When the mode is on, the
 * tracked form of a publication's pinned target content carries
 * utm_source (the destination's provider id, derived by the caller),
 * utm_medium (fixed to "social") and utm_campaign (the post's campaign name
 * when it has one). The effective params are frozen with the target
 * revision at review/scheduling time; dispatch recomposes the same tracked
 * form from the pinned content and the frozen params on every attempt, so
 * a campaign rename, a mode toggle or an opt-out change after approval can
 * never silently rewrite the approved payload or drift between retries.
 * The stored source and target content stay clean.
 *
 * The walker is deliberately narrow so tracking never surprises the person
 * who wrote the post. It rewrites only:
 *
 * - URLs inside the profile's prose fields (its primary-text and headline
 *   bindings, plus any other declared text field except language and tags)
 *   and inside thread continuation texts;
 * - bare reader-facing link fields (`uri`, `url`, `link`) outside the
 *   exclusions below, such as a link card's destination.
 *
 * It never touches media subtrees (asset references and alt text), quote
 * references, canonical/original-article URLs, alt-text fields, override
 * destinations under any other key, signed URLs (those carrying a
 * signature parameter), non-http(s) or unparseable values, or a URL that
 * already carries utm_* parameters. Only string values change, and the
 * walk is immutable.
 */

import type { ChannelProfileDefinition } from './channel-profile'
import { THREAD_CONTENT_PATH } from './thread'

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

/** Keys whose bare URL value is a link a reader clicks. */
const readerLinkKeys = new Set(['uri', 'url', 'link'])
/** Alt-text keys, wherever a custom profile puts them. */
const altTextKeys = new Set(['accessibilitytext', 'alttext', 'alt'])

function isTrackableUrl(value: string): boolean {
    return value.startsWith('http://') || value.startsWith('https://')
}

function isSignatureParam(key: string): boolean {
    const name = key.toLowerCase()
    return (
        name === 'sig' ||
        name === 'signature' ||
        name === 'hmac' ||
        name.startsWith('x-amz-') ||
        name.includes('signature')
    )
}

/**
 * The tracked form of one URL, or the URL unchanged when it may not be
 * tracked. Existing utm_* parameters (and signed URLs) always win over the
 * defaults.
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
        if (key.toLowerCase().startsWith('utm_') || isSignatureParam(key)) return rawUrl
    }
    url.searchParams.set('utm_source', params.source)
    url.searchParams.set('utm_medium', params.medium)
    const campaign = params.campaign?.trim()
    if (campaign) url.searchParams.set('utm_campaign', campaign)
    return url.toString()
}

/** Track every trackable URL inside a prose string, keeping surrounding punctuation. */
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

function isProseBinding(
    binding: ChannelProfileDefinition['fieldBindings'][number],
    textFieldIds: ReadonlySet<string>
): boolean {
    if (
        binding.semantic === 'ordered_media' ||
        binding.semantic === 'language' ||
        binding.semantic === 'tags'
    ) {
        return false
    }
    return (
        binding.semantic === 'primary_text' ||
        binding.semantic === 'headline' ||
        textFieldIds.has(binding.id)
    )
}

/**
 * The tracked form of a publication's target content under one frozen set
 * of tracking params. Only the profile's prose fields, thread continuation
 * texts and reader-facing bare link fields change; media, quote,
 * canonical, alt-text and signed values stay exactly as pinned. The input
 * is not mutated.
 */
export function trackTargetContent<T>(
    content: T,
    params: UtmParams,
    profile: ChannelProfileDefinition
): T {
    const textFieldIds = new Set(profile.capabilities.textFields.map(field => field.bindingId))
    const prosePaths = new Set<string>()
    const mediaPaths: string[] = []
    for (const binding of profile.fieldBindings) {
        if (binding.semantic === 'ordered_media') {
            mediaPaths.push(binding.path)
        } else if (isProseBinding(binding, textFieldIds)) {
            prosePaths.add(binding.path)
        }
    }
    const threadTextPattern = new RegExp(`^${THREAD_CONTENT_PATH.replace(/\//g, '\\/')}/\\d+/text$`)

    const inMedia = (path: string) =>
        mediaPaths.some(mediaPath => path === mediaPath || path.startsWith(`${mediaPath}/`))

    const trackValue = (value: unknown, path: string, key?: string): unknown => {
        if (inMedia(path)) return value
        if (typeof value === 'string') {
            if (prosePaths.has(path) || threadTextPattern.test(path)) {
                return trackUrlsInText(value, params)
            }
            if (
                key !== undefined &&
                readerLinkKeys.has(key.toLowerCase()) &&
                !altTextKeys.has(key.toLowerCase()) &&
                !/quote/i.test(key) &&
                isBareUrl(value)
            ) {
                return composeTrackedUrl(value, params)
            }
            return value
        }
        if (Array.isArray(value)) {
            return value.map((item, index) => trackValue(item, `${path}/${index}`))
        }
        if (value !== null && typeof value === 'object') {
            const record = value as Record<string, unknown>
            const tracked: Record<string, unknown> = {}
            for (const [childKey, item] of Object.entries(record)) {
                const childPath = `${path}/${childKey.replace(/~/g, '~0').replace(/\//g, '~1')}`
                tracked[childKey] = trackValue(item, childPath, childKey)
            }
            return tracked
        }
        return value
    }

    return trackValue(content, '') as T
}
