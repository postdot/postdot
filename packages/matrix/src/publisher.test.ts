import { describe, expect, it } from 'bun:test'

import type { MatrixFetcher } from './contract'
import { createMatrixPublisher, publishMatrixMessage, verifyMatrixConnection } from './publisher'

const ACCESS_TOKEN = '[REDACTED]'
const HOMESERVER_URL = 'https://matrix.example.test'
const ROOM_ID = '!abc123:matrix.example.test'
const USER_ID = '@postdot:matrix.example.test'
const EVENT_ID = '$event123:matrix.example.test'

interface RecordedCall {
    readonly url: string
    readonly init?: RequestInit
}

function recordingFetcher(responses: readonly Response[]) {
    const calls: RecordedCall[] = []
    const fetcher: MatrixFetcher = async (input, init) => {
        calls.push({ url: String(input), init })
        const response = responses[calls.length - 1]
        if (response === undefined) throw new Error('No recorded response left')
        return response
    }
    return { calls, fetcher }
}

function whoamiResponse(overrides: Record<string, unknown> = {}): Response {
    return Response.json({ user_id: USER_ID, ...overrides })
}

function roomMemberResponse(membership = 'join'): Response {
    return Response.json({ membership, type: 'm.room.member', state_key: USER_ID })
}

function roomEncryptionNotFoundResponse(): Response {
    return Response.json(
        { errcode: 'M_NOT_FOUND', error: 'Room encryption not found' },
        { status: 404 }
    )
}

function roomEncryptedResponse(): Response {
    return Response.json({ algorithm: 'm.room.v1' })
}

function roomNameResponse(name = 'Announcements'): Response {
    return Response.json({ name })
}

function matrixError(
    errcode: string,
    status: number,
    extra: Record<string, unknown> = {},
    headers?: Record<string, string>
): Response {
    return Response.json({ errcode, error: 'Matrix error', ...extra }, { status, headers })
}

function bodyOf(call: RecordedCall): Record<string, unknown> {
    return JSON.parse(String(call.init?.body)) as Record<string, unknown>
}

describe('Matrix publisher verification', () => {
    it('verifies via whoami and room state and normalizes the connection', async () => {
        const { calls, fetcher } = recordingFetcher([
            whoamiResponse(),
            roomMemberResponse(),
            roomEncryptionNotFoundResponse(),
            roomNameResponse(),
        ])
        const publisher = createMatrixPublisher({ fetcher })

        const result = await publisher.verifyConnection({
            homeserverUrl: `${HOMESERVER_URL}/`,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })

        expect(result).toEqual({
            kind: 'success',
            value: {
                accountId: USER_ID,
                username: USER_ID,
                homeserverUrl: HOMESERVER_URL,
                roomId: ROOM_ID,
                roomName: 'Announcements',
            },
        })
        expect(calls).toHaveLength(4)
        expect(calls[0]!.url).toBe(`${HOMESERVER_URL}/_matrix/client/v3/account/whoami`)
        expect(calls[0]!.init?.method).toBe('GET')
        expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe(
            `Bearer ${ACCESS_TOKEN}`
        )
        expect(new Headers(calls[0]!.init?.headers).get('accept')).toBe('application/json')
        expect(calls[1]!.url).toBe(
            `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(ROOM_ID)}/state/m.room.member/${encodeURIComponent(USER_ID)}`
        )
        expect(calls[2]!.url).toBe(
            `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(ROOM_ID)}/state/m.room.encryption`
        )
        expect(calls[3]!.url).toBe(
            `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(ROOM_ID)}/state/m.room.name`
        )
    })

    it('falls back to the room ID when the room has no name', async () => {
        const { fetcher } = recordingFetcher([
            whoamiResponse(),
            roomMemberResponse(),
            roomEncryptionNotFoundResponse(),
            matrixError('M_NOT_FOUND', 404),
        ])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({ kind: 'success', value: { roomName: null } })
    })

    it('still verifies when the best-effort room name request fails', async () => {
        const { fetcher } = recordingFetcher([
            whoamiResponse(),
            roomMemberResponse(),
            roomEncryptionNotFoundResponse(),
            new Response(null, { status: 500 }),
        ])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({ kind: 'success', value: { roomName: null } })
    })

    it('exposes verifyMatrixConnection with an injected fetcher', async () => {
        const { fetcher } = recordingFetcher([
            whoamiResponse(),
            roomMemberResponse(),
            roomEncryptionNotFoundResponse(),
            roomNameResponse(),
        ])
        const result = await verifyMatrixConnection({
            fetcher,
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({ kind: 'success', value: { username: USER_ID } })
    })

    it('requires an injected fetcher', () => {
        expect(() =>
            createMatrixPublisher({} as Parameters<typeof createMatrixPublisher>[0])
        ).toThrow(TypeError)
    })

    it('rejects invalid account payloads as a retryable invalid response', async () => {
        const { fetcher } = recordingFetcher([Response.json({ is_guest: false })])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'invalid_response' },
        })
    })

    it('rejects invalid inputs without calling Matrix', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createMatrixPublisher({ fetcher })
        for (const input of [
            {
                homeserverUrl: 'http://matrix.example.test',
                roomId: ROOM_ID,
                accessToken: ACCESS_TOKEN,
            },
            {
                homeserverUrl: HOMESERVER_URL,
                roomId: '#room:matrix.example.test',
                accessToken: ACCESS_TOKEN,
            },
            { homeserverUrl: HOMESERVER_URL, roomId: ROOM_ID, accessToken: 'has space' },
        ]) {
            const result = await publisher.verifyConnection(input)
            expect(result).toMatchObject({
                kind: 'failure',
                outcome: { type: 'permanent_failure', code: 'invalid_input' },
            })
            expect(JSON.stringify(result)).not.toContain(ACCESS_TOKEN)
        }
        expect(calls).toHaveLength(0)
    })

    it('maps a forbidden room access to permanent forbidden with join guidance', async () => {
        const { fetcher } = recordingFetcher([whoamiResponse(), matrixError('M_FORBIDDEN', 403)])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome).toMatchObject({ type: 'permanent_failure', code: 'forbidden' })
            expect(result.outcome.errorMessage).toContain('join the room')
            expect(result.outcome.errorMessage).not.toContain(ACCESS_TOKEN)
        }
    })

    it('maps a missing membership event to permanent forbidden with join guidance', async () => {
        const { fetcher } = recordingFetcher([whoamiResponse(), matrixError('M_NOT_FOUND', 404)])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome).toMatchObject({
                type: 'permanent_failure',
                code: 'forbidden',
            })
            expect(result.outcome.errorMessage).toContain('join the room')
        }
    })

    it('rejects a membership that is not join as permanent forbidden', async () => {
        for (const membership of ['leave', 'invite', 'knock']) {
            const { fetcher } = recordingFetcher([whoamiResponse(), roomMemberResponse(membership)])
            const publisher = createMatrixPublisher({ fetcher })
            const result = await publisher.verifyConnection({
                homeserverUrl: HOMESERVER_URL,
                roomId: ROOM_ID,
                accessToken: ACCESS_TOKEN,
            })
            expect(result.kind).toBe('failure')
            if (result.kind === 'failure') {
                expect(result.outcome).toMatchObject({
                    type: 'permanent_failure',
                    code: 'forbidden',
                })
                expect(result.outcome.errorMessage).toContain('join the room')
                expect(result.outcome.errorMessage).not.toContain(ACCESS_TOKEN)
            }
        }
    })

    it('rejects an end-to-end encrypted room as permanent invalid_request', async () => {
        const { fetcher } = recordingFetcher([
            whoamiResponse(),
            roomMemberResponse(),
            roomEncryptedResponse(),
        ])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result.kind).toBe('failure')
        if (result.kind === 'failure') {
            expect(result.outcome).toMatchObject({
                type: 'permanent_failure',
                code: 'invalid_request',
            })
            expect(result.outcome.errorMessage).toContain('encrypted')
            expect(result.outcome.errorMessage).not.toContain(ACCESS_TOKEN)
        }
    })

    it('fails verification closed when the encryption state cannot be read', async () => {
        const { fetcher } = recordingFetcher([
            whoamiResponse(),
            roomMemberResponse(),
            new Response(null, { status: 500 }),
        ])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })
    })

    it('verifies a room version 12 room ID without a server name', async () => {
        const { calls, fetcher } = recordingFetcher([
            whoamiResponse(),
            roomMemberResponse(),
            roomEncryptionNotFoundResponse(),
            roomNameResponse(),
        ])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: '!abc123v12',
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({
            kind: 'success',
            value: { roomId: '!abc123v12', roomName: 'Announcements' },
        })
        expect(calls[1]!.url).toContain(`/rooms/${encodeURIComponent('!abc123v12')}/state/`)
    })
})

describe('Matrix publisher publishing', () => {
    it('publishes via send with a transaction ID and parses the event ID', async () => {
        const { calls, fetcher } = recordingFetcher([Response.json({ event_id: EVENT_ID })])
        const publisher = createMatrixPublisher({ fetcher })

        const outcome = await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello Matrix',
            transactionId: 'postdot-publication-1',
        })

        expect(outcome).toEqual({ type: 'published', externalId: EVENT_ID })
        expect(calls[0]!.url).toBe(
            `${HOMESERVER_URL}/_matrix/client/v3/rooms/${encodeURIComponent(ROOM_ID)}/send/m.room.message/postdot-publication-1`
        )
        expect(calls[0]!.init?.method).toBe('PUT')
        expect(new Headers(calls[0]!.init?.headers).get('authorization')).toBe(
            `Bearer ${ACCESS_TOKEN}`
        )
        expect(bodyOf(calls[0]!)).toEqual({ msgtype: 'm.text', body: 'Hello Matrix' })
    })

    it('generates a transaction ID when none is supplied', async () => {
        const { calls, fetcher } = recordingFetcher([Response.json({ event_id: EVENT_ID })])
        const publisher = createMatrixPublisher({ fetcher })
        await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello Matrix',
        })
        expect(calls[0]!.url).toContain('/send/m.room.message/')
        expect(calls[0]!.url).not.toContain('postdot-publication')
    })

    it('exposes publishMatrixMessage with an injected fetcher', async () => {
        const { fetcher } = recordingFetcher([Response.json({ event_id: EVENT_ID })])
        const outcome = await publishMatrixMessage({
            fetcher,
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Via helper',
        })
        expect(outcome).toMatchObject({ type: 'published', externalId: EVENT_ID })
    })

    it('rejects blank or overlong text and bad transaction IDs without calling Matrix', async () => {
        const { calls, fetcher } = recordingFetcher([])
        const publisher = createMatrixPublisher({ fetcher })

        for (const input of [
            { text: '   ' },
            { text: 'x'.repeat(4_001) },
            { text: 'ok', transactionId: 'has space' },
            { text: 'ok', transactionId: 'a/b' },
        ]) {
            const outcome = await publisher.publishMessage({
                homeserverUrl: HOMESERVER_URL,
                roomId: ROOM_ID,
                accessToken: ACCESS_TOKEN,
                ...input,
            })
            expect(outcome).toMatchObject({ type: 'permanent_failure', code: 'invalid_input' })
            expect(JSON.stringify(outcome)).not.toContain(ACCESS_TOKEN)
        }
        expect(calls).toHaveLength(0)
    })

    it('maps a missing event ID to an ambiguous outcome', async () => {
        const { fetcher } = recordingFetcher([Response.json({})])
        const publisher = createMatrixPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'missing_event_id' })
    })
})

describe('Matrix error classification', () => {
    const errorCases: Array<{
        readonly name: string
        readonly errcode: string
        readonly status: number
        readonly expected: Record<string, string>
    }> = [
        {
            name: 'M_UNKNOWN_TOKEN maps to authentication_required',
            errcode: 'M_UNKNOWN_TOKEN',
            status: 401,
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: 'M_MISSING_TOKEN maps to authentication_required',
            errcode: 'M_MISSING_TOKEN',
            status: 401,
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: 'M_FORBIDDEN maps to forbidden',
            errcode: 'M_FORBIDDEN',
            status: 403,
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'M_GUEST_ACCESS_FORBIDDEN maps to forbidden',
            errcode: 'M_GUEST_ACCESS_FORBIDDEN',
            status: 403,
            expected: { type: 'permanent_failure', code: 'forbidden' },
        },
        {
            name: 'M_USER_DEACTIVATED maps to authentication_required',
            errcode: 'M_USER_DEACTIVATED',
            status: 403,
            expected: { type: 'permanent_failure', code: 'authentication_required' },
        },
        {
            name: 'M_NOT_FOUND maps to not_found',
            errcode: 'M_NOT_FOUND',
            status: 404,
            expected: { type: 'permanent_failure', code: 'not_found' },
        },
        {
            name: 'M_LIMIT_EXCEEDED maps to retryable rate_limited',
            errcode: 'M_LIMIT_EXCEEDED',
            status: 429,
            expected: { type: 'retryable_failure', code: 'rate_limited' },
        },
        {
            name: 'M_TOO_LARGE maps to invalid_request',
            errcode: 'M_TOO_LARGE',
            status: 413,
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
        {
            name: 'M_BAD_JSON maps to invalid_request',
            errcode: 'M_BAD_JSON',
            status: 400,
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
        {
            name: 'M_NOT_JSON maps to invalid_request',
            errcode: 'M_NOT_JSON',
            status: 400,
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
        {
            name: 'M_INVALID_PARAM maps to invalid_request',
            errcode: 'M_INVALID_PARAM',
            status: 400,
            expected: { type: 'permanent_failure', code: 'invalid_request' },
        },
    ]

    for (const { name, errcode, status, expected } of errorCases) {
        it(`verification: ${name}`, async () => {
            const { fetcher } = recordingFetcher([matrixError(errcode, status)])
            const publisher = createMatrixPublisher({ fetcher })
            const result = await publisher.verifyConnection({
                homeserverUrl: HOMESERVER_URL,
                roomId: ROOM_ID,
                accessToken: ACCESS_TOKEN,
            })
            expect(result).toMatchObject({ kind: 'failure', outcome: expected })
            if (result.kind === 'failure') {
                expect(result.outcome.errorMessage).not.toContain(ACCESS_TOKEN)
            }
        })

        it(`publishing: ${name}`, async () => {
            const { fetcher } = recordingFetcher([matrixError(errcode, status)])
            const publisher = createMatrixPublisher({ fetcher })
            const outcome = await publisher.publishMessage({
                homeserverUrl: HOMESERVER_URL,
                roomId: ROOM_ID,
                accessToken: ACCESS_TOKEN,
                text: 'Hello',
            })
            expect(outcome).toMatchObject(expected)
            expect(JSON.stringify(outcome)).not.toContain(ACCESS_TOKEN)
        })
    }

    it('rate limit message includes retry_after_ms from the body', async () => {
        const { fetcher } = recordingFetcher([
            matrixError('M_LIMIT_EXCEEDED', 429, { retry_after_ms: 2_500 }),
        ])
        const publisher = createMatrixPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })
        expect(outcome.type).toBe('retryable_failure')
        if (outcome.type === 'retryable_failure') {
            expect(outcome.errorMessage).toContain('2500')
        }
    })

    it('rate limit prefers the Retry-After header over retry_after_ms', async () => {
        const response = Response.json(
            { errcode: 'M_LIMIT_EXCEEDED', error: 'limited', retry_after_ms: 2_500 },
            { status: 429, headers: { 'retry-after': '3' } }
        )
        const { fetcher } = recordingFetcher([response])
        const publisher = createMatrixPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })
        expect(outcome.type).toBe('retryable_failure')
        if (outcome.type === 'retryable_failure') {
            expect(outcome.errorMessage).toContain('3000')
            expect(outcome.errorMessage).not.toContain('2500')
        }
    })

    it('rate limit ignores a non-integer Retry-After header', async () => {
        const response = Response.json(
            { errcode: 'M_LIMIT_EXCEEDED', error: 'limited', retry_after_ms: 2_500 },
            { status: 429, headers: { 'retry-after': 'soon' } }
        )
        const { fetcher } = recordingFetcher([response])
        const publisher = createMatrixPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })
        expect(outcome.type).toBe('retryable_failure')
        if (outcome.type === 'retryable_failure') {
            expect(outcome.errorMessage).toContain('2500')
        }
    })

    it('rate limit message falls back to the Retry-After header', async () => {
        const response = Response.json(
            { errcode: 'M_LIMIT_EXCEEDED', error: 'limited' },
            { status: 429, headers: { 'retry-after': '3' } }
        )
        const { fetcher } = recordingFetcher([response])
        const publisher = createMatrixPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })
        expect(outcome.type).toBe('retryable_failure')
        if (outcome.type === 'retryable_failure') {
            expect(outcome.errorMessage).toContain('3000')
        }
    })

    it('maps bare HTTP statuses without an errcode', async () => {
        const cases: Array<{ readonly status: number; readonly expected: Record<string, string> }> =
            [
                {
                    status: 401,
                    expected: { type: 'permanent_failure', code: 'authentication_required' },
                },
                { status: 403, expected: { type: 'permanent_failure', code: 'forbidden' } },
                { status: 404, expected: { type: 'permanent_failure', code: 'not_found' } },
                { status: 413, expected: { type: 'permanent_failure', code: 'invalid_request' } },
            ]
        for (const { status, expected } of cases) {
            const { fetcher } = recordingFetcher([Response.json({}, { status })])
            const publisher = createMatrixPublisher({ fetcher })
            const outcome = await publisher.publishMessage({
                homeserverUrl: HOMESERVER_URL,
                roomId: ROOM_ID,
                accessToken: ACCESS_TOKEN,
                text: 'Hello',
            })
            expect(outcome).toMatchObject(expected)
        }
    })

    it('verification: server failure maps to retryable provider_failure', async () => {
        const { fetcher } = recordingFetcher([new Response(null, { status: 500 })])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })
    })

    it('publishing: server failure maps to ambiguous provider_failure', async () => {
        const { fetcher } = recordingFetcher([new Response(null, { status: 503 })])
        const publisher = createMatrixPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'provider_failure' })
    })

    it('publishing: redirect maps to ambiguous', async () => {
        const { fetcher } = recordingFetcher([new Response(null, { status: 302 })])
        const publisher = createMatrixPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'unexpected_response' })
    })

    it('verification: redirect maps to retryable provider_failure', async () => {
        const { fetcher } = recordingFetcher([new Response(null, { status: 302 })])
        const publisher = createMatrixPublisher({ fetcher })
        const result = await publisher.verifyConnection({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
        })
        expect(result).toMatchObject({
            kind: 'failure',
            outcome: { type: 'retryable_failure', code: 'provider_failure' },
        })
    })

    it('publishing: network failure maps to ambiguous network_failure without the token', async () => {
        const fetcher: MatrixFetcher = async () => {
            throw new TypeError('fetch failed')
        }
        const publisher = createMatrixPublisher({ fetcher })
        const outcome = await publisher.publishMessage({
            homeserverUrl: HOMESERVER_URL,
            roomId: ROOM_ID,
            accessToken: ACCESS_TOKEN,
            text: 'Hello',
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
        expect(JSON.stringify(outcome)).not.toContain(ACCESS_TOKEN)
    })
})
