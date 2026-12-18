import {
    normalizeLemmyAccessToken,
    normalizeLemmyCommunityId,
    normalizeLemmyCommunityName,
    normalizeLemmyPostUrl,
    normalizeLemmySiteUrl,
} from './auth'
import {
    LEMMY_DEFAULT_TIMEOUT_MS,
    LEMMY_MAX_BODY_LENGTH,
    LEMMY_MAX_TITLE_LENGTH,
    type LemmyConnection,
    type LemmyFetcher,
    type LemmyOperationFailure,
    type LemmyOperationResult,
    type LemmyPublishOutcome,
    type LemmyPublisher,
    type LemmyPublisherOptions,
    type PublishLemmyPostInput,
    type VerifyLemmyConnectionInput,
} from './contract'

function operationSuccess<Value>(value: Value): LemmyOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: LemmyOperationFailure): LemmyOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<LemmyOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<LemmyOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<LemmyOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<LemmyOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<LemmyOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<LemmyOperationFailure, { readonly type: 'ambiguous' }> {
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

function readPositiveId(value: unknown): string | null {
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
    if (typeof value === 'string' && /^\d+$/u.test(value.trim())) {
        const parsed = Number(value.trim())
        return Number.isSafeInteger(parsed) && parsed > 0 ? String(parsed) : null
    }
    return null
}

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Lemmy timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: LemmyFetcher, timeoutMs: number): LemmyFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

const MAX_ERROR_SUMMARY_LENGTH = 200

function readErrorSummary(body: unknown, accessToken: string): string | null {
    if (!isRecord(body)) return null
    const raw = readNonBlank(body.error)
    if (raw === null) return null
    let withoutControls = ''
    for (const character of raw) {
        const code = character.codePointAt(0) ?? 0
        withoutControls += code < 0x20 || code === 0x7f ? ' ' : character
    }
    // The token must never surface in an error, even if an installation
    // echoes request data back in its error payload.
    const redacted =
        accessToken.length > 0
            ? withoutControls.split(accessToken).join('[redacted]')
            : withoutControls
    const cleaned = redacted.replace(/\s+/gu, ' ').trim()
    return cleaned.length > 0 ? cleaned.slice(0, MAX_ERROR_SUMMARY_LENGTH) : null
}

function readLemmyError(body: unknown): string | null {
    return isRecord(body) ? readNonBlank(body.error) : null
}

function readRetryAfterMs(response: Response): number | null {
    const header = response.headers.get('retry-after')
    if (header === null) return null
    const trimmed = header.trim()
    if (/^\d+(?:\.\d+)?$/u.test(trimmed)) {
        const seconds = Number(trimmed)
        if (Number.isFinite(seconds) && seconds >= 0) return Math.ceil(seconds) * 1_000
    }
    return null
}

const AUTHENTICATION_ERRORS = new Set(['not_logged_in', 'incorrect_login', 'missing_auth'])
const COMMUNITY_NOT_FOUND_ERRORS = new Set([
    'couldnt_find_community',
    'community_not_found',
    'could_not_find_community',
])

function authenticationFailure(): LemmyOperationFailure {
    return permanentFailure('authentication_required', 'Lemmy rejected the access token')
}

function invalidRequestFailure(body: unknown, accessToken: string): LemmyOperationFailure {
    const summary = readErrorSummary(body, accessToken)
    return permanentFailure(
        'invalid_request',
        summary === null ? 'Lemmy rejected the request' : `Lemmy rejected the request: ${summary}`
    )
}

function classifyResponse(
    response: Response,
    body: unknown,
    accessToken: string,
    context: 'read' | 'publish'
): LemmyOperationFailure {
    const error = readLemmyError(body)
    if (error !== null && AUTHENTICATION_ERRORS.has(error)) {
        return authenticationFailure()
    }
    if (error !== null && COMMUNITY_NOT_FOUND_ERRORS.has(error)) {
        return permanentFailure('not_found', 'Lemmy could not find the community')
    }
    const status = response.status
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? permanentFailure(
                  'invalid_request',
                  'Lemmy redirected the request; check the installation URL'
              )
            : retryableFailure(
                  'provider_failure',
                  'Lemmy redirected the request; check the installation URL'
              )
    }
    if (status === 401) {
        return authenticationFailure()
    }
    if (status === 403) {
        return permanentFailure('forbidden', 'Lemmy denied permission for this request')
    }
    if (status === 404) {
        return permanentFailure('not_found', 'Lemmy could not find the requested resource')
    }
    if (status === 429) {
        const retryAfterMs = readRetryAfterMs(response)
        return retryableFailure(
            'rate_limited',
            retryAfterMs === null
                ? 'Lemmy rate-limited the request; retry later'
                : `Lemmy rate-limited the request; retry after ${retryAfterMs} milliseconds`
        )
    }
    if (status === 400 || status === 413 || status === 422) {
        return invalidRequestFailure(body, accessToken)
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Lemmy did not confirm the post outcome')
            : retryableFailure('provider_failure', 'Lemmy could not verify the connection')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Lemmy did not confirm the post outcome')
        : retryableFailure('provider_failure', 'Lemmy returned an unexpected response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): LemmyOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort ? 'The Lemmy post request timed out' : 'The Lemmy post outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort ? 'The Lemmy connection request timed out' : 'Lemmy could not verify the connection'
    )
}

function readSiteUser(body: unknown): { id: string; username: string } | null {
    if (!isRecord(body) || !isRecord(body.my_user)) return null
    const localUserView = body.my_user.local_user_view
    if (!isRecord(localUserView) || !isRecord(localUserView.person)) return null
    const id = readPositiveId(localUserView.person.id)
    const username = readNonBlank(localUserView.person.name)
    if (id === null || username === null) return null
    return { id, username }
}

function readCommunity(body: unknown): { id: number; name: string } | null {
    if (!isRecord(body)) return null
    const communityView = isRecord(body.community_view) ? body.community_view : null
    const community =
        communityView !== null && isRecord(communityView.community)
            ? communityView.community
            : isRecord(body.community)
              ? body.community
              : null
    if (community === null) return null
    const id = readPositiveId(community.id)
    const name = readNonBlank(community.name)
    if (id === null || name === null) return null
    const numericId = Number(id)
    return Number.isSafeInteger(numericId) && numericId > 0 ? { id: numericId, name } : null
}

function readPostUrl(siteUrl: string, body: unknown): { id: string; url: string } | null {
    if (!isRecord(body) || !isRecord(body.post_view) || !isRecord(body.post_view.post)) return null
    const id = readPositiveId(body.post_view.post.id)
    if (id === null) return null
    return { id, url: `${siteUrl}/post/${id}` }
}

export function createLemmyPublisher(options: LemmyPublisherOptions): LemmyPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Lemmy fetcher is required')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? LEMMY_DEFAULT_TIMEOUT_MS)
    )

    async function request(
        siteUrl: string,
        path: string,
        init: RequestInit,
        accessToken: string,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: LemmyOperationFailure }> {
        try {
            const response = await fetcher(`${siteUrl}${path}`, {
                ...init,
                headers: {
                    ...init.headers,
                    authorization: `Bearer ${accessToken}`,
                    accept: 'application/json',
                    'user-agent': 'Postdot/0.1',
                },
                redirect: 'error',
                cache: 'no-store',
                credentials: 'omit',
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok) {
                return { failure: classifyResponse(response, parsed.body, accessToken, context) }
            }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    function invalidInputFailure(): LemmyOperationFailure {
        return permanentFailure(
            'invalid_input',
            'The Lemmy installation URL, access token or community is invalid'
        )
    }

    return {
        async verifyConnection(input: VerifyLemmyConnectionInput) {
            let siteUrl: string
            let accessToken: string
            let communityName: string
            try {
                siteUrl = normalizeLemmySiteUrl(input.siteUrl)
                accessToken = normalizeLemmyAccessToken(input.accessToken)
                communityName = normalizeLemmyCommunityName(input.communityName)
            } catch {
                return operationFailure(invalidInputFailure())
            }

            const site = await request(
                siteUrl,
                '/api/v3/site',
                { method: 'GET' },
                accessToken,
                'read'
            )
            if ('failure' in site) return operationFailure(site.failure)
            const user = readSiteUser(site.body)
            if (user === null) {
                // A 200 without the authenticated user means the response is
                // not a Lemmy site view (for example a reverse-proxy error
                // page), not that the token was rejected: Lemmy answers a
                // bad token with an error status.
                return operationFailure(
                    retryableFailure('invalid_response', 'Lemmy returned an invalid session')
                )
            }

            const community = await request(
                siteUrl,
                `/api/v3/community?name=${encodeURIComponent(communityName)}`,
                { method: 'GET' },
                accessToken,
                'read'
            )
            if ('failure' in community) return operationFailure(community.failure)
            const resolved = readCommunity(community.body)
            if (resolved === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Lemmy returned an invalid community')
                )
            }

            return operationSuccess({
                accountId: user.id,
                username: user.username,
                siteUrl,
                communityId: resolved.id,
                communityName: resolved.name,
            } satisfies LemmyConnection)
        },

        async publishPost(input: PublishLemmyPostInput): Promise<LemmyPublishOutcome> {
            let siteUrl: string
            let accessToken: string
            let communityId: number
            let url: string | undefined
            try {
                siteUrl = normalizeLemmySiteUrl(input.siteUrl)
                accessToken = normalizeLemmyAccessToken(input.accessToken)
                communityId = normalizeLemmyCommunityId(input.communityId)
                url = input.url === undefined ? undefined : normalizeLemmyPostUrl(input.url)
            } catch {
                return invalidInputFailure()
            }
            if (
                typeof input.title !== 'string' ||
                input.title.trim().length === 0 ||
                input.title.length > LEMMY_MAX_TITLE_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Lemmy post title is invalid')
            }
            if (
                typeof input.bodyText !== 'string' ||
                input.bodyText.trim().length === 0 ||
                input.bodyText.length > LEMMY_MAX_BODY_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Lemmy post body is invalid')
            }

            const result = await request(
                siteUrl,
                '/api/v3/post',
                {
                    method: 'POST',
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify({
                        community_id: communityId,
                        name: input.title,
                        body: input.bodyText,
                        ...(url === undefined ? {} : { url }),
                        ...(input.nsfw === undefined ? {} : { nsfw: input.nsfw }),
                    }),
                },
                accessToken,
                'publish'
            )
            if ('failure' in result) return result.failure
            const post = readPostUrl(siteUrl, result.body)
            if (post === null) {
                if (!isRecord(result.body)) {
                    return ambiguousFailure('unexpected_response', 'Lemmy did not confirm the post')
                }
                return ambiguousFailure('missing_post_id', 'Lemmy returned no post identifier')
            }
            return { type: 'published', externalId: post.id, externalUrl: post.url }
        },
    }
}

export function verifyLemmyConnection(
    input: VerifyLemmyConnectionInput & {
        readonly fetcher: LemmyFetcher
        readonly timeoutMs?: number
    }
): Promise<LemmyOperationResult<LemmyConnection>> {
    const { fetcher, timeoutMs, ...rest } = input
    return createLemmyPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyConnection(rest)
}

export function publishLemmyPost(
    input: PublishLemmyPostInput & {
        readonly fetcher: LemmyFetcher
        readonly timeoutMs?: number
    }
): Promise<LemmyPublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createLemmyPublisher({
        fetcher,
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishPost(rest)
}
