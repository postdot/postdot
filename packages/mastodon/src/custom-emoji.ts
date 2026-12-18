import { MASTODON_DEFAULT_TIMEOUT_MS, type MastodonFetcher } from './contract'

/** One custom emoji the instance accepts in status text as `:shortcode:`. */
export interface MastodonCustomEmoji {
    readonly shortcode: string
    readonly imageUrl: string
    readonly staticImageUrl: string
    readonly category: string | null
    readonly visibleInPicker: boolean
}

export interface MastodonCustomEmojiRead {
    readonly kind: 'success'
    readonly emojis: readonly MastodonCustomEmoji[]
}

export type MastodonCustomEmojiResult =
    | MastodonCustomEmojiRead
    | { readonly kind: 'failure'; readonly status: number | null }

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function readEmoji(value: unknown): MastodonCustomEmoji | null {
    if (!isRecord(value)) return null
    const shortcode = readString(value.shortcode)
    const imageUrl = readString(value.url)
    if (shortcode === null || imageUrl === null) return null
    const staticImageUrl = readString(value.static_url) ?? imageUrl
    const category = readString(value.category)
    return {
        shortcode,
        imageUrl,
        staticImageUrl,
        category,
        visibleInPicker: value.visible_in_picker !== false,
    }
}

/**
 * `GET /api/v1/custom_emojis` is public on Mastodon and the compatible servers
 * (Pleroma, Akkoma, Pixelfed); the access token is sent when the caller has one
 * because some instances gate the endpoint anyway.
 */
export async function listMastodonCustomEmoji(input: {
    readonly baseUrl: string
    readonly accessToken?: string
    readonly fetcher: MastodonFetcher
    readonly timeoutMs?: number
}): Promise<MastodonCustomEmojiResult> {
    const timeoutMs = input.timeoutMs ?? MASTODON_DEFAULT_TIMEOUT_MS
    const url = new URL('/api/v1/custom_emojis', input.baseUrl)
    let response: Response
    try {
        response = await input.fetcher(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                ...(input.accessToken === undefined
                    ? {}
                    : { authorization: `Bearer ${input.accessToken}` }),
            },
            signal: AbortSignal.timeout(timeoutMs),
        })
    } catch {
        return { kind: 'failure', status: null }
    }
    if (!response.ok) return { kind: 'failure', status: response.status }
    const body: unknown = await response.json().catch(() => null)
    if (!Array.isArray(body)) return { kind: 'failure', status: response.status }
    const emojis: MastodonCustomEmoji[] = []
    for (const item of body) {
        const emoji = readEmoji(item)
        if (emoji !== null) emojis.push(emoji)
    }
    return { kind: 'success', emojis }
}
