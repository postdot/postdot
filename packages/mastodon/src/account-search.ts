import { MASTODON_DEFAULT_TIMEOUT_MS, type MastodonFetcher } from './contract'

/** One account a composer can mention, in the shape the search endpoint returns. */
export interface MastodonAccountSuggestion {
    readonly id: string
    /** `user` for a local account, `user@host` for a remote one: the mention format. */
    readonly acct: string
    readonly displayName: string
    readonly avatarUrl: string | null
    readonly profileUrl: string | null
}

export type MastodonAccountSearchResult =
    | { readonly kind: 'success'; readonly accounts: readonly MastodonAccountSuggestion[] }
    | { readonly kind: 'failure'; readonly status: number | null }

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value : null
}

function readAccount(value: unknown): MastodonAccountSuggestion | null {
    if (!isRecord(value)) return null
    const id = readString(value.id)
    const acct = readString(value.acct)
    if (id === null || acct === null) return null
    return {
        id,
        acct,
        displayName: readString(value.display_name) ?? acct,
        avatarUrl: readString(value.avatar),
        profileUrl: readString(value.url),
    }
}

export function normalizeMastodonSearchLimit(value: number | undefined): number {
    if (value === undefined) return 8
    if (!Number.isSafeInteger(value) || value < 1) return 8
    return Math.min(value, 20)
}

/**
 * `GET /api/v2/search?type=accounts&resolve=false` searches the accounts the
 * instance already knows without reaching out to remote servers, which keeps a
 * keystroke-triggered autocomplete cheap. It requires an access token.
 */
export async function searchMastodonAccounts(input: {
    readonly baseUrl: string
    readonly accessToken: string
    readonly query: string
    readonly limit?: number
    readonly fetcher: MastodonFetcher
    readonly timeoutMs?: number
}): Promise<MastodonAccountSearchResult> {
    const query = input.query.trim()
    if (query.length === 0) return { kind: 'success', accounts: [] }
    const timeoutMs = input.timeoutMs ?? MASTODON_DEFAULT_TIMEOUT_MS
    const url = new URL('/api/v2/search', input.baseUrl)
    url.searchParams.set('type', 'accounts')
    url.searchParams.set('resolve', 'false')
    url.searchParams.set('q', query)
    url.searchParams.set('limit', String(normalizeMastodonSearchLimit(input.limit)))
    let response: Response
    try {
        response = await input.fetcher(url, {
            method: 'GET',
            headers: {
                accept: 'application/json',
                authorization: `Bearer ${input.accessToken}`,
            },
            signal: AbortSignal.timeout(timeoutMs),
        })
    } catch {
        return { kind: 'failure', status: null }
    }
    if (!response.ok) return { kind: 'failure', status: response.status }
    const body: unknown = await response.json().catch(() => null)
    const accounts = isRecord(body) && Array.isArray(body.accounts) ? body.accounts : null
    if (accounts === null) return { kind: 'failure', status: response.status }
    const suggestions: MastodonAccountSuggestion[] = []
    for (const item of accounts) {
        const account = readAccount(item)
        if (account !== null) suggestions.push(account)
    }
    return { kind: 'success', accounts: suggestions }
}
