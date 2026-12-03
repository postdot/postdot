import type { ExternalEffectOutcome } from '@postdot/core'

import { FACEBOOK_GRAPH_VERSION, isFacebookThrottleCode, type FacebookFetcher } from './publisher'

export const FACEBOOK_COMMENT_TEXT_LIMIT = 8_000
export const FACEBOOK_MAX_COMMENTS = 100

const facebookPostIdPattern = /^([1-9]\d*)_[1-9]\d*$/
const facebookObjectIdPattern = /^[1-9]\d*(?:_[1-9]\d*)?$/
const facebookPermalinkHosts = new Set(['www.facebook.com', 'facebook.com', 'm.facebook.com'])

export type FacebookCommentAvailability =
    | 'not_authorized'
    | 'not_found'
    | 'rate_limited'
    | 'temporarily_unavailable'
    | 'invalid_response'

export interface FacebookCommentItem {
    readonly id: string
    readonly parentUri: string | null
    readonly depth: number
    readonly authorId: string | null
    readonly authorName: string | null
    readonly text: string
    readonly createdAt: number | null
    readonly externalUrl: string | null
}

export type FacebookCommentThreadRead =
    | {
          readonly kind: 'available'
          readonly rootUri: string
          readonly truncated: boolean
          readonly comments: readonly FacebookCommentItem[]
      }
    | {
          readonly kind: 'unavailable'
          readonly rootUri: string
          readonly availability: FacebookCommentAvailability
      }

export interface FacebookCommentsReader {
    readPostComments(input: {
        readonly pageToken: string
        readonly postId: string
        readonly signal?: AbortSignal
    }): Promise<FacebookCommentThreadRead>
}

export interface FacebookCommentWriter {
    publishComment(input: {
        readonly pageToken: string
        readonly parentId: string
        readonly text: string
        readonly signal?: AbortSignal
    }): Promise<ExternalEffectOutcome>
}

export function facebookPostPageId(externalId: string): string | null {
    const match = facebookPostIdPattern.exec(externalId)
    return match?.[1] ?? null
}

export function isFacebookCommentId(value: string): boolean {
    return facebookObjectIdPattern.test(value)
}

export function facebookCommentTextValid(text: string): boolean {
    return text.trim().length > 0 && text.length <= FACEBOOK_COMMENT_TEXT_LIMIT
}

export function facebookPermalinkAllowed(url: string): boolean {
    try {
        const parsed = new URL(url)
        return (
            parsed.protocol === 'https:' &&
            !parsed.username &&
            !parsed.password &&
            facebookPermalinkHosts.has(parsed.hostname)
        )
    } catch {
        return false
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function nonEmptyString(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function parseTimestamp(value: unknown): number | null {
    if (typeof value !== 'string') return null
    const parsed = Date.parse(value)
    return Number.isSafeInteger(parsed) && parsed >= 0 ? parsed : null
}

function parseRetryAfterMs(response: Response): number | undefined {
    const delay = response.headers.get('retry-after')
    if (!delay || !/^\d+$/.test(delay)) return undefined
    const seconds = Number(delay)
    if (!Number.isSafeInteger(seconds) || seconds <= 0 || seconds > 86_400) return undefined
    return seconds * 1_000
}

function parseCommentNode(
    node: unknown,
    depth: number,
    parentUri: string | null
): FacebookCommentItem | null {
    if (!isRecord(node)) return null
    const id = nonEmptyString(node.id)
    if (!id || !isFacebookCommentId(id)) return null
    const text = typeof node.message === 'string' ? node.message : ''
    const from = isRecord(node.from) ? node.from : null
    const authorId = from ? nonEmptyString(from.id) : null
    const authorName = from ? nonEmptyString(from.name) : null
    const rawLink = nonEmptyString(node.permalink_url)
    const externalUrl = rawLink && facebookPermalinkAllowed(rawLink) ? rawLink : null
    return {
        id,
        parentUri,
        depth,
        authorId,
        authorName,
        text,
        createdAt: parseTimestamp(node.created_time),
        externalUrl,
    }
}

function classifyReadError(response: Response, envelope: unknown): FacebookCommentAvailability {
    if (response.status === 401) return 'not_authorized'
    if (response.status === 404) return 'not_found'
    if (response.status === 429) return 'rate_limited'
    if (isRecord(envelope) && isRecord(envelope.error)) {
        const code = envelope.error.code
        const subcode = envelope.error.error_subcode
        if (code === 190 || code === 10 || code === 200 || code === 283) return 'not_authorized'
        if (typeof code === 'number' && isFacebookThrottleCode(code)) return 'rate_limited'
        if (code === 100 && subcode === 33) return 'not_found'
        if (response.status >= 400 && response.status < 500) return 'invalid_response'
    }
    return response.status >= 500 ? 'temporarily_unavailable' : 'invalid_response'
}

export function createFacebookCommentsReader(
    options: { readonly fetcher?: FacebookFetcher; readonly timeoutMs?: number } = {}
): FacebookCommentsReader {
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? 30_000

    return {
        async readPostComments(input): Promise<FacebookCommentThreadRead> {
            const { pageToken, postId, signal } = input
            if (!facebookPostIdPattern.test(postId) || pageToken.trim().length === 0) {
                return { kind: 'unavailable', rootUri: postId, availability: 'invalid_response' }
            }
            const url = new URL(
                `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/${postId}/comments`
            )
            url.searchParams.set(
                'fields',
                'id,message,created_time,from{id,name},permalink_url,comments.limit(25){id,message,created_time,from{id,name},permalink_url}'
            )
            url.searchParams.set('order', 'chronological')
            url.searchParams.set('limit', '50')

            const combinedSignal = signal
                ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
                : AbortSignal.timeout(timeoutMs)

            try {
                const comments: FacebookCommentItem[] = []
                let truncated = false
                const seenCursors = new Set<string>()
                for (let page = 0; page < 4; page++) {
                    const response = await fetcher(url, {
                        method: 'GET',
                        redirect: 'error',
                        cache: 'no-store',
                        credentials: 'omit',
                        signal: combinedSignal,
                        headers: {
                            authorization: `Bearer ${pageToken}`,
                            accept: 'application/json',
                        },
                    })
                    const envelope: unknown = await response.json().catch(() => null)
                    if (!response.ok || !isRecord(envelope) || Object.hasOwn(envelope, 'error')) {
                        if (page > 0) {
                            truncated = true
                            break
                        }
                        return {
                            kind: 'unavailable',
                            rootUri: postId,
                            availability: classifyReadError(response, envelope),
                        }
                    }
                    if (!Array.isArray(envelope.data)) {
                        if (page > 0) {
                            truncated = true
                            break
                        }
                        return {
                            kind: 'unavailable',
                            rootUri: postId,
                            availability: 'invalid_response',
                        }
                    }

                    const paging = isRecord(envelope.paging) ? envelope.paging : null
                    const hasNext = Boolean(paging?.next)
                    for (const rawComment of envelope.data) {
                        const item = parseCommentNode(rawComment, 0, null)
                        if (!item) continue
                        if (comments.length >= FACEBOOK_MAX_COMMENTS) {
                            truncated = true
                            break
                        }
                        comments.push(item)

                        if (
                            isRecord(rawComment) &&
                            isRecord(rawComment.comments) &&
                            Array.isArray(rawComment.comments.data)
                        ) {
                            if (
                                isRecord(rawComment.comments.paging) &&
                                rawComment.comments.paging.next
                            ) {
                                truncated = true
                            }
                            for (const rawReply of rawComment.comments.data) {
                                const reply = parseCommentNode(rawReply, 1, item.id)
                                if (!reply) continue
                                if (comments.length >= FACEBOOK_MAX_COMMENTS) {
                                    truncated = true
                                    break
                                }
                                comments.push(reply)
                            }
                        }
                    }

                    if (!hasNext) break
                    const cursors = isRecord(paging?.cursors) ? paging.cursors : null
                    const after = nonEmptyString(cursors?.after)
                    if (
                        !after ||
                        page === 3 ||
                        comments.length >= FACEBOOK_MAX_COMMENTS ||
                        seenCursors.has(after)
                    ) {
                        truncated = true
                        break
                    }
                    seenCursors.add(after)
                    url.searchParams.set('after', after)
                }

                return {
                    kind: 'available',
                    rootUri: postId,
                    truncated,
                    comments,
                }
            } catch {
                return {
                    kind: 'unavailable',
                    rootUri: postId,
                    availability: 'temporarily_unavailable',
                }
            }
        },
    }
}

export function createFacebookCommentWriter(
    options: { readonly fetcher?: FacebookFetcher; readonly timeoutMs?: number } = {}
): FacebookCommentWriter {
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? 30_000

    return {
        async publishComment(input): Promise<ExternalEffectOutcome> {
            const { pageToken, parentId, text, signal } = input
            if (
                !isFacebookCommentId(parentId) ||
                !facebookCommentTextValid(text) ||
                pageToken.trim().length === 0
            ) {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'The Facebook comment request is invalid',
                }
            }

            const url = new URL(
                `https://graph.facebook.com/${FACEBOOK_GRAPH_VERSION}/${parentId}/comments`
            )
            const body = new URLSearchParams({ message: text })
            const combinedSignal = signal
                ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
                : AbortSignal.timeout(timeoutMs)

            // Cancelled or timed out before the request left: nothing was sent.
            if (combinedSignal.aborted) {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'The Facebook comment was cancelled before dispatch',
                }
            }

            try {
                const response = await fetcher(url, {
                    method: 'POST',
                    redirect: 'error',
                    cache: 'no-store',
                    credentials: 'omit',
                    signal: combinedSignal,
                    headers: {
                        authorization: `Bearer ${pageToken}`,
                        accept: 'application/json',
                    },
                    body,
                })
                const envelope: unknown = await response.json().catch(() => null)
                if (response.ok && isRecord(envelope) && !Object.hasOwn(envelope, 'error')) {
                    const id = nonEmptyString(envelope.id)
                    if (id && isFacebookCommentId(id)) {
                        return {
                            type: 'published',
                            externalId: id,
                        }
                    }
                    return {
                        type: 'ambiguous',
                        errorMessage: 'The Facebook comment outcome could not be confirmed',
                    }
                }
                const code =
                    isRecord(envelope) && isRecord(envelope.error) ? envelope.error.code : null
                if (
                    response.status === 429 ||
                    (typeof code === 'number' && isFacebookThrottleCode(code))
                ) {
                    const resumeAfterMs = parseRetryAfterMs(response)
                    if (resumeAfterMs !== undefined) {
                        return {
                            type: 'deferred',
                            effectOccurred: false,
                            errorMessage: 'Facebook rate limited the comment request',
                            resumeAfterMs,
                        }
                    }
                    return {
                        type: 'retryable_failure',
                        effectOccurred: false,
                        errorMessage: 'Facebook rate limited the comment request',
                    }
                }
                if (
                    response.status >= 400 &&
                    response.status < 500 &&
                    isRecord(envelope) &&
                    isRecord(envelope.error) &&
                    typeof code === 'number' &&
                    Number.isSafeInteger(code) &&
                    code > 0
                ) {
                    if (code === 190) {
                        return {
                            type: 'permanent_failure',
                            effectOccurred: false,
                            errorMessage: 'Reconnect the Facebook Page to post comments',
                        }
                    }
                    if (code === 10 || code === 200 || code === 283) {
                        return {
                            type: 'permanent_failure',
                            effectOccurred: false,
                            errorMessage: 'The Facebook Page does not grant comment permission',
                        }
                    }

                    return {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        errorMessage: 'Facebook rejected the comment request',
                    }
                }
                return {
                    type: 'ambiguous',
                    errorMessage: 'The Facebook comment outcome could not be confirmed',
                }
            } catch {
                return {
                    type: 'ambiguous',
                    errorMessage: 'The Facebook comment outcome could not be confirmed',
                }
            }
        },
    }
}
