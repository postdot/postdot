import { MISSKEY_DEFAULT_TIMEOUT_MS, type MisskeyFetcher } from './contract'

/** One custom emoji the server accepts in note text as `:name:`. */
export interface MisskeyCustomEmoji {
    readonly name: string
    readonly imageUrl: string
    readonly category: string | null
}

export type MisskeyCustomEmojiResult =
    | { readonly kind: 'success'; readonly emojis: readonly MisskeyCustomEmoji[] }
    | { readonly kind: 'failure'; readonly status: number | null }

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function readEmoji(value: unknown): MisskeyCustomEmoji | null {
    if (!isRecord(value)) return null
    const name = readString(value.name)
    const imageUrl = readString(value.url)
    if (name === null || imageUrl === null) return null
    return { name, imageUrl, category: readString(value.category) }
}

/**
 * `POST /api/emojis` lists the custom emoji of a Misskey server (and the
 * compatible Sharkey, Fedibird and Misskey forks). It is public; the request
 * body stays empty so no credential travels with it.
 */
export async function listMisskeyCustomEmoji(input: {
    readonly siteUrl: string
    readonly fetcher: MisskeyFetcher
    readonly timeoutMs?: number
}): Promise<MisskeyCustomEmojiResult> {
    const timeoutMs = input.timeoutMs ?? MISSKEY_DEFAULT_TIMEOUT_MS
    const url = new URL('/api/emojis', input.siteUrl)
    let response: Response
    try {
        response = await input.fetcher(url, {
            method: 'POST',
            headers: { accept: 'application/json', 'content-type': 'application/json' },
            body: '{}',
            signal: AbortSignal.timeout(timeoutMs),
        })
    } catch {
        return { kind: 'failure', status: null }
    }
    if (!response.ok) return { kind: 'failure', status: response.status }
    const body: unknown = await response.json().catch(() => null)
    if (!Array.isArray(body)) return { kind: 'failure', status: response.status }
    const emojis: MisskeyCustomEmoji[] = []
    for (const item of body) {
        const emoji = readEmoji(item)
        if (emoji !== null) emojis.push(emoji)
    }
    return { kind: 'success', emojis }
}
