import type { PastMessage, PastPostsProblem, PastPostsUnsupported } from '@postdot/core'
import type { PublisherConnection } from '@postdot/db'

import type { PublisherRuntime } from '../modules/publishers/runtime'
import type { ProviderFetcher } from './worker-context'

/**
 * Reading what an account already published (SPEC-030), beside `comments` and `analytics`: one
 * page at a time, from the newest message to the oldest.
 */
export interface HistoryRequest {
    readonly publisher: PublisherRuntime
    readonly projectId: string
    readonly connection: PublisherConnection
    /** Under the destination policy of the installation. */
    readonly fetcher: ProviderFetcher
    readonly signal: AbortSignal
    readonly now: () => number
    /** What the page before gave back; null reads the newest page. */
    readonly cursor: string | null
    /** The most messages this page may read. Never exceeded by a network that bills them. */
    readonly limit: number
    /** Nothing older is wanted. A network that takes a date is told so. */
    readonly since: number | null
}

export type HistoryFailure =
    /** Nobody but a person can put this right. */
    | { readonly kind: 'refused'; readonly problem: PastPostsProblem }
    /** The network asked for a pause, until then when it said so. */
    | { readonly kind: 'pause'; readonly until: number | null }
    /** It may work in a moment. */
    | { readonly kind: 'again'; readonly problem: 'unavailable' | 'invalid_response' }
    /** The network does not know this cursor any more: start from the newest page. */
    | { readonly kind: 'cursor_lost' }

export type HistoryRead =
    | {
          readonly kind: 'page'
          readonly messages: readonly PastMessage[]
          /** Null when nothing older is left. */
          readonly cursor: string | null
          /** What the network returned, what is left out included. */
          readonly read: number
      }
    | HistoryFailure

export interface HistoryReader {
    readonly id: string
    readonly pageSize: number
    /** The fewest messages the network accepts to be asked for. */
    readonly smallestPage?: number
    /** Where its counts come from, as the usual collection writes it. */
    readonly provenance: string
    /** Every message read is paid for: an import then needs an explicit maximum. */
    readonly billed?: true
    /** Why this connection cannot read its own posts, or null when it can. */
    unsupported?(
        input: Pick<HistoryRequest, 'publisher' | 'projectId' | 'connection'>
    ): Promise<PastPostsUnsupported | null>
    read(input: HistoryRequest): Promise<HistoryRead>
}

/** The token of a connection whose renewal is done elsewhere, or null when it has none. */
export async function historyToken({
    connection,
    projectId,
    publisher,
}: Pick<HistoryRequest, 'publisher' | 'projectId' | 'connection'>): Promise<string | null> {
    const secrets = await publisher.credentialStore.resolvePublisherCredentialSecrets(
        projectId,
        connection.credentialId
    )
    const token = secrets?.accessToken.trim() ?? ''
    return token === '' ? null : token
}

export const historyReconnect: HistoryFailure = { kind: 'refused', problem: 'reconnect' }
export const historyInvalid: HistoryFailure = { kind: 'again', problem: 'invalid_response' }

/** When the network takes requests again, from the headers it answers with. */
export function historyPauseUntil(headers: Headers, now: number): number | null {
    for (const name of [
        'retry-after',
        'x-ratelimit-reset',
        'ratelimit-reset',
        'x-rate-limit-reset',
    ]) {
        const value = headers.get(name)?.trim()
        if (value === undefined || value === '') continue
        const number = Number(value)
        // A number is a moment in seconds, or a wait in seconds when it is small.
        const at = Number.isFinite(number)
            ? number > 1_000_000_000
                ? number * 1_000
                : now + number * 1_000
            : Date.parse(value)
        if (Number.isFinite(at)) return Math.max(at, now)
    }
    return null
}

/** Asks a network for JSON, and says what a refusal means for the import. */
export async function historyJson(
    { fetcher, now, signal }: Pick<HistoryRequest, 'fetcher' | 'now' | 'signal'>,
    url: string | URL,
    init: RequestInit = {}
): Promise<
    | { readonly kind: 'json'; readonly body: unknown; readonly headers: Headers }
    | (HistoryFailure & { readonly status?: number; readonly body?: unknown })
> {
    let response: Response
    try {
        response = await fetcher(String(url), {
            method: 'GET',
            credentials: 'omit',
            redirect: 'error',
            signal: AbortSignal.any([signal, AbortSignal.timeout(30_000)]),
            ...init,
            headers: { accept: 'application/json', 'user-agent': 'Postdot', ...init.headers },
        })
    } catch {
        return { kind: 'again', problem: 'unavailable' }
    }
    const body: unknown = await response.json().catch(() => undefined)
    if (response.ok)
        return body === undefined
            ? historyInvalid
            : { kind: 'json', body, headers: response.headers }
    const { status } = response
    const answer = { status, body }
    if (status === 401) return { ...historyReconnect, ...answer }
    if (status === 403) return { kind: 'refused', problem: 'missing_permission', ...answer }
    if (status === 429)
        return { kind: 'pause', until: historyPauseUntil(response.headers, now()), ...answer }
    return { kind: 'again', problem: 'unavailable', ...answer }
}

export function historyRecord(value: unknown): Record<string, unknown> | null {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
        ? (value as Record<string, unknown>)
        : null
}
export const historyList = (value: unknown): Record<string, unknown>[] =>
    Array.isArray(value) ? value.map(historyRecord).filter(item => item !== null) : []
export const historyText = (value: unknown): string => (typeof value === 'string' ? value : '')
/** An address a person can open, or null. */
export const historyUrl = (value: unknown): string | null =>
    typeof value === 'string' && /^https?:\/\//i.test(value) ? value : null
export function historyDate(value: unknown): number | null {
    const at =
        typeof value === 'number' ? value : typeof value === 'string' ? Date.parse(value) : NaN
    return Number.isSafeInteger(at) && at >= 0 ? at : null
}
/** Counts under the names given, without what the network did not say. */
export function historyCounts(values: Readonly<Record<string, unknown>>): Record<string, number> {
    return Object.fromEntries(
        Object.entries(values).flatMap(([name, value]) => {
            const count = typeof value === 'string' && value !== '' ? Number(value) : value
            return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0
                ? [[name, count]]
                : []
        })
    )
}

/** A message with the usual answers, so that a network only writes what it has. */
export function historyMessage(
    message: Pick<PastMessage, 'externalId' | 'externalUrl' | 'text' | 'publishedAt'> &
        Partial<PastMessage>
): PastMessage {
    return {
        title: null,
        visibility: 'public',
        repost: false,
        quote: false,
        replyTo: null,
        pictures: [],
        video: false,
        options: {},
        metrics: {},
        ...message,
    }
}
