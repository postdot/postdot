import { describe, expect, test } from 'bun:test'

import { xSetup } from '../x/setup'
import {
    mapProbeRejection,
    testProviderSetup,
    type ProviderSetupProbeFetch,
    type ProviderSetupProbeRequest,
} from './connection-test'
import type { ProviderSetupDeclaration } from './types'

const credentials = { clientId: 'client-id-value', clientSecret: 'client-secret-value' }
const publicUrl = 'https://postdot.example'

function declaration(overrides: Partial<ProviderSetupDeclaration> = {}): ProviderSetupDeclaration {
    return {
        providerId: 'synthetic',
        credential: 'application',
        callbackPath: '/api/oauth/synthetic/callback',
        scopes: ['read.all', 'write.all'],
        review: 'none',
        guide: 'x',
        probe: {
            mode: 'credentials',
            method: 'POST',
            url: 'https://platform.example/token',
            credentials: 'basic',
            grantType: 'client_credentials',
        },
        ...overrides,
    }
}

function respond(status: number, body: string) {
    return async () => ({ status, body })
}

function record(): { fetch: ProviderSetupProbeFetch; requests: ProviderSetupProbeRequest[] } {
    const requests: ProviderSetupProbeRequest[] = []
    return {
        requests,
        fetch: async request => {
            requests.push(request)
            return { status: 200, body: JSON.stringify({ access_token: 'token' }) }
        },
    }
}

describe('provider setup connection test', () => {
    test('names the callback as the step when this installation cannot be redirected to', async () => {
        // The detail is the address that was detected, or nothing when the
        // value is not an address at all; a problem code would read as noise.
        for (const [origin, detected] of [
            [null, null],
            [undefined, null],
            ['not a url', null],
            ['http://localhost:3000', 'http://localhost:3000'],
            ['http://postdot.example', 'http://postdot.example'],
        ] as const) {
            const fetch = respond(200, '{}')
            const result = await testProviderSetup({
                declaration: declaration(),
                credentials,
                publicUrl: origin,
                fetch,
            })
            expect(result).toEqual({
                providerId: 'synthetic',
                step: 'callback_mismatch',
                checked: 'configuration',
                detail: detected,
            })
        }
    })

    test('asks for nothing until an application is saved', async () => {
        const requests = record()
        const result = await testProviderSetup({
            declaration: declaration(),
            credentials: null,
            publicUrl,
            fetch: requests.fetch,
        })
        expect(result.step).toBe('not_configured')
        expect(requests.requests).toEqual([])
    })

    test('reports an unreachable platform when the request throws or the platform is down', async () => {
        const thrown = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: async () => {
                throw new Error('getaddrinfo ENOTFOUND platform.example')
            },
        })
        expect(thrown).toMatchObject({ step: 'unreachable', checked: 'credentials', detail: null })

        const refused = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(503, 'Service unavailable'),
        })
        expect(refused).toMatchObject({ step: 'unreachable', detail: 'Service unavailable' })

        const throttled = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(429, 'Too many requests'),
        })
        expect(throttled).toMatchObject({ step: 'unreachable' })
    })

    test('reads which credential the platform rejected from its own words', async () => {
        const secret = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(400, '{"error":{"message":"Error validating client secret."}}'),
        })
        expect(secret.step).toBe('wrong_secret')
        expect(secret.detail).toContain('Error validating client secret.')

        const clientId = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(400, '{"error":{"message":"Invalid app ID","code":1}}'),
        })
        expect(clientId.step).toBe('wrong_client_id')

        // A platform that refuses without naming the field points at the id.
        const ambiguous = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(401, 'Client authentication failed'),
        })
        expect(ambiguous.step).toBe('wrong_client_id')
        expect(ambiguous.detail).toBe('Client authentication failed')
    })

    test('names the review step when the platform closes the door', async () => {
        const meta = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(403, '{"error":{"message":"App not approved for this permission"}}'),
        })
        expect(meta.step).toBe('not_reviewed')

        const x = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(403, '{"title":"Client Forbidden","reason":"client-not-enrolled"}'),
        })
        expect(x.step).toBe('not_reviewed')

        const bare = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(403, ''),
        })
        expect(bare.step).toBe('not_reviewed')
    })

    test('names the scope the granted token lacks', async () => {
        const result = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(200, JSON.stringify({ access_token: 'token', scope: 'read.all' })),
        })
        expect(result).toMatchObject({ step: 'missing_scope', detail: 'write.all' })
    })

    test('is ready when the platform accepts the pair and every scope', async () => {
        const result = await testProviderSetup({
            declaration: declaration(),
            credentials,
            publicUrl,
            fetch: respond(
                200,
                JSON.stringify({ access_token: 'token', scope: 'write.all read.all' })
            ),
        })
        expect(result).toEqual({
            providerId: 'synthetic',
            step: 'ready',
            checked: 'credentials',
            detail: null,
        })
    })

    test('proves reachability where the platform offers no client-only grant', async () => {
        const reachability = declaration({
            credential: 'token',
            callbackPath: null,
            probe: {
                mode: 'reachability',
                method: 'GET',
                url: 'https://platform.example/',
                credentials: 'none',
                grantType: null,
            },
        })
        const answered = await testProviderSetup({
            declaration: reachability,
            credentials: null,
            publicUrl: null,
            fetch: respond(401, 'Unauthorized'),
        })
        expect(answered).toEqual({
            providerId: 'synthetic',
            step: 'ready',
            checked: 'reachability',
            detail: null,
        })

        const down = await testProviderSetup({
            declaration: reachability,
            credentials: null,
            publicUrl: null,
            fetch: respond(502, 'Bad gateway'),
        })
        expect(down).toMatchObject({ step: 'unreachable', detail: 'Bad gateway' })
    })

    test('sends the credentials the way the platform takes them', async () => {
        const basic = record()
        await testProviderSetup({
            declaration: xSetup,
            credentials,
            publicUrl,
            fetch: basic.fetch,
        })
        expect(basic.requests).toHaveLength(1)
        expect(basic.requests[0]).toMatchObject({
            method: 'POST',
            url: 'https://api.x.com/2/oauth2/token',
        })
        expect(basic.requests[0]?.headers.authorization).toBe(
            `Basic ${btoa('client-id-value:client-secret-value')}`
        )
        expect(new URLSearchParams(basic.requests[0]?.body ?? '').get('grant_type')).toBe(
            'client_credentials'
        )
        // The secret never travels in the body when the platform wants a header.
        expect(basic.requests[0]?.body).not.toContain('client-secret-value')

        const body = record()
        await testProviderSetup({
            declaration: declaration({
                probe: {
                    mode: 'credentials',
                    method: 'POST',
                    url: 'https://platform.example/token',
                    credentials: 'body',
                    grantType: 'client_credentials',
                },
            }),
            credentials,
            publicUrl,
            fetch: body.fetch,
        })
        const sent = new URLSearchParams(body.requests[0]?.body ?? '')
        expect(sent.get('client_id')).toBe('client-id-value')
        expect(sent.get('client_secret')).toBe('client-secret-value')
        expect(body.requests[0]?.headers.authorization).toBeUndefined()
    })

    test('maps a rejection the same way for every status it is read at', () => {
        expect(mapProbeRejection('insufficient permissions', 403)).toBe('missing_scope')
        expect(mapProbeRejection('access denied until review', 400)).toBe('not_reviewed')
        expect(mapProbeRejection('invalid client_secret', 401)).toBe('wrong_secret')
        expect(mapProbeRejection('unauthorized_client', 400)).toBe('wrong_client_id')
    })
})
