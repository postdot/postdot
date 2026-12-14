import {
    normalizeMediumAccessToken,
    normalizeMediumApiBaseUrl,
    normalizeMediumCanonicalUrl,
    normalizeMediumId,
    normalizeMediumPostUrl,
} from './auth'
import {
    MEDIUM_API_BASE_URL,
    MEDIUM_DEFAULT_TIMEOUT_MS,
    MEDIUM_MAX_CONTENT_LENGTH,
    MEDIUM_MAX_RESPONSE_BYTES,
    MEDIUM_MAX_TAGS,
    MEDIUM_MAX_TITLE_LENGTH,
    MEDIUM_USER_AGENT,
    type MediumConnection,
    type MediumFetcher,
    type MediumOperationFailure,
    type MediumOperationResult,
    type MediumPublication,
    type MediumPublishOutcome,
    type MediumPublishStatus,
    type MediumPublisher,
    type MediumPublisherOptions,
    type MediumUser,
    type PublishMediumPostInput,
    type VerifyMediumConnectionInput,
} from './contract'
import { isMediumPublishStatus, isMediumTagValid } from './profile'

function operationSuccess<Value>(value: Value): MediumOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: MediumOperationFailure): MediumOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<MediumOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<MediumOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<MediumOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<MediumOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<MediumOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<MediumOperationFailure, { readonly type: 'ambiguous' }> {
    return { type: 'ambiguous', code, errorMessage }
}

interface JsonResponse {
    readonly response: Response
    readonly body: unknown
    readonly oversized: boolean
}

async function readJsonResponse(response: Response): Promise<JsonResponse> {
    const text = await response.text().catch(() => null)
    if (text === null) return { response, body: null, oversized: false }
    if (text.length > MEDIUM_MAX_RESPONSE_BYTES) {
        return { response, body: null, oversized: true }
    }
    try {
        return { response, body: JSON.parse(text) as unknown, oversized: false }
    } catch {
        return { response, body: null, oversized: false }
    }
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function readNonBlank(value: unknown): string | null {
    return typeof value === 'string' && value.trim().length > 0 ? value.trim() : null
}

const MAX_ERROR_SUMMARY_LENGTH = 200

function sanitizeErrorSummary(value: string, secret: string | null): string {
    let withoutControls = ''
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        withoutControls += code < 0x20 || code === 0x7f ? ' ' : character
    }
    let cleaned = withoutControls.replace(/\s+/gu, ' ').trim()
    if (secret !== null && secret.length > 0) {
        cleaned = cleaned.split(secret).join('[redacted]')
    }
    return cleaned.slice(0, MAX_ERROR_SUMMARY_LENGTH)
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Medium timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: MediumFetcher, timeoutMs: number): MediumFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

function readRetryAfter(response: Response): string | null {
    const value = response.headers.get('retry-after')
    if (value === null) return null
    const trimmed = value.trim()
    return /^\d+$/u.test(trimmed) ? trimmed : null
}

function rateLimitedFailure(response: Response): MediumOperationFailure {
    const retryAfter = readRetryAfter(response)
    return retryableFailure(
        'rate_limited',
        retryAfter === null
            ? 'Medium rate-limited the request; retry later'
            : `Medium rate-limited the request; retry after ${retryAfter} seconds`
    )
}

type RequestStage = 'account' | 'publications' | 'publish'

interface MediumErrorEntry {
    readonly message: string | null
    readonly code: number | null
}

function readMediumErrors(body: unknown): readonly MediumErrorEntry[] | null {
    if (!isRecord(body) || !Array.isArray(body.errors)) return null
    const entries: MediumErrorEntry[] = []
    for (const entry of body.errors) {
        if (!isRecord(entry)) continue
        entries.push({
            message: typeof entry.message === 'string' ? entry.message : null,
            code: typeof entry.code === 'number' ? entry.code : null,
        })
    }
    return entries
}

function classifyResponse(input: {
    readonly response: Response
    readonly oversized: boolean
    readonly stage: RequestStage
}): MediumOperationFailure {
    const { response, oversized, stage } = input
    const context = stage === 'publish' ? 'publish' : 'read'
    if (oversized) {
        return context === 'publish'
            ? ambiguousFailure('unexpected_response', 'Medium did not confirm the post outcome')
            : retryableFailure('invalid_response', 'Medium returned an oversized response')
    }
    const status = response.status
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? permanentFailure(
                  'invalid_request',
                  'Medium redirected the request; check the API base URL'
              )
            : retryableFailure(
                  'provider_failure',
                  'Medium redirected the request; check the API base URL'
              )
    }
    if (status === 401) {
        return permanentFailure(
            'authentication_required',
            'Medium rejected the access token; reconnect the channel'
        )
    }
    if (status === 403) {
        return permanentFailure(
            'forbidden',
            stage === 'publications'
                ? 'Medium denied access to that publication; the account may not publish there'
                : 'Medium denied permission for this request'
        )
    }
    if (status === 429) {
        return rateLimitedFailure(response)
    }
    if (status === 404) {
        if (stage === 'publications') {
            return permanentFailure(
                'invalid_content',
                'Medium could not find that publication for this account'
            )
        }
        return context === 'publish'
            ? permanentFailure('invalid_content', 'Medium could not find the requested resource')
            : retryableFailure('provider_failure', 'Medium could not verify the connection')
    }
    if (status === 400 || status === 413 || status === 422) {
        return permanentFailure(
            context === 'publish' ? 'invalid_content' : 'invalid_request',
            'Medium rejected the request'
        )
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Medium did not confirm the post outcome')
            : retryableFailure('provider_failure', 'Medium could not verify the connection')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Medium did not confirm the post outcome')
        : retryableFailure('provider_failure', 'Medium returned an unexpected response')
}

function classifyException(error: unknown, stage: RequestStage): MediumOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (stage === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort ? 'The Medium post request timed out' : 'The Medium post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort
            ? 'The Medium connection request timed out'
            : 'Medium could not verify the connection'
    )
}

function classifyMediumErrors(
    entries: readonly MediumErrorEntry[],
    stage: RequestStage,
    secret: string | null
): MediumOperationFailure {
    const context = stage === 'publish' ? 'publish' : 'read'
    const summary = (entry: MediumErrorEntry): string => {
        if (entry.message === null) return ''
        const cleaned = sanitizeErrorSummary(entry.message, secret)
        return cleaned.length > 0 ? `: ${cleaned}` : ''
    }
    const messages = entries
        .map(entry => (entry.message === null ? '' : entry.message.toLowerCase()))
        .join(' ')
    if (/rate.?limit|too many requests|throttled/.test(messages)) {
        const first = entries.find(entry => entry.message !== null)
        return retryableFailure(
            'rate_limited',
            `Medium rate-limited the request; retry later${first === undefined ? '' : summary(first)}`
        )
    }
    if (
        /unauthorized|invalid token|access token|authentication|not authorized.*token/.test(
            messages
        )
    ) {
        return permanentFailure(
            'authentication_required',
            'Medium rejected the access token; reconnect the channel'
        )
    }
    if (
        /forbidden|permission|not.*(member| contributor|author)|cannot publish|not allowed/.test(
            messages
        )
    ) {
        return permanentFailure(
            'forbidden',
            `Medium denied permission for this request${summary(entries[0]!)}`
        )
    }
    if (/not found|does not exist|no such/.test(messages)) {
        return permanentFailure(
            context === 'publish' || stage === 'publications'
                ? 'invalid_content'
                : 'invalid_request',
            `Medium could not find the requested resource${summary(entries[0]!)}`
        )
    }
    const first = entries[0]!
    return permanentFailure(
        context === 'publish' ? 'invalid_content' : 'invalid_request',
        `Medium rejected the request${summary(first)}`
    )
}

function readDataRecord(body: unknown): Record<string, unknown> | null {
    if (!isRecord(body) || !isRecord(body.data)) return null
    return body.data
}

function readMediumUser(body: unknown): MediumUser | null {
    const data = readDataRecord(body)
    if (data === null) return null
    const id = readNonBlank(data.id)
    const username = readNonBlank(data.username)
    if (id === null || username === null) return null
    const name = readNonBlank(data.name) ?? username
    const url = typeof data.url === 'string' ? normalizeMediumPostUrl(data.url) : null
    return { id, username, name, url }
}

function readMediumPublications(body: unknown): readonly MediumPublication[] | null {
    if (!isRecord(body) || !Array.isArray(body.data)) return null
    const publications: MediumPublication[] = []
    for (const entry of body.data) {
        if (!isRecord(entry)) return null
        const id = readNonBlank(entry.id)
        const name = readNonBlank(entry.name)
        if (id === null || name === null) return null
        publications.push({
            id,
            name,
            url: typeof entry.url === 'string' ? normalizeMediumPostUrl(entry.url) : null,
        })
    }
    return publications
}

function readPublishedPost(body: unknown): { id: string; url: string | null } | null {
    const data = readDataRecord(body)
    if (data === null) return null
    const id = readNonBlank(data.id)
    if (id === null) return null
    const rawUrl = readNonBlank(data.url)
    const url = rawUrl === null ? null : normalizeMediumPostUrl(rawUrl)
    return { id, url }
}

export function createMediumPublisher(options: MediumPublisherOptions): MediumPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Medium fetcher is required')
    }
    let apiBaseUrl: string
    try {
        apiBaseUrl = normalizeMediumApiBaseUrl(options.apiBaseUrl ?? MEDIUM_API_BASE_URL)
    } catch {
        throw new TypeError('Medium API base URL is invalid')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? MEDIUM_DEFAULT_TIMEOUT_MS)
    )

    async function request(
        path: string,
        init: RequestInit,
        accessToken: string,
        stage: RequestStage
    ): Promise<JsonResponse | { readonly failure: MediumOperationFailure }> {
        try {
            const response = await fetcher(`${apiBaseUrl}${path}`, {
                ...init,
                headers: {
                    ...init.headers,
                    authorization: `Bearer ${accessToken}`,
                    accept: 'application/json',
                    'user-agent': MEDIUM_USER_AGENT,
                },
                redirect: 'error',
                cache: 'no-store',
                credentials: 'omit',
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok) {
                const errors = readMediumErrors(parsed.body)
                if (errors !== null && errors.length > 0 && response.status < 500) {
                    return { failure: classifyMediumErrors(errors, stage, accessToken) }
                }
                return {
                    failure: classifyResponse({
                        response,
                        oversized: parsed.oversized,
                        stage,
                    }),
                }
            }
            if (parsed.oversized && stage !== 'publish') {
                return {
                    failure: classifyResponse({ response, oversized: true, stage }),
                }
            }
            const errors = readMediumErrors(parsed.body)
            if (errors !== null && errors.length > 0) {
                return { failure: classifyMediumErrors(errors, stage, accessToken) }
            }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, stage) }
        }
    }

    function normalizeToken(value: string): string | null {
        try {
            return normalizeMediumAccessToken(value)
        } catch {
            return null
        }
    }

    return {
        async verifyConnection(input: VerifyMediumConnectionInput) {
            const accessToken = normalizeToken(input.accessToken)
            if (accessToken === null) {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Medium access token is invalid')
                )
            }
            let publicationId: string | null = null
            if (input.publicationId !== undefined) {
                try {
                    publicationId = normalizeMediumId(input.publicationId)
                } catch {
                    return operationFailure(
                        permanentFailure('invalid_input', 'The Medium publication ID is invalid')
                    )
                }
            }

            const me = await request('/me', { method: 'GET' }, accessToken, 'account')
            if ('failure' in me) return operationFailure(me.failure)
            const user = readMediumUser(me.body)
            if (user === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Medium returned an invalid account')
                )
            }

            if (publicationId === null) {
                return operationSuccess({
                    accountId: user.id,
                    username: user.username,
                    name: user.name,
                    url: user.url,
                    publicationId: null,
                    publicationName: null,
                    publicationUrl: null,
                } satisfies MediumConnection)
            }

            const publications = await request(
                `/users/${encodeURIComponent(user.id)}/publications`,
                { method: 'GET' },
                accessToken,
                'publications'
            )
            if ('failure' in publications) return operationFailure(publications.failure)
            const list = readMediumPublications(publications.body)
            if (list === null) {
                return operationFailure(
                    retryableFailure(
                        'invalid_response',
                        'Medium returned an invalid publication list'
                    )
                )
            }
            const publication = list.find(entry => entry.id === publicationId)
            if (publication === undefined) {
                return operationFailure(
                    permanentFailure(
                        'forbidden',
                        'That Medium publication does not belong to the connected account'
                    )
                )
            }
            return operationSuccess({
                accountId: user.id,
                username: user.username,
                name: user.name,
                url: user.url,
                publicationId: publication.id,
                publicationName: publication.name,
                publicationUrl: publication.url,
            } satisfies MediumConnection)
        },

        async publishPost(input: PublishMediumPostInput): Promise<MediumPublishOutcome> {
            const accessToken = normalizeToken(input.accessToken)
            if (accessToken === null) {
                return permanentFailure('invalid_input', 'The Medium access token is invalid')
            }
            let authorId: string
            try {
                authorId = normalizeMediumId(input.authorId)
            } catch {
                return permanentFailure('invalid_input', 'The Medium author ID is invalid')
            }
            let publicationId: string | undefined
            if (input.publicationId !== undefined) {
                try {
                    publicationId = normalizeMediumId(input.publicationId)
                } catch {
                    return permanentFailure('invalid_input', 'The Medium publication ID is invalid')
                }
            }
            if (
                typeof input.title !== 'string' ||
                input.title.trim().length === 0 ||
                input.title.length > MEDIUM_MAX_TITLE_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Medium post title is invalid')
            }
            if (
                typeof input.content !== 'string' ||
                input.content.trim().length === 0 ||
                input.content.length > MEDIUM_MAX_CONTENT_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Medium post content is invalid')
            }
            let tags: readonly string[] | undefined
            if (input.tags !== undefined) {
                if (input.tags.length > MEDIUM_MAX_TAGS) {
                    return permanentFailure(
                        'invalid_input',
                        `Medium posts support at most ${MEDIUM_MAX_TAGS} tags`
                    )
                }
                const seen = new Set<string>()
                const mapped: string[] = []
                for (const tag of input.tags) {
                    if (!isMediumTagValid(tag)) {
                        return permanentFailure('invalid_input', 'The Medium post tag is invalid')
                    }
                    const normalized = tag.trim().toLowerCase()
                    if (seen.has(normalized)) {
                        return permanentFailure('invalid_input', 'Medium post tags must be unique')
                    }
                    seen.add(normalized)
                    mapped.push(tag.trim())
                }
                if (mapped.length > 0) tags = mapped
            }
            let canonicalUrl: string | undefined
            if (input.canonicalUrl !== undefined) {
                try {
                    canonicalUrl = normalizeMediumCanonicalUrl(input.canonicalUrl)
                } catch {
                    return permanentFailure('invalid_input', 'The Medium canonical URL is invalid')
                }
            }
            let publishStatus: MediumPublishStatus | undefined
            if (input.publishStatus !== undefined) {
                if (!isMediumPublishStatus(input.publishStatus)) {
                    return permanentFailure('invalid_input', 'The Medium publish status is invalid')
                }
                publishStatus = input.publishStatus
            }
            if (input.notifyFollowers !== undefined && typeof input.notifyFollowers !== 'boolean') {
                return permanentFailure(
                    'invalid_input',
                    'The Medium notify followers option is invalid'
                )
            }
            const path =
                publicationId === undefined
                    ? `/users/${encodeURIComponent(authorId)}/posts`
                    : `/publications/${encodeURIComponent(publicationId)}/posts`
            const result = await request(
                path,
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        title: input.title,
                        contentFormat: 'markdown',
                        content: input.content,
                        ...(tags === undefined ? {} : { tags }),
                        ...(canonicalUrl === undefined ? {} : { canonicalUrl }),
                        ...(publishStatus === undefined ? {} : { publishStatus }),
                        ...(input.notifyFollowers === undefined
                            ? {}
                            : { notifyFollowers: input.notifyFollowers }),
                    }),
                },
                accessToken,
                'publish'
            )
            if ('failure' in result) return result.failure
            if (result.oversized) {
                return ambiguousFailure(
                    'unexpected_response',
                    'Medium did not confirm the post outcome'
                )
            }
            const published = readPublishedPost(result.body)
            if (published === null) {
                if (!isRecord(result.body)) {
                    return ambiguousFailure(
                        'unexpected_response',
                        'Medium did not confirm the post'
                    )
                }
                return ambiguousFailure('missing_post_id', 'Medium returned no post identifier')
            }
            return {
                type: 'published',
                externalId: published.id,
                ...(published.url === null ? {} : { externalUrl: published.url }),
            }
        },
    }
}

export function verifyMediumConnection(
    input: VerifyMediumConnectionInput & {
        readonly fetcher: MediumFetcher
        readonly timeoutMs?: number
    }
): Promise<MediumOperationResult<MediumConnection>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createMediumPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyConnection(rest)
}

export function publishMediumPost(
    input: PublishMediumPostInput & {
        readonly fetcher: MediumFetcher
        readonly timeoutMs?: number
    }
): Promise<MediumPublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createMediumPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishPost(rest)
}
