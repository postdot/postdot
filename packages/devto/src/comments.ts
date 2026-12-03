import {
    DEVTO_API_ACCEPT,
    DEVTO_API_BASE_URL,
    DEVTO_DEFAULT_TIMEOUT_MS,
    type DevtoFetcher,
} from './contract'

export const DEVTO_MAX_COMMENTS = 100
export const DEVTO_MAX_COMMENT_DEPTH = 6

const devtoArticleIdPattern = /^[1-9]\d*$/
const devtoIdCodePattern = /^[A-Za-z0-9_-]{1,64}$/
const devtoUsernamePattern = /^[A-Za-z0-9_]{1,64}$/

export type DevtoCommentAvailability =
    | 'not_authorized'
    | 'not_found'
    | 'rate_limited'
    | 'temporarily_unavailable'
    | 'invalid_response'

export interface DevtoCommentItem {
    readonly id: string
    readonly parentUri: string | null
    readonly depth: number
    readonly authorId: string | null
    readonly authorHandle: string | null
    readonly text: string
    readonly createdAt: number | null
    readonly externalUrl: string | null
}

export type DevtoCommentThreadRead =
    | {
          readonly kind: 'available'
          readonly rootUri: string
          readonly truncated: boolean
          readonly comments: readonly DevtoCommentItem[]
      }
    | {
          readonly kind: 'unavailable'
          readonly rootUri: string
          readonly availability: DevtoCommentAvailability
      }

export interface DevtoCommentsReader {
    readArticleComments(input: {
        readonly articleId: string
        readonly signal?: AbortSignal
    }): Promise<DevtoCommentThreadRead>
}

export function isDevtoArticleId(value: string): boolean {
    return devtoArticleIdPattern.test(value)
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

const namedEntities: Readonly<Record<string, string>> = {
    amp: '&',
    lt: '<',
    gt: '>',
    quot: '"',
    apos: "'",
    nbsp: ' ',
}

function decodeHtmlEntities(input: string): string {
    return input.replace(/&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/g, (match, dec, hex, name) => {
        if (dec !== undefined) {
            const codePoint = Number.parseInt(dec, 10)
            return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match
        }
        if (hex !== undefined) {
            const codePoint = Number.parseInt(hex, 16)
            return codePoint >= 0 && codePoint <= 0x10ffff ? String.fromCodePoint(codePoint) : match
        }
        if (name !== undefined && Object.hasOwn(namedEntities, name)) {
            return namedEntities[name]!
        }
        return match
    })
}

async function htmlToPlainText(html: string): Promise<string> {
    const transformed = new HTMLRewriter()
        .on('*', {
            element(element) {
                if (['script', 'style'].includes(element.tagName)) element.remove()
                else if (element.tagName === 'br') element.replace('\n')
                else {
                    if (['p', 'div', 'li', 'blockquote', 'pre'].includes(element.tagName)) {
                        element.append('\n')
                    }
                    element.removeAndKeepContent()
                }
            },
            comments(comment) {
                comment.remove()
            },
        })
        .onDocument({
            comments(comment) {
                comment.remove()
            },
        })
        .transform(new Response(html))
    return decodeHtmlEntities(await transformed.text())
        .replace(/\n{3,}/g, '\n\n')
        .trim()
}

export function createDevtoCommentsReader(
    options: {
        readonly baseUrl?: string
        readonly fetcher?: DevtoFetcher
        readonly timeoutMs?: number
    } = {}
): DevtoCommentsReader {
    const baseUrl = options.baseUrl ?? DEVTO_API_BASE_URL
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? DEVTO_DEFAULT_TIMEOUT_MS

    return {
        async readArticleComments(input): Promise<DevtoCommentThreadRead> {
            const { articleId, signal } = input
            if (!isDevtoArticleId(articleId)) {
                return {
                    kind: 'unavailable',
                    rootUri: articleId,
                    availability: 'invalid_response',
                }
            }

            const url = new URL('/api/comments', baseUrl)
            url.searchParams.set('a_id', articleId)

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
                    headers: { accept: DEVTO_API_ACCEPT },
                })
                if (!response.ok) {
                    const availability: DevtoCommentAvailability =
                        response.status === 401 || response.status === 403
                            ? 'not_authorized'
                            : response.status === 404
                              ? 'not_found'
                              : response.status === 429
                                ? 'rate_limited'
                                : response.status >= 500
                                  ? 'temporarily_unavailable'
                                  : 'invalid_response'
                    return { kind: 'unavailable', rootUri: articleId, availability }
                }

                const payload: unknown = await response.json().catch(() => null)
                if (!Array.isArray(payload)) {
                    return {
                        kind: 'unavailable',
                        rootUri: articleId,
                        availability: 'invalid_response',
                    }
                }

                const comments: DevtoCommentItem[] = []
                let truncated = false

                async function visit(
                    nodes: readonly unknown[],
                    depth: number,
                    parentUri: string | null
                ): Promise<void> {
                    for (const node of nodes) {
                        if (!isRecord(node)) continue
                        const idCode = nonEmptyString(node.id_code)
                        if (!idCode || !devtoIdCodePattern.test(idCode)) continue
                        if (comments.length >= DEVTO_MAX_COMMENTS) {
                            truncated = true
                            return
                        }
                        const user = isRecord(node.user) ? node.user : null
                        const username = user ? nonEmptyString(user.username) : null
                        const userName = user ? nonEmptyString(user.name) : null
                        const userId =
                            user &&
                            typeof user.user_id === 'number' &&
                            Number.isSafeInteger(user.user_id)
                                ? String(user.user_id)
                                : null
                        const bodyHtml = typeof node.body_html === 'string' ? node.body_html : ''
                        const text = await htmlToPlainText(bodyHtml)
                        const externalUrl =
                            username && devtoUsernamePattern.test(username)
                                ? `https://dev.to/${username}/comment/${idCode}`
                                : null

                        comments.push({
                            id: idCode,
                            parentUri,
                            depth: Math.min(depth, DEVTO_MAX_COMMENT_DEPTH),
                            authorId: userId,
                            authorHandle: username ?? userName,
                            text,
                            createdAt: parseTimestamp(node.created_at),
                            externalUrl,
                        })

                        if (Array.isArray(node.children) && node.children.length > 0) {
                            await visit(node.children, depth + 1, idCode)
                        }
                    }
                }

                await visit(payload, 0, null)

                return {
                    kind: 'available',
                    rootUri: articleId,
                    truncated,
                    comments,
                }
            } catch {
                return {
                    kind: 'unavailable',
                    rootUri: articleId,
                    availability: 'temporarily_unavailable',
                }
            }
        },
    }
}
