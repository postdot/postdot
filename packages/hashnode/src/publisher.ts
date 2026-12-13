import {
    HASHNODE_API_URL,
    HASHNODE_DEFAULT_TIMEOUT_MS,
    HASHNODE_MAX_BODY_LENGTH,
    HASHNODE_MAX_ORIGINAL_URL_LENGTH,
    HASHNODE_MAX_SUBTITLE_LENGTH,
    HASHNODE_MAX_TAGS,
    HASHNODE_MAX_TITLE_LENGTH,
    type HashnodeFetcher,
    type HashnodeOperationFailure,
    type HashnodeOperationResult,
    type HashnodePublisher,
    type HashnodePublisherOptions,
    type HashnodePublishOutcome,
    type HashnodePublicationInfo,
    type PublishHashnodePostInput,
} from './contract'
import {
    normalizeHashnodeAccessToken,
    normalizeHashnodePublicationHost,
    slugifyHashnodeTag,
} from './host'
import { isHashnodeTagValid, normalizeHashnodeHttpUrl } from './profile'

const VERIFY_PUBLICATION_QUERY = `query VerifyPublication($host: String!) {
  publication(host: $host) {
    id
    title
    url
  }
  me {
    id
    username
    name
  }
}`

const PUBLISH_POST_MUTATION = `mutation PublishPost($input: PublishPostInput!) {
  publishPost(input: $input) {
    post {
      id
      url
    }
  }
}`

function operationSuccess<Value>(value: Value): HashnodeOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: HashnodeOperationFailure): HashnodeOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<HashnodeOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<HashnodeOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<HashnodeOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<HashnodeOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<HashnodeOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<HashnodeOperationFailure, { readonly type: 'ambiguous' }> {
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
        throw new TypeError('Hashnode timeoutMs must be a positive safe integer')
    }
    return value
}

function normalizeEndpointUrl(value: string): string {
    const url = new URL(value)
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        throw new TypeError('Hashnode endpoint URL must use HTTP or HTTPS')
    }
    if (url.username.length > 0 || url.password.length > 0) {
        throw new TypeError('Hashnode endpoint URL must not contain credentials')
    }
    return url.toString().replace(/\/+$/, '')
}

function withTimeout(fetcher: HashnodeFetcher, timeoutMs: number): HashnodeFetcher {
    return async (input, init) => {
        if (init?.signal) return fetcher(input, init)
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        try {
            return await fetcher(input, { ...init, signal: controller.signal })
        } finally {
            clearTimeout(timer)
        }
    }
}

function classifyResponse(
    response: Response,
    context: 'read' | 'publish'
): HashnodeOperationFailure {
    if (response.status >= 300 && response.status < 400) {
        return permanentFailure(
            'invalid_request',
            'Hashnode redirected the request; check the endpoint URL'
        )
    }
    if (response.status === 401) {
        return permanentFailure(
            'authentication_required',
            'Hashnode rejected the Personal Access Token'
        )
    }
    if (response.status === 403) {
        return permanentFailure(
            'forbidden',
            'Hashnode rejected the Personal Access Token permissions'
        )
    }
    if (response.status === 429) {
        return retryableFailure('rate_limited', 'Hashnode rate-limited the request')
    }
    if (response.status >= 400 && response.status < 500) {
        return permanentFailure('invalid_request', 'Hashnode rejected the request')
    }
    if (response.status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Hashnode did not confirm the post outcome')
            : retryableFailure('provider_failure', 'Hashnode could not verify the publication')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Hashnode did not confirm the post outcome')
        : retryableFailure('provider_failure', 'Hashnode returned an unexpected response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): HashnodeOperationFailure {
    const isAbort = error instanceof DOMException && error.name === 'AbortError'
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort ? 'The Hashnode post request timed out' : 'The Hashnode post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort
            ? 'The Hashnode publication request timed out'
            : 'Hashnode could not verify the publication'
    )
}

function classifyGraphqlErrors(body: unknown): HashnodeOperationFailure | null {
    if (!isRecord(body) || !Array.isArray(body.errors) || body.errors.length === 0) return null
    const messages = body.errors
        .map(entry => (isRecord(entry) ? readNonBlank(entry.message) : null))
        .filter((message): message is string => message !== null)
        .join(' ')
        .toLowerCase()
    if (/unauthorized|unauthenticated|invalid token|access token|authentication/.test(messages)) {
        return permanentFailure(
            'authentication_required',
            'Hashnode rejected the Personal Access Token'
        )
    }
    if (/forbidden|permission|not a member|not authorized/.test(messages)) {
        return permanentFailure(
            'forbidden',
            'Hashnode rejected the Personal Access Token permissions'
        )
    }
    if (/rate.?limit|too many/.test(messages)) {
        return retryableFailure('rate_limited', 'Hashnode rate-limited the request')
    }
    return permanentFailure('invalid_request', 'Hashnode rejected the request')
}

function readPublicationInfo(
    body: unknown,
    publicationHost: string
): HashnodePublicationInfo | null {
    if (!isRecord(body) || !isRecord(body.data)) return null
    const publication = body.data.publication
    const me = body.data.me
    if (!isRecord(publication) || !isRecord(me)) return null
    const publicationId = readNonBlank(publication.id)
    const title = readNonBlank(publication.title)
    const url = readHttpUrl(publication.url)
    const userId = readNonBlank(me.id)
    const username = readNonBlank(me.username)
    const name = readNonBlank(me.name) ?? username
    if (
        publicationId === null ||
        title === null ||
        url === null ||
        userId === null ||
        username === null ||
        name === null
    ) {
        return null
    }
    return { publicationId, publicationHost, title, url, username, name }
}

function readPublishedPost(body: unknown): { readonly id: string; readonly url?: string } | null {
    if (!isRecord(body) || !isRecord(body.data)) return null
    const publishPost = body.data.publishPost
    if (!isRecord(publishPost) || !isRecord(publishPost.post)) return null
    const id = readNonBlank(publishPost.post.id)
    if (id === null) return null
    const url = readHttpUrl(publishPost.post.url)
    return url === null ? { id } : { id, url }
}

export function createHashnodePublisher(options: HashnodePublisherOptions): HashnodePublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Hashnode publisher requires a fetcher')
    }
    const endpointUrl = normalizeEndpointUrl(options.endpointUrl ?? HASHNODE_API_URL)
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? HASHNODE_DEFAULT_TIMEOUT_MS)
    )

    async function request(
        payload: Readonly<Record<string, unknown>>,
        accessToken: string,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: HashnodeOperationFailure }> {
        try {
            const response = await fetcher(endpointUrl, {
                method: 'POST',
                headers: {
                    'content-type': 'application/json',
                    accept: 'application/json',
                    authorization: accessToken,
                    'user-agent': 'Postdot/0.1',
                },
                body: JSON.stringify(payload),
                redirect: 'error',
                credentials: 'omit',
                cache: 'no-store',
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok) return { failure: classifyResponse(response, context) }
            const graphqlFailure = classifyGraphqlErrors(parsed.body)
            if (graphqlFailure !== null) return { failure: graphqlFailure }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    return {
        async verifyPublication(input) {
            let publicationHost: string
            let accessToken: string
            try {
                publicationHost = normalizeHashnodePublicationHost(input.publicationHost)
                accessToken = normalizeHashnodeAccessToken(input.accessToken)
            } catch {
                return operationFailure(
                    permanentFailure(
                        'invalid_input',
                        'The Hashnode publication host or token is invalid'
                    )
                )
            }
            const result = await request(
                { query: VERIFY_PUBLICATION_QUERY, variables: { host: publicationHost } },
                accessToken,
                'read'
            )
            if ('failure' in result) return operationFailure(result.failure)
            const publication = readPublicationInfo(result.body, publicationHost)
            return publication === null
                ? operationFailure(
                      retryableFailure(
                          'provider_failure',
                          'Hashnode returned an invalid publication'
                      )
                  )
                : operationSuccess(publication)
        },

        async publishPost(input: PublishHashnodePostInput): Promise<HashnodePublishOutcome> {
            let accessToken: string
            try {
                accessToken = normalizeHashnodeAccessToken(input.accessToken)
            } catch {
                return permanentFailure(
                    'invalid_input',
                    'The Hashnode Personal Access Token is invalid'
                )
            }
            const publicationId = readNonBlank(input.publicationId)
            if (publicationId === null || /\s/.test(publicationId)) {
                return permanentFailure('invalid_input', 'The Hashnode publication ID is invalid')
            }
            if (input.title.trim().length === 0 || input.title.length > HASHNODE_MAX_TITLE_LENGTH) {
                return permanentFailure('invalid_input', 'The Hashnode post title is invalid')
            }
            if (
                input.contentMarkdown.trim().length === 0 ||
                input.contentMarkdown.length > HASHNODE_MAX_BODY_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Hashnode post body is invalid')
            }

            let subtitle: string | undefined
            if (input.subtitle !== undefined) {
                const trimmed = input.subtitle.trim()
                if (trimmed.length === 0 || input.subtitle.length > HASHNODE_MAX_SUBTITLE_LENGTH) {
                    return permanentFailure(
                        'invalid_input',
                        'The Hashnode post subtitle is invalid'
                    )
                }
                subtitle = trimmed
            }

            let tags: readonly { readonly name: string; readonly slug: string }[] | undefined
            if (input.tags !== undefined) {
                if (input.tags.length > HASHNODE_MAX_TAGS) {
                    return permanentFailure(
                        'invalid_input',
                        `Hashnode posts support at most ${HASHNODE_MAX_TAGS} tags`
                    )
                }
                const seenTags = new Set<string>()
                const mapped: { name: string; slug: string }[] = []
                for (const tag of input.tags) {
                    if (!isHashnodeTagValid(tag)) {
                        return permanentFailure('invalid_input', 'The Hashnode post tag is invalid')
                    }
                    const name = tag.trim()
                    const slug = slugifyHashnodeTag(name)
                    if (slug === null) {
                        return permanentFailure('invalid_input', 'The Hashnode post tag is invalid')
                    }
                    const normalizedTag = name.toLowerCase()
                    if (seenTags.has(normalizedTag)) {
                        return permanentFailure(
                            'invalid_input',
                            'Hashnode post tags must be unique'
                        )
                    }
                    seenTags.add(normalizedTag)
                    mapped.push({ name, slug })
                }
                if (mapped.length > 0) tags = mapped
            }

            let originalArticleUrl: string | undefined
            if (input.originalArticleUrl !== undefined) {
                const normalized = normalizeHashnodeHttpUrl(input.originalArticleUrl)
                if (
                    normalized === null ||
                    input.originalArticleUrl.length > HASHNODE_MAX_ORIGINAL_URL_LENGTH
                ) {
                    return permanentFailure(
                        'invalid_input',
                        'The Hashnode original article URL is invalid'
                    )
                }
                originalArticleUrl = normalized
            }

            let coverImageUrl: string | undefined
            if (input.coverImageUrl !== undefined) {
                const normalized = readHttpUrl(input.coverImageUrl)
                if (normalized === null) {
                    return permanentFailure(
                        'invalid_input',
                        'The Hashnode cover image URL is invalid'
                    )
                }
                coverImageUrl = normalized
            }

            const result = await request(
                {
                    query: PUBLISH_POST_MUTATION,
                    variables: {
                        input: {
                            title: input.title,
                            ...(subtitle === undefined ? {} : { subtitle }),
                            contentMarkdown: input.contentMarkdown,
                            publicationId,
                            ...(tags === undefined ? {} : { tags }),
                            ...(originalArticleUrl === undefined
                                ? {}
                                : { originalArticleURL: originalArticleUrl }),
                            ...(coverImageUrl === undefined ? {} : { coverImage: coverImageUrl }),
                        },
                    },
                },
                accessToken,
                'publish'
            )
            if ('failure' in result) return result.failure
            const parsed = readPublishedPost(result.body)
            if (parsed === null) {
                return ambiguousFailure('missing_post_id', 'Hashnode returned no post identifier')
            }
            return {
                type: 'published',
                externalId: parsed.id,
                ...(parsed.url === undefined ? {} : { externalUrl: parsed.url }),
            }
        },
    }
}
