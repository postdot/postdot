import { BLUESKY_PUBLIC_API_ORIGIN } from './analytics'
import type { BlueskyFetcher } from './contract'

const DEFAULT_TIMEOUT_MS = 30_000

/** One account a composer can mention, as the typeahead endpoint returns it. */
export interface BlueskyActorSuggestion {
    readonly did: string
    /** The handle is the mention format: `@handle` reaches the account. */
    readonly handle: string
    readonly displayName: string
    readonly avatarUrl: string | null
}

export type BlueskyActorSearchResult =
    | { readonly kind: 'success'; readonly actors: readonly BlueskyActorSuggestion[] }
    | { readonly kind: 'failure'; readonly status: number | null }

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function readActor(value: unknown): BlueskyActorSuggestion | null {
    if (!isRecord(value)) return null
    const did = readString(value.did)
    const handle = readString(value.handle)
    if (did === null || handle === null) return null
    return {
        did,
        handle,
        displayName: readString(value.displayName) ?? handle,
        avatarUrl: readString(value.avatar),
    }
}

export function normalizeBlueskySearchLimit(value: number | undefined): number {
    if (value === undefined) return 8
    if (!Number.isSafeInteger(value) || value < 1) return 8
    return Math.min(value, 20)
}

/**
 * `app.bsky.actor.searchActorsTypeahead` is a public AppView endpoint, the same
 * origin the thread reader and the reply reader already use; no credential
 * travels with the request.
 */
export async function searchBlueskyActorsTypeahead(input: {
    readonly query: string
    readonly limit?: number
    readonly fetcher: BlueskyFetcher
    readonly baseUrl?: string
    readonly timeoutMs?: number
}): Promise<BlueskyActorSearchResult> {
    const query = input.query.trim()
    if (query.length === 0) return { kind: 'success', actors: [] }
    const timeoutMs = input.timeoutMs ?? DEFAULT_TIMEOUT_MS
    const url = new URL(
        '/xrpc/app.bsky.actor.searchActorsTypeahead',
        input.baseUrl ?? BLUESKY_PUBLIC_API_ORIGIN
    )
    url.searchParams.set('q', query)
    url.searchParams.set('limit', String(normalizeBlueskySearchLimit(input.limit)))
    let response: Response
    try {
        response = await input.fetcher(url, {
            method: 'GET',
            headers: { accept: 'application/json' },
            signal: AbortSignal.timeout(timeoutMs),
        })
    } catch {
        return { kind: 'failure', status: null }
    }
    if (!response.ok) return { kind: 'failure', status: response.status }
    const body: unknown = await response.json().catch(() => null)
    const actors = isRecord(body) && Array.isArray(body.actors) ? body.actors : null
    if (actors === null) return { kind: 'failure', status: response.status }
    const suggestions: BlueskyActorSuggestion[] = []
    for (const item of actors) {
        const actor = readActor(item)
        if (actor !== null) suggestions.push(actor)
    }
    return { kind: 'success', actors: suggestions }
}
