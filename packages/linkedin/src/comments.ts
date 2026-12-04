import type { ExternalEffectOutcome } from '@postdot/core'

import {
    LINKEDIN_API_BASE_URL,
    LINKEDIN_DEFAULT_API_VERSION,
    LINKEDIN_RESTLI_PROTOCOL_VERSION,
} from './contract'

export const isLinkedInPostUrn = (id: string) => /^urn:li:(share|ugcPost):\d+$/.test(id)
export const isLinkedInCommentUrn = (id: string) =>
    /^urn:li:comment:\(urn:li:(activity|share|ugcPost):\d+,\d+\)$/.test(id)
export const linkedInCommentTextLimit = 1250
export const linkedInCommentTextValid = (text: string) =>
    Boolean(text.trim()) && text.length <= linkedInCommentTextLimit

export function linkedInRestHeaders(token: string) {
    return {
        authorization: `Bearer ${token}`,
        'linkedin-version': LINKEDIN_DEFAULT_API_VERSION,
        'x-restli-protocol-version': LINKEDIN_RESTLI_PROTOCOL_VERSION,
    }
}

/** Rest.li 2.0 path keys escape every reserved character, parentheses of comment URNs included. */
export function encodeLinkedInUrn(urn: string) {
    return encodeURIComponent(urn).replace(
        /[!'()*]/g,
        character => `%${character.charCodeAt(0).toString(16).toUpperCase()}`
    )
}

function commentsUrl(parent: string) {
    return `${LINKEDIN_API_BASE_URL}/rest/socialActions/${encodeLinkedInUrn(parent)}/comments`
}

export type LinkedInRestFetcher = (
    input: string | URL | Request,
    init?: RequestInit
) => Promise<Response>

export interface LinkedInComment {
    commentUrn?: string
    id?: string
    object?: string
    actor?: string
    message?: { text?: string }
    created?: { time?: number }
    commentsSummary?: { totalFirstLevelComments?: number; aggregatedTotalComments?: number }
}

export function linkedInCommentUrn(comment: LinkedInComment) {
    if (typeof comment.commentUrn === 'string' && isLinkedInCommentUrn(comment.commentUrn))
        return comment.commentUrn
    const candidate = `urn:li:comment:(${comment.object},${comment.id})`
    return isLinkedInCommentUrn(candidate) ? candidate : null
}

export async function readLinkedInComments(parent: string, token: string, signal: AbortSignal) {
    const response = await fetch(`${commentsUrl(parent)}?count=100`, {
        headers: linkedInRestHeaders(token),
        redirect: 'error',
        signal,
    })
    if (!response.ok) return { status: response.status } as const
    const body = (await response.json()) as {
        elements?: LinkedInComment[]
        paging?: { total?: number; links?: { rel?: string }[] }
    }
    return Array.isArray(body.elements)
        ? ({
              elements: body.elements,
              truncated:
                  (body.paging?.total ?? 0) > body.elements.length ||
                  body.paging?.links?.some(link => link.rel === 'next') === true,
          } as const)
        : ({ status: 502 } as const)
}

export async function sendLinkedInReply(
    input: {
        actor: string
        root: string
        parent: string
        text: string
        token: string
        signal: AbortSignal
    },
    fetcher: LinkedInRestFetcher = fetch
): Promise<ExternalEffectOutcome> {
    try {
        const response = await fetcher(commentsUrl(input.parent), {
            method: 'POST',
            headers: { ...linkedInRestHeaders(input.token), 'content-type': 'application/json' },
            body: JSON.stringify({
                actor: input.actor,
                object: input.root,
                parentComment: input.parent,
                message: { text: input.text },
            }),
            signal: AbortSignal.any([input.signal, AbortSignal.timeout(10_000)]),
            redirect: 'error',
        })
        if (response.status === 429)
            return {
                type: 'retryable_failure',
                effectOccurred: false,
                errorMessage: 'LinkedIn is limiting comment requests',
            }
        if ([400, 401, 403, 404, 422].includes(response.status))
            return {
                type: 'permanent_failure',
                effectOccurred: false,
                errorMessage:
                    'LinkedIn refused the reply. Check the original comment and channel permissions.',
            }
        if (response.ok) {
            const body = (await response.json().catch(() => null)) as LinkedInComment | null
            const receipt = response.headers.get('x-restli-id')
            const externalId =
                (body && linkedInCommentUrn(body)) ??
                (receipt && isLinkedInCommentUrn(receipt) ? receipt : null)
            if (externalId) return { type: 'published', externalId }
        }
        return { type: 'ambiguous', errorMessage: 'LinkedIn did not confirm the reply' }
    } catch {
        return { type: 'ambiguous', errorMessage: 'LinkedIn did not confirm the reply' }
    }
}
