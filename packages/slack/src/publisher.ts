import {
    normalizeSlackApiBaseUrl,
    normalizeSlackBotToken,
    normalizeSlackChannelId,
    normalizeSlackTeamUrl,
} from './auth'
import {
    SLACK_API_BASE_URL,
    SLACK_DEFAULT_TIMEOUT_MS,
    SLACK_MAX_TEXT_LENGTH,
    type PublishSlackMessageInput,
    type SlackConnection,
    type SlackFetcher,
    type SlackOperationFailure,
    type SlackOperationResult,
    type SlackPublishOutcome,
    type SlackPublisher,
    type SlackPublisherOptions,
    type VerifySlackConnectionInput,
} from './contract'

function operationSuccess<Value>(value: Value): SlackOperationResult<Value> {
    return { kind: 'success', value }
}

function operationFailure(outcome: SlackOperationFailure): SlackOperationResult<never> {
    return { kind: 'failure', outcome }
}

function retryableFailure(
    code: Extract<SlackOperationFailure, { readonly type: 'retryable_failure' }>['code'],
    errorMessage: string
): Extract<SlackOperationFailure, { readonly type: 'retryable_failure' }> {
    return { type: 'retryable_failure', effectOccurred: false, code, errorMessage }
}

function permanentFailure(
    code: Extract<SlackOperationFailure, { readonly type: 'permanent_failure' }>['code'],
    errorMessage: string
): Extract<SlackOperationFailure, { readonly type: 'permanent_failure' }> {
    return { type: 'permanent_failure', effectOccurred: false, code, errorMessage }
}

function ambiguousFailure(
    code: Extract<SlackOperationFailure, { readonly type: 'ambiguous' }>['code'],
    errorMessage: string
): Extract<SlackOperationFailure, { readonly type: 'ambiguous' }> {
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

function normalizeTimeout(value: number): number {
    if (!Number.isSafeInteger(value) || value <= 0) {
        throw new TypeError('Slack timeoutMs must be a positive safe integer')
    }
    return value
}

function withTimeout(fetcher: SlackFetcher, timeoutMs: number): SlackFetcher {
    return async (input, init) => {
        const timeoutSignal = AbortSignal.timeout(timeoutMs)
        const signal = init?.signal ? AbortSignal.any([init.signal, timeoutSignal]) : timeoutSignal
        return fetcher(input, { ...init, signal })
    }
}

const AUTHENTICATION_ERRORS = new Set([
    'invalid_auth',
    'token_revoked',
    'token_expired',
    'account_inactive',
    'not_authed',
])

const FORBIDDEN_ERRORS = new Set([
    'missing_scope',
    'not_in_channel',
    'restricted_action',
    'cant_post_in_channel',
    'no_permission',
    'ekm_access_denied',
    'app_access_restricted',
    'access_denied',
    'channel_is_limited_access',
])

const TRANSIENT_ERRORS = new Set([
    'internal_error',
    'fatal_error',
    'service_unavailable',
    'request_timeout',
])

const INVALID_REQUEST_ERRORS = new Set([
    'channel_not_found',
    'is_archived',
    'channel_archived',
    'msg_too_long',
    'no_text',
    'invalid_arguments',
])

interface SlackErrorInfo {
    readonly error: string
    readonly needed: string | null
}

const SLACK_SCOPE_PATTERN = /^[a-z0-9:._-]+$/u

function readSlackError(body: unknown): SlackErrorInfo | null {
    if (!isRecord(body) || body.ok !== false) return null
    const error = readNonBlank(body.error)
    if (error === null) return null
    const rawNeeded = body.needed
    const needed =
        typeof rawNeeded === 'string' &&
        rawNeeded.length > 0 &&
        rawNeeded.length <= 64 &&
        SLACK_SCOPE_PATTERN.test(rawNeeded)
            ? rawNeeded
            : null
    return { error, needed }
}

function readRetryAfter(response: Response): string | null {
    const value = response.headers.get('retry-after')
    if (value === null) return null
    const trimmed = value.trim()
    return /^\d+$/u.test(trimmed) ? trimmed : null
}

function rateLimitedFailure(response: Response): SlackOperationFailure {
    const retryAfter = readRetryAfter(response)
    return retryableFailure(
        'rate_limited',
        retryAfter === null
            ? 'Slack rate-limited the request; retry later'
            : `Slack rate-limited the request; retry after ${retryAfter} seconds`
    )
}

function classifySlackError(
    error: string,
    context: 'read' | 'publish',
    needed: string | null
): SlackOperationFailure {
    if (AUTHENTICATION_ERRORS.has(error)) {
        return permanentFailure('authentication_required', 'Slack rejected the bot token')
    }
    if (error === 'missing_scope') {
        return permanentFailure(
            'forbidden',
            needed === null
                ? 'Slack denied permission for this request. Grant the bot the chat:write scope and the channel read scope for this channel kind: channels:read, groups:read for private channels, or im:read for direct messages'
                : `The Slack bot token is missing the required "${needed}" scope.`
        )
    }
    if (error === 'not_in_channel') {
        return permanentFailure(
            'forbidden',
            'The Slack bot is not a member of this channel. Invite it with /invite @bot'
        )
    }
    if (FORBIDDEN_ERRORS.has(error)) {
        return permanentFailure(
            'forbidden',
            'Slack denied permission for this request. Grant the bot the chat:write and channels:read scopes, and invite it to the channel with /invite @bot'
        )
    }
    if (error === 'is_archived' || error === 'channel_archived') {
        return permanentFailure('invalid_request', 'The Slack channel is archived')
    }
    if (error === 'channel_not_found') {
        return permanentFailure('invalid_request', 'The Slack channel was not found')
    }
    if (INVALID_REQUEST_ERRORS.has(error)) {
        return permanentFailure('invalid_request', 'Slack rejected the request')
    }
    if (error === 'ratelimited') {
        return retryableFailure('rate_limited', 'Slack rate-limited the request; retry later')
    }
    if (TRANSIENT_ERRORS.has(error)) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Slack did not confirm the message outcome')
            : retryableFailure('provider_failure', 'Slack could not verify the connection')
    }
    return permanentFailure('invalid_request', 'Slack rejected the request')
}

function classifyResponse(
    response: Response,
    body: unknown,
    context: 'read' | 'publish'
): SlackOperationFailure {
    const slackError = readSlackError(body)
    if (slackError !== null) {
        if (slackError.error === 'ratelimited' && response.status === 429) {
            return rateLimitedFailure(response)
        }
        if (slackError.error === 'ratelimited') {
            const retryAfter = readRetryAfter(response)
            return retryableFailure(
                'rate_limited',
                retryAfter === null
                    ? 'Slack rate-limited the request; retry later'
                    : `Slack rate-limited the request; retry after ${retryAfter} seconds`
            )
        }
        return classifySlackError(slackError.error, context, slackError.needed)
    }
    const status = response.status
    if (status >= 300 && status < 400) {
        return context === 'publish'
            ? permanentFailure(
                  'invalid_request',
                  'Slack redirected the request; check the API base URL'
              )
            : retryableFailure(
                  'provider_failure',
                  'Slack redirected the request; check the API base URL'
              )
    }
    if (status === 401) {
        return permanentFailure('authentication_required', 'Slack rejected the bot token')
    }
    if (status === 403) {
        return permanentFailure(
            'forbidden',
            'Slack denied permission for this request. Grant the bot the chat:write and channels:read scopes, and invite it to the channel with /invite @bot'
        )
    }
    if (status === 429) {
        return rateLimitedFailure(response)
    }
    if (status === 400 || status === 404 || status === 413 || status === 422) {
        return permanentFailure('invalid_request', 'Slack rejected the request')
    }
    if (status >= 500) {
        return context === 'publish'
            ? ambiguousFailure('provider_failure', 'Slack did not confirm the message outcome')
            : retryableFailure('provider_failure', 'Slack could not verify the connection')
    }
    return context === 'publish'
        ? ambiguousFailure('unexpected_response', 'Slack did not confirm the message outcome')
        : retryableFailure('provider_failure', 'Slack returned an unexpected response')
}

function classifyException(error: unknown, context: 'read' | 'publish'): SlackOperationFailure {
    const isAbort =
        (error instanceof DOMException || error instanceof Error) &&
        (error.name === 'AbortError' || error.name === 'TimeoutError')
    if (context === 'publish') {
        return ambiguousFailure(
            isAbort ? 'provider_timeout' : 'network_failure',
            isAbort ? 'The Slack message request timed out' : 'The Slack message outcome is unknown'
        )
    }
    return retryableFailure(
        'provider_failure',
        isAbort ? 'The Slack connection request timed out' : 'Slack could not verify the connection'
    )
}

function readTeamUrl(value: unknown): string | null {
    const raw = readNonBlank(value)
    if (raw === null) return null
    try {
        return normalizeSlackTeamUrl(raw)
    } catch {
        return null
    }
}

export function createSlackPublisher(options: SlackPublisherOptions): SlackPublisher {
    if (typeof options?.fetcher !== 'function') {
        throw new TypeError('Slack fetcher is required')
    }
    let defaultApiBaseUrl: string
    try {
        defaultApiBaseUrl = normalizeSlackApiBaseUrl(options.apiBaseUrl ?? SLACK_API_BASE_URL)
    } catch {
        throw new TypeError('Slack API base URL is invalid')
    }
    const fetcher = withTimeout(
        options.fetcher,
        normalizeTimeout(options.timeoutMs ?? SLACK_DEFAULT_TIMEOUT_MS)
    )

    function resolveApiBaseUrl(value: string | undefined): string {
        return value === undefined ? defaultApiBaseUrl : normalizeSlackApiBaseUrl(value)
    }

    async function request(
        apiBaseUrl: string,
        pathWithQuery: string,
        init: RequestInit,
        botToken: string,
        context: 'read' | 'publish'
    ): Promise<JsonResponse | { readonly failure: SlackOperationFailure }> {
        try {
            const response = await fetcher(`${apiBaseUrl}${pathWithQuery}`, {
                ...init,
                headers: {
                    authorization: `Bearer ${botToken}`,
                    'content-type': 'application/json; charset=utf-8',
                    accept: 'application/json',
                    'user-agent': 'Postdot/0.1',
                },
                redirect: 'error',
                cache: 'no-store',
                credentials: 'omit',
            })
            const parsed = await readJsonResponse(response)
            if (!response.ok) return { failure: classifyResponse(response, parsed.body, context) }
            if (isRecord(parsed.body) && parsed.body.ok === false) {
                return { failure: classifyResponse(response, parsed.body, context) }
            }
            return parsed
        } catch (error) {
            return { failure: classifyException(error, context) }
        }
    }

    return {
        async verifyConnection(input) {
            let botToken: string
            try {
                botToken = normalizeSlackBotToken(input.botToken)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Slack bot token is invalid')
                )
            }
            let channelId: string
            try {
                channelId = normalizeSlackChannelId(input.channelId)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Slack channel ID is invalid')
                )
            }
            let apiBaseUrl: string
            try {
                apiBaseUrl = resolveApiBaseUrl(input.apiBaseUrl)
            } catch {
                return operationFailure(
                    permanentFailure('invalid_input', 'The Slack API base URL is invalid')
                )
            }

            const authResult = await request(
                apiBaseUrl,
                '/auth.test',
                { method: 'POST', body: JSON.stringify({}) },
                botToken,
                'read'
            )
            if ('failure' in authResult) return operationFailure(authResult.failure)
            if (!isRecord(authResult.body) || authResult.body.ok !== true) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Slack returned an invalid account')
                )
            }
            const username = readNonBlank(authResult.body.user)
            const botId = readNonBlank(authResult.body.bot_id)
            const userId = readNonBlank(authResult.body.user_id)
            const accountId = botId ?? userId
            if (username === null || accountId === null) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Slack returned an invalid account')
                )
            }
            const teamName = readNonBlank(authResult.body.team)
            const teamId = readNonBlank(authResult.body.team_id)
            const teamUrl = readTeamUrl(authResult.body.url)

            const channelResult = await request(
                apiBaseUrl,
                `/conversations.info?channel=${encodeURIComponent(channelId)}`,
                { method: 'GET' },
                botToken,
                'read'
            )
            if ('failure' in channelResult) return operationFailure(channelResult.failure)
            if (!isRecord(channelResult.body) || channelResult.body.ok !== true) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Slack returned an invalid channel')
                )
            }
            const channel = channelResult.body.channel
            if (!isRecord(channel)) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Slack returned an invalid channel')
                )
            }
            const resolvedChannelId = readNonBlank(channel.id)
            if (resolvedChannelId === null || resolvedChannelId !== channelId) {
                return operationFailure(
                    retryableFailure('invalid_response', 'Slack returned an invalid channel')
                )
            }
            if (channel.is_archived === true) {
                return operationFailure(
                    permanentFailure('invalid_request', 'The Slack channel is archived')
                )
            }
            if (channel.is_member === false) {
                return operationFailure(
                    permanentFailure(
                        'forbidden',
                        'The Slack bot is not a member of this channel. Invite it with /invite @bot'
                    )
                )
            }
            const channelName = readNonBlank(channel.name)

            return operationSuccess({
                accountId,
                botId,
                username,
                teamName,
                teamId,
                teamUrl,
                channelId: resolvedChannelId,
                channelName,
            } satisfies SlackConnection)
        },

        async publishMessage(input: PublishSlackMessageInput): Promise<SlackPublishOutcome> {
            let botToken: string
            try {
                botToken = normalizeSlackBotToken(input.botToken)
            } catch {
                return permanentFailure('invalid_input', 'The Slack bot token is invalid')
            }
            let channelId: string
            try {
                channelId = normalizeSlackChannelId(input.channelId)
            } catch {
                return permanentFailure('invalid_input', 'The Slack channel ID is invalid')
            }
            if (
                typeof input.text !== 'string' ||
                input.text.trim().length === 0 ||
                input.text.length > SLACK_MAX_TEXT_LENGTH
            ) {
                return permanentFailure('invalid_input', 'The Slack message text is invalid')
            }
            const unfurlLinks = input.unfurlLinks ?? true
            if (typeof unfurlLinks !== 'boolean') {
                return permanentFailure('invalid_input', 'The Slack unfurl links option is invalid')
            }
            if (input.unfurlMedia !== undefined && typeof input.unfurlMedia !== 'boolean') {
                return permanentFailure('invalid_input', 'The Slack unfurl media option is invalid')
            }
            let apiBaseUrl: string
            try {
                apiBaseUrl = resolveApiBaseUrl(input.apiBaseUrl)
            } catch {
                return permanentFailure('invalid_input', 'The Slack API base URL is invalid')
            }
            let teamUrl: string | null = null
            if (input.teamUrl !== undefined) {
                try {
                    teamUrl = normalizeSlackTeamUrl(input.teamUrl)
                } catch {
                    return permanentFailure('invalid_input', 'The Slack team URL is invalid')
                }
            }

            const payload: Record<string, unknown> = {
                channel: channelId,
                text: input.text,
                unfurl_links: unfurlLinks,
                ...(input.unfurlMedia === undefined ? {} : { unfurl_media: input.unfurlMedia }),
            }
            const result = await request(
                apiBaseUrl,
                '/chat.postMessage',
                { method: 'POST', body: JSON.stringify(payload) },
                botToken,
                'publish'
            )
            if ('failure' in result) return result.failure
            if (!isRecord(result.body) || result.body.ok !== true) {
                return ambiguousFailure(
                    'unexpected_response',
                    'Slack did not confirm the message outcome'
                )
            }
            const ts = readNonBlank(result.body.ts)
            if (ts === null) {
                return ambiguousFailure('missing_message_id', 'Slack returned no message timestamp')
            }
            const responseChannelId = readNonBlank(result.body.channel) ?? channelId
            const externalId = `${responseChannelId}:${ts}`
            return {
                type: 'published',
                externalId,
                ...(teamUrl === null
                    ? {}
                    : {
                          externalUrl: `${teamUrl}/archives/${encodeURIComponent(responseChannelId)}/p${ts.replace('.', '')}`,
                      }),
            }
        },
    }
}

export function verifySlackConnection(
    input: VerifySlackConnectionInput & {
        readonly fetcher: SlackFetcher
        readonly apiBaseUrl?: string
        readonly timeoutMs?: number
    }
): Promise<SlackOperationResult<SlackConnection>> {
    const { fetcher, timeoutMs, apiBaseUrl, ...rest } = input
    return createSlackPublisher({
        fetcher,
        ...(apiBaseUrl === undefined ? {} : { apiBaseUrl }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).verifyConnection(rest)
}

export function publishSlackMessage(
    input: PublishSlackMessageInput & {
        readonly fetcher: SlackFetcher
        readonly timeoutMs?: number
    }
): Promise<SlackPublishOutcome> {
    const { fetcher, timeoutMs, ...rest } = input
    return createSlackPublisher({
        fetcher,
        ...(rest.apiBaseUrl === undefined ? {} : { apiBaseUrl: rest.apiBaseUrl }),
        ...(timeoutMs === undefined ? {} : { timeoutMs }),
    }).publishMessage(rest)
}
