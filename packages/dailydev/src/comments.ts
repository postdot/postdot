import {
    DAILYDEV_API_BASE_URL,
    DAILYDEV_DEFAULT_TIMEOUT_MS,
    DAILYDEV_MAX_COMMENTS,
    DAILYDEV_MAX_COMMENT_DEPTH,
    type DailydevFetcher,
} from './contract'
import { isDailydevId, normalizeDailydevHttpUrl } from './profile'

export type DailydevCommentAvailability =
    | 'not_authorized'
    | 'not_found'
    | 'rate_limited'
    | 'temporarily_unavailable'
    | 'invalid_response'

export interface DailydevCommentItem {
    readonly id: string
    readonly parentUri: string | null
    readonly depth: number
    readonly authorId: string | null
    readonly authorHandle: string | null
    readonly text: string
    readonly createdAt: number | null
    readonly externalUrl: string | null
}

export type DailydevCommentThreadRead =
    | {
          readonly kind: 'available'
          readonly rootUri: string
          readonly truncated: boolean
          readonly comments: readonly DailydevCommentItem[]
      }
    | {
          readonly kind: 'unavailable'
          readonly rootUri: string
          readonly availability: DailydevCommentAvailability
      }

export interface DailydevCommentsReader {
    readPostComments(input: {
        readonly apiKey: string
        readonly postId: string
        readonly signal?: AbortSignal
    }): Promise<DailydevCommentThreadRead>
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

export function createDailydevCommentsReader(
    options: {
        readonly baseUrl?: string
        readonly fetcher?: DailydevFetcher
        readonly timeoutMs?: number
    } = {}
): DailydevCommentsReader {
    const baseUrl = (options.baseUrl ?? DAILYDEV_API_BASE_URL).replace(/\/$/, '')
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? DAILYDEV_DEFAULT_TIMEOUT_MS

    return {
        async readPostComments(input): Promise<DailydevCommentThreadRead> {
            const { apiKey, postId, signal } = input
            const token = apiKey.trim()
            if (token.length === 0 || /\s/.test(token)) {
                return { kind: 'unavailable', rootUri: postId, availability: 'not_authorized' }
            }
            if (!isDailydevId(postId)) {
                return { kind: 'unavailable', rootUri: postId, availability: 'invalid_response' }
            }

            // Single bounded read per refresh to stay within daily.dev's free request quota.
            const url = new URL(`${baseUrl}/posts/${encodeURIComponent(postId)}/comments`)
            url.searchParams.set('limit', String(DAILYDEV_MAX_COMMENTS))
            url.searchParams.set('sort', 'newest')

            const combinedSignal = signal
                ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)])
                : AbortSignal.timeout(timeoutMs)

            try {
                const response = await fetcher(url, {
                    method: 'GET',
                    redirect: 'error',
                    cache: 'no-store',
                    credentials: 'omit',
                    signal: combinedSignal,
                    headers: {
                        accept: 'application/json',
                        authorization: `Bearer ${token}`,
                    },
                })
                if (!response.ok) {
                    const availability: DailydevCommentAvailability =
                        response.status === 401 || response.status === 403
                            ? 'not_authorized'
                            : response.status === 404
                              ? 'not_found'
                              : response.status === 429
                                ? 'rate_limited'
                                : response.status >= 500
                                  ? 'temporarily_unavailable'
                                  : 'invalid_response'
                    return { kind: 'unavailable', rootUri: postId, availability }
                }

                const payload: unknown = await response.json().catch(() => null)
                if (!isRecord(payload) || !Array.isArray(payload.data)) {
                    return {
                        kind: 'unavailable',
                        rootUri: postId,
                        availability: 'invalid_response',
                    }
                }

                const comments: DailydevCommentItem[] = []
                const pagination = isRecord(payload.pagination) ? payload.pagination : null
                let truncated = pagination?.hasNextPage === true

                function visit(
                    nodes: readonly unknown[],
                    depth: number,
                    parentUri: string | null
                ): void {
                    for (const node of nodes) {
                        if (!isRecord(node)) continue
                        const id = nonEmptyString(node.id)
                        if (id === null || !isDailydevId(id)) continue
                        if (comments.length >= DAILYDEV_MAX_COMMENTS) {
                            truncated = true
                            return
                        }
                        const author = isRecord(node.author) ? node.author : null
                        const authorId = author ? nonEmptyString(author.id) : null
                        const authorHandle = author
                            ? (nonEmptyString(author.username) ?? nonEmptyString(author.name))
                            : null
                        const text = typeof node.content === 'string' ? node.content.trim() : ''
                        const permalink =
                            typeof node.permalink === 'string'
                                ? normalizeDailydevHttpUrl(node.permalink)
                                : null

                        comments.push({
                            id,
                            parentUri,
                            depth: Math.min(depth, DAILYDEV_MAX_COMMENT_DEPTH),
                            authorId,
                            authorHandle,
                            text,
                            createdAt: parseTimestamp(node.createdAt),
                            externalUrl: permalink,
                        })

                        if (Array.isArray(node.children) && node.children.length > 0) {
                            visit(node.children, depth + 1, id)
                        }
                    }
                }

                visit(payload.data, 0, null)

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
