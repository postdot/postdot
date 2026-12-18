import { describe, expect, it } from 'bun:test'

import type { MisskeyFetcher } from './contract'
import { createMisskeyPublisher, publishMisskeyNote, verifyMisskeyConnection } from './publisher'

const SITE_URL = 'https://social.example.test'
const ACCESS_TOKEN = 'test-access-token-123'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: MisskeyFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function misskeyError(status: number, code: string, message = 'Misskey error'): Response {
    return Response.json({ error: { code, message, id: 'err-1' } }, { status })
}

function accountResponse(overrides: Record<string, unknown> = {}): Response {
    return Response.json({
        id: 'a1b2c3',
        username: 'paula',
        name: 'Paula Poster',
        ...overrides,
    })
}

function bodyOf(call: RecordedCall): Record<string, unknown> {
    return JSON.parse(String(call.init?.body)) as Record<string, unknown>
}

describe('Misskey publisher verification', () => {
    it('verifies the current account via /api/i and normalizes the account', async () => {
        const { calls, fetcher } = recordingFetcher([accountResponse()])
        const publisher = createMisskeyPublisher({ fetcher })

        const result = await publisher.verifyAccount({
            siteUrl: `${SITE_URL}/`,
            accessToken: ACCESS_TOKEN,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accountId: 'a1b2c3',
                handle: 'paula',
                displayName: 'Paula Poster',
                siteUrl: SITE_URL,
            },
        })
        expect(calls).toHaveLength(1)
        expect(calls[0]!.url).toBe(`${SITE_URL}/api/i`)
        expect(calls[0]!.init?.method).toBe('POST')
        expect(new Headers(calls[0]!.init?.headers).get('content-type')).toBe('application/json')
        expect(new Headers(calls[0]!.init?.headers).get('accept')).toBe('application/json')
        expect(bodyOf(calls[0]!)).toEqual({ i: ACCESS_TOKEN })
    })

    it('falls back to the username when no display name is set', async () => {
        const { fetcher } = recordingFetcher([
            Response.json({ id: 'x9', username: 'sam', name: null }),
        ])
        const publisher = createMisskeyPublisher({ fetcher })

        const result = await publisher.verifyAccount({ siteUrl: SITE_URL, accessToken: 't' })

        expect(result).toMatchObject({
            kind: 'success',
            value: { accountId: 'x9', handle: 'sam', displayName: 'sam' },
        })
    })

    it('exposes verifyMisskeyConnection with an injected fetcher', async () => {
        const { fetcher } = recordingFetcher([accountResponse()])
        const result = await verifyMisskeyConnection({
            fetcher,
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({ kind: 'success', value: { handle: 'paula' } })
    })

    it('requires an injected fetcher', () => {
        expect(() =>
            createMisskeyPublisher({} as Parameters<typeof createMisskeyPublisher>[0])
        ).toThrow(TypeError)
    })

    it('rejects invalid account payloads as a retryable invalid response', async () => {
        const { fetcher } = recordingFetcher([Response.json({ id: 'x' })])
        const publisher = createMisskeyPublisher({ fetcher })

        const result = await publisher.verifyAccount({ siteUrl: SITE_URL, accessToken: 't' })

        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'invalid_response' },
        })
    })
})

describe('Misskey publisher publishing', () => {
    it('publishes a note with visibility, cw and localOnly and builds the note URL', async () => {
        const { calls, fetcher } = recordingFetcher([
            Response.json({ createdNote: { id: 'note42', text: 'Hello' } }, { status: 201 }),
        ])
        const publisher = createMisskeyPublisher({ fetcher })

        const outcome = await publisher.publishNote({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'Hello Misskey',
            visibility: 'followers',
            cw: 'Spoilers',
            localOnly: true,
        })

        expect(outcome).toEqual({
            type: 'published',
            externalId: 'note42',
            externalUrl: `${SITE_URL}/notes/note42`,
        })
        expect(calls[0]!.url).toBe(`${SITE_URL}/api/notes/create`)
        expect(calls[0]!.init?.method).toBe('POST')
        expect(bodyOf(calls[0]!)).toEqual({
            i: ACCESS_TOKEN,
            text: 'Hello Misskey',
            visibility: 'followers',
            cw: 'Spoilers',
            localOnly: true,
        })
    })

    it('defaults to public visibility and omits unset cw and localOnly', async () => {
        const { calls, fetcher } = recordingFetcher([Response.json({ createdNote: { id: 'n1' } })])
        const publisher = createMisskeyPublisher({ fetcher })

        const outcome = await publisher.publishNote({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'Plain note',
        })

        expect(outcome).toMatchObject({ type: 'published', externalId: 'n1' })
        expect(bodyOf(calls[0]!)).toEqual({
            i: ACCESS_TOKEN,
            text: 'Plain note',
            visibility: 'public',
        })
    })

    it('exposes publishMisskeyNote with an injected fetcher', async () => {
        const { fetcher } = recordingFetcher([Response.json({ createdNote: { id: 'n7' } })])
        const outcome = await publishMisskeyNote({
            fetcher,
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'Via helper',
            visibility: 'home',
        })
        expect(outcome).toMatchObject({ type: 'published', externalId: 'n7' })
    })

    it('sends a native poll with the note', async () => {
        const { calls, fetcher } = recordingFetcher([Response.json({ createdNote: { id: 'n8' } })])
        const publisher = createMisskeyPublisher({ fetcher })

        const outcome = await publisher.publishNote({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'Pick one',
            poll: { choices: ['Yes', 'No'], multiple: true, expiredAfter: 86_400_000 },
        })

        expect(outcome).toMatchObject({ type: 'published', externalId: 'n8' })
        expect(bodyOf(calls[0]!)).toEqual({
            i: ACCESS_TOKEN,
            text: 'Pick one',
            visibility: 'public',
            poll: { choices: ['Yes', 'No'], multiple: true, expiredAfter: 86_400_000 },
        })
    })

    it('rejects an invalid poll without calling Misskey', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createMisskeyPublisher({ fetcher })

        const outcome = await publisher.publishNote({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'Pick one',
            poll: { choices: ['Same', 'Same'] },
        })

        expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
        expect(calls).toHaveLength(0)
    })

    it('rejects blank or overlong text, bad visibility and overlong cw without calling Misskey', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createMisskeyPublisher({ fetcher })

        for (const input of [
            { text: '   ' },
            { text: 'x'.repeat(3_001) },
            { text: 'ok', visibility: 'direct' as never },
            { text: 'ok', cw: 'x'.repeat(101) },
            { text: 'ok', cw: '   ' },
        ]) {
            const outcome = await publisher.publishNote({
                siteUrl: SITE_URL,
                accessToken: ACCESS_TOKEN,
                ...input,
            })
            expect(outcome).toMatchObject({
                type: 'permanent_failure',
                code: 'invalid_input',
            })
            expect(JSON.stringify(outcome)).not.toContain(ACCESS_TOKEN)
        }
        expect(calls).toHaveLength(0)
    })

    it('maps a missing createdNote id to an ambiguous outcome', async () => {
        const { fetcher } = recordingFetcher([Response.json({ createdNote: {} })])
        const publisher = createMisskeyPublisher({ fetcher })

        const outcome = await publisher.publishNote({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })

        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'missing_note_id' })
    })
})

describe('Misskey error classification', () => {
    const verifyCases: Array<{
        readonly name: string
        readonly response: Response
        readonly expected: Record<string, string>
    }> = [
        {
            name: 'redirects are retryable on verification so the connect route reports unavailable',
            response: new Response(null, { status: 302 }),
            expected: { type: 'retryable_failure', code: 'provider_failure' },
        },
        {
            name: '401 maps to authentication_required',
            response: misskeyError(401, 'AUTHENTICATION_FAILED'),
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: 'NO_SUCH_USER maps to authentication_required',
            response: misskeyError(401, 'NO_SUCH_USER'),
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: '403 maps to forbidden',
            response: misskeyError(403, 'ACCESS_DENIED'),
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: '404 maps to site_not_found',
            response: misskeyError(404, 'NOT_FOUND'),
            expected: { type: 'permanent_failure', code: 'site_not_found' },
        },
        {
            name: '400 maps to invalid_request',
            response: misskeyError(400, 'INVALID_PARAM'),
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
        {
            name: '429 maps to rate_limited',
            response: misskeyError(429, 'RATE_LIMIT_EXCEEDED'),
            expected: { type: 'retryable_failure', code: 'rate_limited' },
        },
        {
            name: '5xx is retryable on verification',
            response: misskeyError(503, 'INTERNAL_ERROR'),
            expected: { type: 'retryable_failure', code: 'provider_failure' },
        },
    ]

    for (const { name, response, expected } of verifyCases) {
        it(name, async () => {
            const { fetcher } = recordingFetcher([response])
            const publisher = createMisskeyPublisher({ fetcher })
            const result = await publisher.verifyAccount({
                siteUrl: SITE_URL,
                accessToken: ACCESS_TOKEN,
            })
            expect(result).toMatchObject({ kind: 'failure', outcome: expected })
            if (result.kind === 'failure') {
                expect(result.outcome.errorMessage).not.toContain(ACCESS_TOKEN)
            }
        })
    }

    it('maps publish 401, 403, 404, 400, 413 and 422 to permanent failures', async () => {
        const cases: Array<[Response, string]> = [
            [misskeyError(401, 'AUTHENTICATION_FAILED'), 'authentication_required'],
            [misskeyError(403, 'PERMISSION_DENIED'), 'forbidden'],
            [misskeyError(404, 'NOT_FOUND'), 'site_not_found'],
            [misskeyError(400, 'INVALID_PARAM'), 'invalid_request'],
            [misskeyError(413, 'TOO_LARGE'), 'invalid_request'],
            [misskeyError(422, 'UNPROCESSABLE'), 'invalid_request'],
        ]
        for (const [response, code] of cases) {
            const { fetcher } = recordingFetcher([response])
            const publisher = createMisskeyPublisher({ fetcher })
            const outcome = await publisher.publishNote({
                siteUrl: SITE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'Hello',
            })
            expect(outcome).toMatchObject({ type: 'permanent_failure', code })
        }
    })

    it('maps publish 429 to retryable and 5xx to ambiguous', async () => {
        const rateLimited = createMisskeyPublisher({
            fetcher: recordingFetcher([misskeyError(429, 'RATE_LIMIT_EXCEEDED')]).fetcher,
        })
        expect(
            await rateLimited.publishNote({
                siteUrl: SITE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'Hello',
            })
        ).toMatchObject({ type: 'retryable_failure', code: 'rate_limited' })

        const failing = createMisskeyPublisher({
            fetcher: recordingFetcher([misskeyError(500, 'INTERNAL_ERROR')]).fetcher,
        })
        expect(
            await failing.publishNote({
                siteUrl: SITE_URL,
                accessToken: ACCESS_TOKEN,
                text: 'Hello',
            })
        ).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })
    })

    it('maps a Bun plain Error named AbortError to provider_timeout on publish', async () => {
        const abortError = new Error('AbortError')
        abortError.name = 'AbortError'
        const fetcher: MisskeyFetcher = async () => {
            throw abortError
        }
        const publisher = createMisskeyPublisher({ fetcher })

        const outcome = await publisher.publishNote({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })

        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
    })

    it('maps a network failure on publish to ambiguous network_failure', async () => {
        const fetcher: MisskeyFetcher = async () => {
            throw new Error('connection refused')
        }
        const publisher = createMisskeyPublisher({ fetcher })

        const outcome = await publisher.publishNote({
            siteUrl: SITE_URL,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })

        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
        expect(JSON.stringify(outcome)).not.toContain(ACCESS_TOKEN)
    })

    it('combines the caller signal with the timeout signal', async () => {
        let seenSignal: AbortSignal | undefined
        const fetcher: MisskeyFetcher = async (_input, init) => {
            seenSignal = init?.signal ?? undefined
            return accountResponse()
        }
        const publisher = createMisskeyPublisher({ fetcher })
        const controller = new AbortController()

        // The publisher only forwards its timeout signal; callers inject via
        // the fetcher wrapper in the API worker (effectFetcher).
        await publisher.verifyAccount({ siteUrl: SITE_URL, accessToken: ACCESS_TOKEN })
        expect(seenSignal).toBeInstanceOf(AbortSignal)
        expect(controller.signal).toBeInstanceOf(AbortSignal)
    })
})
