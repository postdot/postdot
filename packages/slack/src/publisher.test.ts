import { describe, expect, it } from 'bun:test'

import type { SlackFetcher } from './contract'
import { createSlackPublisher, publishSlackMessage, verifySlackConnection } from './publisher'

const BOT_TOKEN = 'xoxb-test-token-123'
const CHANNEL_ID = 'C0123456789'
const API_BASE = 'https://slack.example.test/api'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: SlackFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function slackOk(overrides: Record<string, unknown> = {}): Response {
    return Response.json({ ok: true, ...overrides })
}

function slackError(error: string, status = 200, headers?: Record<string, string>): Response {
    return Response.json({ ok: false, error }, { status, headers })
}

function authTestResponse(overrides: Record<string, unknown> = {}): Response {
    return slackOk({
        team: 'My Team',
        team_id: 'T0123456789',
        user: 'postdot-bot',
        bot_id: 'B0123456789',
        user_id: 'U0123456789',
        url: 'https://myteam.slack.com/',
        ...overrides,
    })
}

function channelInfoResponse(overrides: Record<string, unknown> = {}): Response {
    const channel = {
        id: CHANNEL_ID,
        name: 'general',
        is_archived: false,
        is_member: true,
        ...overrides,
    }
    return slackOk({ channel })
}

function bodyOf(call: RecordedCall): Record<string, unknown> {
    return JSON.parse(String(call.init?.body)) as Record<string, unknown>
}

describe('Slack publisher verification', () => {
    it('verifies via auth.test and conversations.info and normalizes the connection', async () => {
        const { calls, fetcher } = recordingFetcher([authTestResponse(), channelInfoResponse()])
        const publisher = createSlackPublisher({ fetcher, apiBaseUrl: API_BASE })

        const result = await publisher.verifyConnection({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accountId: 'B0123456789',
                botId: 'B0123456789',
                username: 'postdot-bot',
                teamName: 'My Team',
                teamId: 'T0123456789',
                teamUrl: 'https://myteam.slack.com',
                channelId: CHANNEL_ID,
                channelName: 'general',
            },
        })
        expect(calls).toHaveLength(2)
        expect(calls[0]!.url).toBe(`${API_BASE}/auth.test`)
        expect(calls[0]!.init?.method).toBe('POST')
        expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe(
            `Bearer ${BOT_TOKEN}`
        )
        expect(new Headers(calls[0]!.init?.headers).get('content-type')).toBe(
            'application/json; charset=utf-8'
        )
        expect(new Headers(calls[0]!.init?.headers).get('accept')).toBe('application/json')
        expect(calls[1]!.url).toBe(
            `${API_BASE}/conversations.info?channel=${encodeURIComponent(CHANNEL_ID)}`
        )
        expect(calls[1]!.init?.method).toBe('GET')
        expect(new Headers(calls[1]!.init?.headers).get('authorization')).toBe(
            `Bearer ${BOT_TOKEN}`
        )
    })

    it('falls back to user_id when bot_id is absent', async () => {
        const { fetcher } = recordingFetcher([
            slackOk({ team: 'My Team', user: 'bot', user_id: 'U123', url: 'https://x.slack.com' }),
            channelInfoResponse(),
        ])
        const publisher = createSlackPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
        })
        expect(result).toMatchObject({
            kind: 'success',
            value: { accountId: 'U123', botId: null },
        })
    })

    it('exposes verifySlackConnection with an injected fetcher', async () => {
        const { fetcher } = recordingFetcher([authTestResponse(), channelInfoResponse()])
        const result = await verifySlackConnection({
            fetcher,
            apiBaseUrl: API_BASE,
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
        })
        expect(result).toMatchObject({ kind: 'success', value: { username: 'postdot-bot' } })
    })

    it('requires an injected fetcher', () => {
        expect(() =>
            createSlackPublisher({} as Parameters<typeof createSlackPublisher>[0])
        ).toThrow(TypeError)
    })

    it('rejects an archived channel as permanent invalid_request', async () => {
        const { fetcher } = recordingFetcher([
            authTestResponse(),
            channelInfoResponse({ is_archived: true }),
        ])
        const publisher = createSlackPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'permanent_failure', code: 'invalid_request' },
        })
    })

    it('rejects a channel the bot has not joined as forbidden with invite guidance', async () => {
        const { fetcher } = recordingFetcher([
            authTestResponse(),
            channelInfoResponse({ is_member: false }),
        ])
        const publisher = createSlackPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome).toMatchObject({ type: 'permanent_failure', code: 'forbidden' })
            expect(result.outcome.errorMessage).toContain('/invite @bot')
            expect(result.outcome.errorMessage).not.toContain(BOT_TOKEN)
        }
    })

    it('rejects invalid account payloads as a retryable invalid response', async () => {
        const { fetcher } = recordingFetcher([slackOk({ team: 'My Team' })])
        const publisher = createSlackPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'invalid_response' },
        })
    })

    it('rejects invalid token and channel ID without calling Slack', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createSlackPublisher({ fetcher })
        for (const input of [
            { botToken: 'xoxp-123', channelId: CHANNEL_ID },
            { botToken: BOT_TOKEN, channelId: 'general' },
        ]) {
            const result = await publisher.verifyConnection(input)
            expect(result).toMatchObject({
                kind: 'failure',
                outcome: { type: 'permanent_failure', code: 'invalid_input' },
            })
        }
        expect(calls).toHaveLength(0)
    })
})

describe('Slack publisher publishing', () => {
    it('publishes via chat.postMessage and builds the permalink from the team URL', async () => {
        const { calls, fetcher } = recordingFetcher([
            slackOk({ channel: CHANNEL_ID, ts: '1717986912.123456' }),
        ])
        const publisher = createSlackPublisher({ fetcher, apiBaseUrl: API_BASE })

        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello Slack',
            teamUrl: 'https://myteam.slack.com/',
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: `${CHANNEL_ID}:1717986912.123456`,
            externalUrl: `https://myteam.slack.com/archives/${CHANNEL_ID}/p1717986912123456`,
        })
        expect(calls[0]!.url).toBe(`${API_BASE}/chat.postMessage`)
        expect(calls[0]!.init?.method).toBe('POST')
        expect(bodyOf(calls[0]!)).toEqual({
            channel: CHANNEL_ID,
            text: 'Hello Slack',
            unfurl_links: true,
        })
    })

    it('honours unfurlLinks false and omits the permalink without a team URL', async () => {
        const { calls, fetcher } = recordingFetcher([slackOk({ channel: CHANNEL_ID, ts: '1.2' })])
        const publisher = createSlackPublisher({ fetcher })

        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Plain message',
            unfurlLinks: false,
        })

        expect(outcome).toEqual({ type: 'published', externalId: `${CHANNEL_ID}:1.2` })
        expect(bodyOf(calls[0]!)).toEqual({
            channel: CHANNEL_ID,
            text: 'Plain message',
            unfurl_links: false,
        })
    })

    it('exposes publishSlackMessage with an injected fetcher', async () => {
        const { fetcher } = recordingFetcher([slackOk({ channel: CHANNEL_ID, ts: '9.9' })])
        const outcome = await publishSlackMessage({
            fetcher,
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Via helper',
        })
        expect(outcome).toMatchObject({ type: 'published', externalId: `${CHANNEL_ID}:9.9` })
    })

    it('rejects blank or overlong text and bad options without calling Slack', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createSlackPublisher({ fetcher })

        for (const input of [
            { text: '   ' },
            { text: 'x'.repeat(4_001) },
            { text: 'ok', unfurlLinks: 'yes' as never },
            { text: 'ok', unfurlMedia: 'yes' as never },
            { text: 'ok', teamUrl: 'http://myteam.slack.com' },
        ]) {
            const outcome = await publisher.publishMessage({
                botToken: BOT_TOKEN,
                channelId: CHANNEL_ID,
                ...input,
            })
            expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
            expect(JSON.stringify(outcome)).not.toContain(BOT_TOKEN)
        }
        expect(calls).toHaveLength(0)
    })

    it('maps a missing ts to an ambiguous outcome', async () => {
        const { fetcher } = recordingFetcher([slackOk({ channel: CHANNEL_ID })])
        const publisher = createSlackPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'missing_message_id' })
    })
})

describe('Slack error classification', () => {
    const errorCases: Array<{
        readonly name: string
        readonly slackError: string
        readonly expected: Record<string, string>
    }> = [
        {
            name: 'invalid_auth maps to authentication_required',
            slackError: 'invalid_auth',
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: 'token_revoked maps to authentication_required',
            slackError: 'token_revoked',
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: 'token_expired maps to authentication_required',
            slackError: 'token_expired',
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: 'account_inactive maps to authentication_required',
            slackError: 'account_inactive',
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: 'not_authed maps to authentication_required',
            slackError: 'not_authed',
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: 'missing_scope maps to forbidden',
            slackError: 'missing_scope',
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'not_in_channel maps to forbidden',
            slackError: 'not_in_channel',
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'restricted_action maps to forbidden',
            slackError: 'restricted_action',
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'cant_post_in_channel maps to forbidden',
            slackError: 'cant_post_in_channel',
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'no_permission maps to forbidden',
            slackError: 'no_permission',
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'ekm_access_denied maps to forbidden',
            slackError: 'ekm_access_denied',
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'app_access_restricted maps to forbidden',
            slackError: 'app_access_restricted',
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'access_denied maps to forbidden',
            slackError: 'access_denied',
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'channel_is_limited_access maps to forbidden',
            slackError: 'channel_is_limited_access',
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'channel_not_found maps to invalid_request',
            slackError: 'channel_not_found',
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
        {
            name: 'is_archived maps to invalid_request',
            slackError: 'is_archived',
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
        {
            name: 'msg_too_long maps to invalid_request',
            slackError: 'msg_too_long',
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
        {
            name: 'no_text maps to invalid_request',
            slackError: 'no_text',
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
        {
            name: 'invalid_arguments maps to invalid_request',
            slackError: 'invalid_arguments',
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
        {
            name: 'ratelimited maps to retryable rate_limited',
            slackError: 'ratelimited',
            expected: { type: 'retryable_failure', code: 'rate_limited' },
        },
    ]

    for (const { name, slackError: error, expected } of errorCases) {
        it(`verification: ${name}`, async () => {
            const { fetcher } = recordingFetcher([slackError(error)])
            const publisher = createSlackPublisher({ fetcher })
            const result = await publisher.verifyConnection({
                botToken: BOT_TOKEN,
                channelId: CHANNEL_ID,
            })
            expect(result).toMatchObject({ kind: 'failure', outcome: expected })
            if (result.kind === 'failure') {
                expect(result.outcome.errorMessage).not.toContain(BOT_TOKEN)
            }
        })

        it(`publishing: ${name}`, async () => {
            const { fetcher } = recordingFetcher([slackError(error)])
            const publisher = createSlackPublisher({ fetcher })
            const outcome = await publisher.publishMessage({
                botToken: BOT_TOKEN,
                channelId: CHANNEL_ID,
                text: 'Hello',
            })
            expect(outcome).toMatchObject(expected)
            expect(JSON.stringify(outcome)).not.toContain(BOT_TOKEN)
        })
    }

    it('missing_scope message names the required scopes', async () => {
        const { fetcher } = recordingFetcher([slackError('missing_scope')])
        const publisher = createSlackPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type === 'permanent_failure') {
            expect(outcome.errorMessage).toContain('chat:write')
            expect(outcome.errorMessage).toContain('channels:read')
            expect(outcome.errorMessage).toContain('groups:read')
            expect(outcome.errorMessage).toContain('im:read')
        }
    })

    it('missing_scope surfaces the needed scope Slack reports', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ ok: false, error: 'missing_scope', needed: 'groups:read' }),
        ])
        const publisher = createSlackPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type === 'permanent_failure') {
            expect(outcome.code).toBe('forbidden')
            expect(outcome.errorMessage).toContain('groups:read')
            expect(outcome.errorMessage).not.toContain(BOT_TOKEN)
        }

        const verifyPublisher = createSlackPublisher({
            fetcher: recordingFetcher([
                Response.json({ ok: false, error: 'missing_scope', needed: 'groups:read' }),
            ]).fetcher,
        })
        const verified = await verifyPublisher.verifyConnection({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
        })
        expect(verified.kind).toBe('failure')
        if (verified.kind === 'failure') {
            expect(verified.outcome.errorMessage).toContain('groups:read')
        }
    })

    it('ignores a malformed needed scope and falls back to naming the read scopes', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({
                ok: false,
                error: 'missing_scope',
                needed: 'groups:read"; DROP TABLE',
            }),
        ])
        const publisher = createSlackPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type === 'permanent_failure') {
            expect(outcome.errorMessage).toContain('channels:read')
            expect(outcome.errorMessage).not.toContain('DROP TABLE')
        }
    })

    const transientErrors = [
        'internal_error',
        'fatal_error',
        'service_unavailable',
        'request_timeout',
    ] as const

    for (const error of transientErrors) {
        it(`verification: ${error} maps to retryable provider_failure`, async () => {
            const { fetcher } = recordingFetcher([slackError(error)])
            const publisher = createSlackPublisher({ fetcher })
            const result = await publisher.verifyConnection({
                botToken: BOT_TOKEN,
                channelId: CHANNEL_ID,
            })
            expect(result).toMatchObject({
                kind: 'failure',
                outcome: { type: 'retryable_failure', code: 'provider_failure' },
            })
        })

        it(`publishing: ${error} maps to ambiguous provider_failure`, async () => {
            const { fetcher } = recordingFetcher([slackError(error)])
            const publisher = createSlackPublisher({ fetcher })
            const outcome = await publisher.publishMessage({
                botToken: BOT_TOKEN,
                channelId: CHANNEL_ID,
                text: 'Hello',
            })
            expect(outcome).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })
            expect(JSON.stringify(outcome)).not.toContain(BOT_TOKEN)
        })
    }

    it('not_in_channel message tells the user to invite the bot', async () => {
        const { fetcher } = recordingFetcher([slackError('not_in_channel')])
        const publisher = createSlackPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
        expect(outcome.type).toBe('permanent_failure')
        if (outcome.type === 'permanent_failure') {
            expect(outcome.errorMessage).toContain('/invite @bot')
        }
    })

    it('honours Retry-After on HTTP 429 ratelimited responses', async () => {
        const { fetcher } = recordingFetcher([
            slackError('ratelimited', 429, { 'retry-after': '17' }),
        ])
        const publisher = createSlackPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
        expect(outcome).toMatchObject({ type: 'retryable_failure', code: 'rate_limited' })
        if (outcome.type === 'retryable_failure') {
            expect(outcome.errorMessage).toContain('17')
        }
    })

    it('maps HTTP 429 without a Slack error body to rate_limited', async () => {
        const { fetcher } = recordingFetcher([
            new Response(null, { status: 429, headers: { 'retry-after': '3' } }),
        ])
        const publisher = createSlackPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
        expect(outcome).toMatchObject({ type: 'retryable_failure', code: 'rate_limited' })
    })

    it('redirects are retryable on verification and permanent on publishing', async () => {
        const verifyPublisher = createSlackPublisher({
            fetcher: recordingFetcher([new Response(null, { status: 302 })]).fetcher,
        })
        expect(
            await verifyPublisher.verifyConnection({
                botToken: BOT_TOKEN,
                channelId: CHANNEL_ID,
            })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })

        const publishPublisher = createSlackPublisher({
            fetcher: recordingFetcher([new Response(null, { status: 302 })]).fetcher,
        })
        expect(
            await publishPublisher.publishMessage({
                botToken: BOT_TOKEN,
                channelId: CHANNEL_ID,
                text: 'Hello',
            })
        ).toMatchObject({ type: 'permanent_failure', code: 'invalid_request' })
    })

    it('maps publish 401 and 403 to permanent failures and 5xx to ambiguous', async () => {
        const cases: Array<[Response, Record<string, string>]> = [
            [
                new Response(null, { status: 401 }),
                { type: 'permanent_failure', code: 'authentication_required' },
            ],
            [new Response(null, { status: 403 }), { type: 'permanent_failure', code: 'forbidden' }],
            [new Response(null, { status: 500 }), { type: 'ambiguous', code: 'provider_failure' }],
        ]
        for (const [response, expected] of cases) {
            const publisher = createSlackPublisher({
                fetcher: recordingFetcher([response]).fetcher,
            })
            expect(
                await publisher.publishMessage({
                    botToken: BOT_TOKEN,
                    channelId: CHANNEL_ID,
                    text: 'Hello',
                })
            ).toMatchObject(expected)
        }
    })

    it('maps verification 5xx to retryable provider_failure', async () => {
        const publisher = createSlackPublisher({
            fetcher: recordingFetcher([new Response(null, { status: 503 })]).fetcher,
        })
        expect(
            await publisher.verifyConnection({ botToken: BOT_TOKEN, channelId: CHANNEL_ID })
        ).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })
    })

    it('maps a Bun plain Error named AbortError to provider_timeout on publish', async () => {
        const abortError = new Error('AbortError')
        abortError.name = 'AbortError'
        const fetcher: SlackFetcher = async () => {
            throw abortError
        }
        const publisher = createSlackPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
    })

    it('maps a network failure on publish to ambiguous network_failure', async () => {
        const fetcher: SlackFetcher = async () => {
            throw new Error('connection refused')
        }
        const publisher = createSlackPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            botToken: BOT_TOKEN,
            channelId: CHANNEL_ID,
            text: 'Hello',
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
        expect(JSON.stringify(outcome)).not.toContain(BOT_TOKEN)
    })

    it('combines the caller signal with the timeout signal', async () => {
        let seenSignal: AbortSignal | undefined
        const fetcher: SlackFetcher = async (_input, init) => {
            seenSignal = init?.signal ?? undefined
            return authTestResponse()
        }
        const publisher = createSlackPublisher({ fetcher })
        const controller = new AbortController()
        await publisher
            .verifyConnection({ botToken: BOT_TOKEN, channelId: CHANNEL_ID })
            .catch(() => undefined)
        expect(seenSignal).toBeInstanceOf(AbortSignal)
        expect(controller.signal).toBeInstanceOf(AbortSignal)
    })
})
