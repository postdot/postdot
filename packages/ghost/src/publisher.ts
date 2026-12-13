import {
    GHOST_DEFAULT_TIMEOUT_MS,
    GHOST_MAX_BODY_LENGTH,
    GHOST_MAX_EXCERPT_LENGTH,
    GHOST_MAX_TAGS,
    GHOST_MAX_TITLE_LENGTH,
    ghostPostStatuses,
    type GhostFetcher,
    type GhostOperationFailure,
    type GhostOperationResult,
    type GhostPublisher,
    type GhostPublisherOptions,
    type GhostPublishOutcome,
    type PublishGhostPostInput,
} from './contract'
import { createGhostAdminToken, normalizeGhostSiteUrl } from './keys'
import { markdownToGhostHtml } from './markdown'
import { isGhostTagValid } from './profile'

function operationSuccess<Value>(value: Value): GhostOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: GhostOperationFailure): GhostOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<GhostOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<GhostOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<GhostOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<GhostOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<GhostOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<GhostOperationFailure, { readonly type: 'ambiguous' }> {
    return { type: 'ambiguous', code, errorMessage }
}

interface JsonResponse {
    readonly response: Response
    readonly body: unknown
}

async function readJsonResponse(response: Response): Promise<JsonResponse> {
    const body = await response.json().catch(() => null)
    return { response, body }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readNonBlank(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

function readHttpUrl(value: unknown): string | null {
    if (typeof value !== 'string' || value.trim().length === 0) return null
    try {
        const url = new URL(value)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
        if (url.username.length > 0 || url.password.length > 0) return null
        return url.toString()
    } catch {
        return null
    }
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Ghost timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: GhostFetcher, timeoutMs: number): GhostFetcher {
    return async (input, init) => {
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            return await fetcher(input, { ...init, signal: controller.signal })
        } finally {
            clearTimeout(timer)
        }
    }
}

function classifyResponse(response: Response, context: 'read' | 'publish'): GhostOperationFailure {
    if (response.status >= 300 && response.status < 400) {
        return permanentFailure(
            'invalid_request',
            'Ghost redirected the request; check the site URL'
        )
    }
    if (response.status === 401) {
        return permanentFailure('authentication_required', 'Ghost rejected the Admin API key')
    }
    if (response.status === 403) {
        return permanentFailure('forbidden', 'Ghost rejected the Admin API key permissions')
    }
    if (response.status === 429) {
        return retryableFailure('rate_limited', 'Ghost rate-limited the request')
    }
    if ([400, 404, 422].includes(response.status)) {
        return permanentFailure('invalid_request', 'Ghost rejected the request')
    }
    if (response.status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Ghost did not confirm the post outcome')
            : retryableFailure('provider_failure', 'Ghost could not verify the site')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Ghost did not confirm the post outcome')
        : retryableFailure('provider_failure', 'Ghost returned an unexpected site response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): GhostOperationFailure {
    const isAbort = error instanceof DOMException && error.name === 'AbortError'
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort ? 'The Ghost post request timed out' : 'The Ghost post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort ? 'The Ghost site request timed out' : 'Ghost could not verify the site'
    )
}

function readGhostSite(value: unknown): { readonly title: string; readonly url: string } | null {
    if (!isRecord(value) || !isRecord(value.site)) return null
    const title = readNonBlank(value.site.title)
    const url = readHttpUrl(value.site.url)
    return title === null || url === null ? null : { title, url }
}

function readGhostPost(value: unknown): { readonly id: string; readonly url?: string } | null {
    if (!isRecord(value) || !Array.isArray(value.posts) || value.posts.length === 0) return null
    const post = value.posts[0]
    if (!isRecord(post)) return null
    const id = readNonBlank(post.id)
    if (id === null) return null
    const url = readHttpUrl(post.url)
    return url === null ? { id } : { id, url }
}

export function createGhostPublisher(options: GhostPublisherOptions): GhostPublisher {
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? GHOST_DEFAULT_TIMEOUT_MS)
    )
    const now = options.now ?? Date.now

    async function request(
        siteUrl: string,
        path: string,
        init: RequestInit,
        adminApiKey: string,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: GhostOperationFailure }> {
        let token: string
        try {
            token = await createGhostAdminToken(adminApiKey, now())
        } catch {
            return {
                failure: permanentFailure('invalid_input', 'The Ghost Admin API key is invalid'),
            }
        }
        try {
            const response = await fetcher(`${siteUrl}${path}`, {
                ...init,
                headers: {
                    ...init.headers,
                    accept: 'application/json',
                    authorization: `Ghost ${token}`,
                    'user-agent': 'Postdot/0.1',
                },
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok) return { failure: classifyResponse(response, context) }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    return {
        async verifySite(input) {
            let siteUrl: string
            try {
                siteUrl = normalizeGhostSiteUrl(input.siteUrl)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Ghost site URL is invalid')
                )
            }
            const result = await request(
                siteUrl,
                '/ghost/api/admin/site/',
                { method: 'GET', redirect: 'error', cache: 'no-store', credentials: 'omit' },
                input.adminApiKey,
                'read'
            )
            if ('failure' in result) return operationFailure(result.failure)
            const site = readGhostSite(result.body)
            return site === null
                ? operationFailure(
                      retryableFailure('provider_failure', 'Ghost returned an invalid site')
                  )
                : operationSuccess(site)
        },

        async publishPost(input: PublishGhostPostInput): Promise<GhostPublishOutcome> {
            let siteUrl: string
            try {
                siteUrl = normalizeGhostSiteUrl(input.siteUrl)
            } catch {
                return permanentFailure('invalid_input', 'The Ghost site URL is invalid')
            }
            if (input.title.trim().length === 0 || input.title.length > GHOST_MAX_TITLE_LENGTH) {
                return permanentFailure('invalid_input', 'The Ghost post title is invalid')
            }
            if (
                input.bodyText.trim().length === 0 ||
                input.bodyText.length > GHOST_MAX_BODY_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Ghost post body is invalid')
            }
            const status = input.status ?? 'published'
            if (!(ghostPostStatuses as readonly string[]).includes(status)) {
                return permanentFailure('invalid_input', 'The Ghost post status is invalid')
            }

            let tags: readonly string[] | undefined
            if (input.tags !== undefined) {
                if (input.tags.length > GHOST_MAX_TAGS) {
                    return permanentFailure(
                        'invalid_input',
                        `Ghost posts support at most ${GHOST_MAX_TAGS} tags`
                    )
                }
                const seenTags = new Set<string>()
                for (const tag of input.tags) {
                    if (!isGhostTagValid(tag)) {
                        return permanentFailure('invalid_input', 'The Ghost post tag is invalid')
                    }
                    const normalizedTag = tag.trim().toLowerCase()
                    if (seenTags.has(normalizedTag)) {
                        return permanentFailure('invalid_input', 'Ghost post tags must be unique')
                    }
                    seenTags.add(normalizedTag)
                }
                if (input.tags.length > 0) tags = [...input.tags]
            }

            let featureImageUrl: string | undefined
            if (input.featureImageUrl !== undefined) {
                const normalized = readHttpUrl(input.featureImageUrl)
                if (normalized === null) {
                    return permanentFailure(
                        'invalid_input',
                        'The Ghost feature image URL is invalid'
                    )
                }
                featureImageUrl = normalized
            }

            let customExcerpt: string | undefined
            if (input.customExcerpt !== undefined) {
                const trimmed = input.customExcerpt.trim()
                if (trimmed.length === 0 || input.customExcerpt.length > GHOST_MAX_EXCERPT_LENGTH) {
                    return permanentFailure('invalid_input', 'The Ghost post excerpt is invalid')
                }
                customExcerpt = trimmed
            }

            const post = {
                title: input.title,
                html: markdownToGhostHtml(input.bodyText),
                status,
                ...(featureImageUrl === undefined ? {} : { feature_image: featureImageUrl }),
                ...(tags === undefined ? {} : { tags: tags.map(name => ({ name })) }),
                ...(customExcerpt === undefined ? {} : { custom_excerpt: customExcerpt }),
            }
            const result = await request(
                siteUrl,
                '/ghost/api/admin/posts/?source=html',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({ posts: [post] }),
                    redirect: 'error',
                    credentials: 'omit',
                },
                input.adminApiKey,
                'publish'
            )
            if ('failure' in result) return result.failure
            const parsed = readGhostPost(result.body)
            if (parsed === null) {
                return ambiguousFailure('missing_post_id', 'Ghost returned no post identifier')
            }
            return {
                type: 'published',
                externalId: parsed.id,
                ...(parsed.url === undefined ? {} : { externalUrl: parsed.url }),
            }
        },
    }
}
