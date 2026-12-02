import type { RemoteRemovalOutcome } from '@postdot/core'

import { BLUESKY_DELETE_SCOPE } from './contract'

export const BLUESKY_RECONNECT_FOR_DELETE_MESSAGE =
    'This Bluesky connection does not have permission to delete posts. Reconnect the channel to grant delete permission.'

export interface BlueskyDeleteRecordInput {
    readonly repo: string
    readonly collection: string
    readonly rkey: string
}

export interface BlueskyRemovalAgent {
    readonly did?: string
    readonly com: {
        readonly atproto: {
            readonly repo: {
                deleteRecord(
                    params: BlueskyDeleteRecordInput,
                    opts?: { readonly signal?: AbortSignal }
                ): Promise<unknown>
            }
        }
    }
}

export interface ParsedBlueskyPostUri {
    readonly did: string
    readonly collection: 'app.bsky.feed.post'
    readonly rkey: string
}

/**
 * Checks whether a stored Bluesky OAuth credential has permission to delete
 * `app.bsky.feed.post` records.
 */
export function hasBlueskyDeleteScope(scopes: readonly string[]): boolean {
    for (const raw of scopes) {
        const scope = raw.trim()
        if (
            scope === BLUESKY_DELETE_SCOPE ||
            scope === 'transition:generic' ||
            scope === 'repo:app.bsky.feed.post' ||
            scope === 'repo:*'
        ) {
            return true
        }
        if (scope.startsWith('repo:app.bsky.feed.post?') || scope.startsWith('repo:*?')) {
            const query = scope.slice(scope.indexOf('?') + 1)
            const params = new URLSearchParams(query)
            if (params.getAll('action').includes('delete')) return true
        }
    }
    return false
}

export function parseBlueskyPostUri(uri: string): ParsedBlueskyPostUri | null {
    const match =
        /^at:\/\/(did:[a-z0-9]+:[a-zA-Z0-9._:%-]+)\/app\.bsky\.feed\.post\/([a-zA-Z0-9._~-]+)$/.exec(
            uri.trim()
        )
    if (!match) return null
    return {
        did: match[1]!,
        collection: 'app.bsky.feed.post',
        rkey: match[2]!,
    }
}

function errorStatus(error: unknown): number | null {
    if (error === null || typeof error !== 'object') return null
    const record = error as Record<string, unknown>
    if (typeof record.status === 'number') return record.status
    if (record.response !== null && typeof record.response === 'object') {
        const response = record.response as Record<string, unknown>
        if (typeof response.status === 'number') return response.status
    }
    return null
}

function errorCode(error: unknown): string | null {
    if (error === null || typeof error !== 'object') return null
    const record = error as Record<string, unknown>
    if (typeof record.error === 'string' && record.error.trim().length > 0) {
        return record.error.trim()
    }
    return null
}

function isTimeoutOrAbort(error: unknown, signal?: AbortSignal): boolean {
    if (signal?.aborted) return true
    if (
        error instanceof DOMException &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    ) {
        return true
    }
    if (error instanceof Error && (error.name === 'AbortError' || error.name === 'TimeoutError')) {
        return true
    }
    return false
}

/**
 * Deletes a Bluesky post via `com.atproto.repo.deleteRecord`.
 * Verifies that the record URI belongs to the connected account DID before
 * calling the PDS. Already-missing records are treated as idempotent success.
 */
export async function deleteBlueskyPost(input: {
    readonly agent: BlueskyRemovalAgent
    readonly uri: string
    readonly signal?: AbortSignal
}): Promise<RemoteRemovalOutcome> {
    const parsed = parseBlueskyPostUri(input.uri)
    if (!parsed) {
        return {
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'The Bluesky post URI is invalid',
        }
    }
    if (!input.agent.did || parsed.did !== input.agent.did) {
        return {
            type: 'permanent_failure',
            code: 'invalid_request',
            errorMessage: 'The Bluesky post does not belong to the connected account',
        }
    }
    if (input.signal?.aborted) {
        return {
            type: 'ambiguous',
            code: 'provider_timeout',
            errorMessage: 'The Bluesky deletion request timed out before completion',
        }
    }

    try {
        await input.agent.com.atproto.repo.deleteRecord(
            {
                repo: parsed.did,
                collection: parsed.collection,
                rkey: parsed.rkey,
            },
            input.signal ? { signal: input.signal } : undefined
        )
        return { type: 'removed' }
    } catch (error) {
        if (isTimeoutOrAbort(error, input.signal)) {
            return {
                type: 'ambiguous',
                code: 'provider_timeout',
                errorMessage: 'The Bluesky deletion request timed out before a response arrived',
            }
        }
        const status = errorStatus(error)
        const code = errorCode(error)
        if (status === 404 || code === 'RecordNotFound' || code === 'InvalidSwap') {
            return { type: 'removed', alreadyGone: true }
        }
        if (
            status === 403 ||
            code === 'InvalidScope' ||
            code === 'Forbidden' ||
            (code !== null && code.toLowerCase().includes('scope'))
        ) {
            return {
                type: 'permanent_failure',
                code: 'delete_permission_required',
                errorMessage: BLUESKY_RECONNECT_FOR_DELETE_MESSAGE,
            }
        }
        if (status === 401 || code === 'AuthenticationRequired' || code === 'ExpiredToken') {
            return {
                type: 'permanent_failure',
                code: 'authentication_required',
                errorMessage: 'Bluesky rejected the publisher session',
            }
        }
        if (status === 429) {
            return {
                type: 'retryable_failure',
                code: 'rate_limited',
                errorMessage: 'Bluesky rate limited the deletion request',
            }
        }
        if (status !== null && status >= 400 && status < 500) {
            return {
                type: 'permanent_failure',
                code: 'invalid_request',
                errorMessage: 'Bluesky rejected the deletion request',
            }
        }
        return {
            type: 'ambiguous',
            code: 'provider_failure',
            errorMessage: 'Bluesky did not provide a definitive deletion outcome',
        }
    }
}
