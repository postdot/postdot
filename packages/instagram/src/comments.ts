import type { ExternalEffectOutcome } from '@postdot/core'

import {
    INSTAGRAM_GRAPH_ORIGIN,
    INSTAGRAM_GRAPH_VERSION,
    isInstagramThrottleCode,
    type InstagramFetcher,
} from './publisher'

export const INSTAGRAM_COMMENT_TEXT_LIMIT = 2_200
export const INSTAGRAM_MAX_COMMENTS = 100
const maxReplyParentFetches = 20

const instagramNumericIdPattern = /^[1-9]\d*$/
const allowedGraphOrigins = new Set([INSTAGRAM_GRAPH_ORIGIN, 'https://graph.facebook.com'])

export type InstagramCommentAvailability =
    | 'not_authorized'
    | 'not_found'
    | 'rate_limited'
    | 'temporarily_unavailable'
    | 'invalid_response'

export interface InstagramCommentItem {
    readonly id: string
    readonly parentUri: string | null
    readonly depth: number
    readonly authorId: string | null
    readonly authorHandle: string | null
    readonly text: string
    readonly createdAt: number | null
    readonly canReply?: false
}

export type InstagramCommentThreadRead =
    | {
          readonly kind: 'available'
          readonly rootUri: string
          readonly truncated: boolean
          readonly comments: readonly InstagramCommentItem[]
      }
    | {
          readonly kind: 'unavailable'
          readonly rootUri: string
          readonly availability: InstagramCommentAvailability
      }

export interface InstagramCommentsReader {
    readMediaComments(input: {
        readonly accessToken: string
        readonly mediaId: string
        readonly graphOrigin?: string
        readonly signal?: AbortSignal
    }): Promise<InstagramCommentThreadRead>
}

export interface InstagramCommentWriter {
    publishFirstComment(input: {
        readonly accessToken: string
        readonly mediaId: string
        readonly text: string
        readonly graphOrigin?: string
        readonly signal?: AbortSignal
    }): Promise<ExternalEffectOutcome>
    publishReply(input: {
        readonly accessToken: string
        readonly commentId: string
        readonly text: string
        readonly graphOrigin?: string
        readonly signal?: AbortSignal
    }): Promise<ExternalEffectOutcome>
}

export function isInstagramMediaId(value: string): boolean {
    return instagramNumericIdPattern.test(value)
}

export function isInstagramCommentId(value: string): boolean {
    return instagramNumericIdPattern.test(value)
}

export function instagramCommentTextValid(text: string): boolean {
    return text.trim().length > 0 && text.length <= INSTAGRAM_COMMENT_TEXT_LIMIT
}

function resolveGraphOrigin(origin?: string): string | null {
    const candidate = origin ?? INSTAGRAM_GRAPH_ORIGIN
    return allowedGraphOrigins.has(candidate) ? candidate : null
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
): InstagramCommentItem | null {
    if (!isRecord(node)) return null
    const id = nonEmptyString(node.id)
    if (!id || !isInstagramCommentId(id)) return null
    const text = typeof node.text === 'string' ? node.text : ''
    const from = isRecord(node.from) ? node.from : null
    const authorId = from ? nonEmptyString(from.id) : null
    const authorHandle =
        nonEmptyString(node.username) ?? (from ? nonEmptyString(from.username) : null)
    return {
        id,
        parentUri,
        depth,
        authorId,
        authorHandle,
        text,
        createdAt: parseTimestamp(node.timestamp),
        ...(node.hidden === true || depth > 0 ? { canReply: false as const } : {}),
    }
}

function classifyReadError(response: Response, envelope: unknown): InstagramCommentAvailability {
    if (response.status === 401) return 'not_authorized'
    if (response.status === 404) return 'not_found'
    if (response.status === 429) return 'rate_limited'
    if (isRecord(envelope) && isRecord(envelope.error)) {
        const code = envelope.error.code
        const subcode = envelope.error.error_subcode
        if (code === 190 || code === 10 || code === 200 || code === 283) return 'not_authorized'
        if (typeof code === 'number' && isInstagramThrottleCode(code)) return 'rate_limited'
        if (code === 100 && subcode === 33) return 'not_found'
        if (response.status >= 400 && response.status < 500) return 'invalid_response'
    }
    return response.status >= 500 ? 'temporarily_unavailable' : 'invalid_response'
}

export function createInstagramCommentsReader(
    options: { readonly fetcher?: InstagramFetcher; readonly timeoutMs?: number } = {}
): InstagramCommentsReader {
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? 30_000

    async function fetchReplies(input: {
        readonly origin: string
        readonly accessToken: string
        readonly commentId: string
        readonly signal?: AbortSignal
    }): Promise<{ readonly items: readonly InstagramCommentItem[]; readonly truncated: boolean }> {
        const url = new URL(`${input.origin}/${INSTAGRAM_GRAPH_VERSION}/${input.commentId}/replies`)
        url.searchParams.set('fields', 'id,text,timestamp,username,hidden,from{id,username}')
        url.searchParams.set('limit', '25')
        const combinedSignal = input.signal
            ? AbortSignal.any([input.signal, AbortSignal.timeout(timeoutMs)])
            : AbortSignal.timeout(timeoutMs)

        try {
            const response = await fetcher(url, {
                method: 'GET',
                redirect: 'error',
                cache: 'no-store',
                credentials: 'omit',
                signal: combinedSignal,
                headers: {
                    authorization: `Bearer ${input.accessToken}`,
                    accept: 'application/json',
                },
            })
            const envelope: unknown = await response.json().catch(() => null)
            if (
                !response.ok ||
                !isRecord(envelope) ||
                Object.hasOwn(envelope, 'error') ||
                !Array.isArray(envelope.data)
            ) {
                return { items: [], truncated: true }
            }
            const items: InstagramCommentItem[] = []
            for (const rawReply of envelope.data) {
                const parsed = parseCommentNode(rawReply, 1, input.commentId)
                if (parsed) items.push(parsed)
            }
            return {
                items,
                truncated: Boolean(isRecord(envelope.paging) && envelope.paging.next),
            }
        } catch {
            return { items: [], truncated: true }
        }
    }

    return {
        async readMediaComments(input): Promise<InstagramCommentThreadRead> {
            const { accessToken, mediaId, signal } = input
            const origin = resolveGraphOrigin(input.graphOrigin)
            if (!origin || !isInstagramMediaId(mediaId) || accessToken.trim().length === 0) {
                return { kind: 'unavailable', rootUri: mediaId, availability: 'invalid_response' }
            }

            const url = new URL(`${origin}/${INSTAGRAM_GRAPH_VERSION}/${mediaId}/comments`)
            url.searchParams.set(
                'fields',
                'id,text,timestamp,username,hidden,from{id,username},replies.limit(25){id,text,timestamp,username,hidden,from{id,username}}'
            )
            url.searchParams.set('limit', '50')

            const combinedSignal = signal
                ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
                : AbortSignal.timeout(timeoutMs)

            try {
                const comments: InstagramCommentItem[] = []
                let truncated = false
                let replyFetches = 0
                const seenCursors = new Set<string>()
                for (let page = 0; page < 4; page++) {
                    const response = await fetcher(url, {
                        method: 'GET',
                        redirect: 'error',
                        cache: 'no-store',
                        credentials: 'omit',
                        signal: combinedSignal,
                        headers: {
                            authorization: `Bearer ${accessToken}`,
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
                            rootUri: mediaId,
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
                            rootUri: mediaId,
                            availability: 'invalid_response',
                        }
                    }

                    const paging = isRecord(envelope.paging) ? envelope.paging : null
                    const hasNext = Boolean(paging?.next)
                    for (const rawComment of envelope.data) {
                        const item = parseCommentNode(rawComment, 0, null)
                        if (!item) continue
                        if (comments.length >= INSTAGRAM_MAX_COMMENTS) {
                            truncated = true
                            break
                        }
                        comments.push(item)

                        if (
                            isRecord(rawComment) &&
                            isRecord(rawComment.replies) &&
                            Array.isArray(rawComment.replies.data)
                        ) {
                            if (
                                isRecord(rawComment.replies.paging) &&
                                rawComment.replies.paging.next
                            ) {
                                truncated = true
                            }
                            for (const rawReply of rawComment.replies.data) {
                                const reply = parseCommentNode(rawReply, 1, item.id)
                                if (!reply) continue
                                if (comments.length >= INSTAGRAM_MAX_COMMENTS) {
                                    truncated = true
                                    break
                                }
                                comments.push(reply)
                            }
                        } else if (
                            replyFetches < maxReplyParentFetches &&
                            comments.length < INSTAGRAM_MAX_COMMENTS
                        ) {
                            replyFetches++
                            const fetched = await fetchReplies({
                                origin,
                                accessToken,
                                commentId: item.id,
                                signal: combinedSignal,
                            })
                            if (fetched.truncated) truncated = true
                            for (const reply of fetched.items) {
                                if (comments.length >= INSTAGRAM_MAX_COMMENTS) {
                                    truncated = true
                                    break
                                }
                                comments.push(reply)
                            }
                        } else {
                            truncated = true
                        }
                    }

                    if (!hasNext) break
                    const cursors = isRecord(paging?.cursors) ? paging.cursors : null
                    const after = nonEmptyString(cursors?.after)
                    if (
                        !after ||
                        page === 3 ||
                        comments.length >= INSTAGRAM_MAX_COMMENTS ||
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
                    rootUri: mediaId,
                    truncated,
                    comments,
                }
            } catch {
                return {
                    kind: 'unavailable',
                    rootUri: mediaId,
                    availability: 'temporarily_unavailable',
                }
            }
        },
    }
}

export function createInstagramCommentWriter(
    options: { readonly fetcher?: InstagramFetcher; readonly timeoutMs?: number } = {}
): InstagramCommentWriter {
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? 30_000

    async function postComment(input: {
        readonly accessToken: string
        readonly targetId: string
        readonly edge: 'comments' | 'replies'
        readonly text: string
        readonly graphOrigin?: string
        readonly signal?: AbortSignal
    }): Promise<ExternalEffectOutcome> {
        const origin = resolveGraphOrigin(input.graphOrigin)
        if (
            !origin ||
            !instagramNumericIdPattern.test(input.targetId) ||
            !instagramCommentTextValid(input.text) ||
            input.accessToken.trim().length === 0
        ) {
            return {
                type: 'permanent_failure',
                effectOccurred: false,
                errorMessage: 'The Instagram comment request is invalid',
            }
        }

        const url = new URL(`${origin}/${INSTAGRAM_GRAPH_VERSION}/${input.targetId}/${input.edge}`)
        const body = new URLSearchParams({ message: input.text })
        const combinedSignal = input.signal
            ? AbortSignal.any([input.signal, AbortSignal.timeout(timeoutMs)])
            : AbortSignal.timeout(timeoutMs)

        // Cancelled or timed out before the request left: nothing was sent.
        if (combinedSignal.aborted) {
            return {
                type: 'permanent_failure',
                effectOccurred: false,
                errorMessage: 'The Instagram comment was cancelled before dispatch',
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
                    authorization: `Bearer ${input.accessToken}`,
                    accept: 'application/json',
                },
                body,
            })
            const envelope: unknown = await response.json().catch(() => null)
            if (response.ok && isRecord(envelope) && !Object.hasOwn(envelope, 'error')) {
                const id = nonEmptyString(envelope.id)
                if (id && isInstagramCommentId(id)) {
                    return {
                        type: 'published',
                        externalId: id,
                    }
                }
                return {
                    type: 'ambiguous',
                    errorMessage: 'The Instagram comment outcome could not be confirmed',
                }
            }
            const code = isRecord(envelope) && isRecord(envelope.error) ? envelope.error.code : null
            if (
                response.status === 429 ||
                (typeof code === 'number' && isInstagramThrottleCode(code))
            ) {
                const resumeAfterMs = parseRetryAfterMs(response)
                if (resumeAfterMs !== undefined) {
                    return {
                        type: 'deferred',
                        effectOccurred: false,
                        errorMessage: 'Instagram rate limited the comment request',
                        resumeAfterMs,
                    }
                }
                return {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    errorMessage: 'Instagram rate limited the comment request',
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
                        errorMessage: 'Reconnect the Instagram account to post comments',
                    }
                }
                if (code === 10 || code === 200 || code === 283) {
                    return {
                        type: 'permanent_failure',
                        effectOccurred: false,
                        errorMessage: 'The Instagram account does not grant comment permission',
                    }
                }

                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'Instagram rejected the comment request',
                }
            }
            return {
                type: 'ambiguous',
                errorMessage: 'The Instagram comment outcome could not be confirmed',
            }
        } catch {
            return {
                type: 'ambiguous',
                errorMessage: 'The Instagram comment outcome could not be confirmed',
            }
        }
    }

    return {
        publishFirstComment: input =>
            postComment({
                accessToken: input.accessToken,
                targetId: input.mediaId,
                edge: 'comments',
                text: input.text,
                graphOrigin: input.graphOrigin,
                signal: input.signal,
            }),
        publishReply: input =>
            postComment({
                accessToken: input.accessToken,
                targetId: input.commentId,
                edge: 'replies',
                text: input.text,
                graphOrigin: input.graphOrigin,
                signal: input.signal,
            }),
    }
}
