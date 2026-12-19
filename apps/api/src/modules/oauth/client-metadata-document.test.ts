import { describe, expect, it } from 'bun:test'

import type { CustomHttpRequest, CustomHttpRequester } from '@postdot/custom-http'

import {
    createClientMetadataResolver,
    isAllowedRedirectUri,
    readClientMetadataDocument,
    type ClientMetadataResolverOptions,
} from './client-metadata-document'

const clientId = 'https://client.example.com/oauth/client-metadata.json'
const documentUrl = clientId

function jsonResponse(body: unknown, init: ResponseInit = {}): Response {
    return new Response(JSON.stringify(body), {
        status: 200,
        headers: { 'content-type': 'application/json' },
        ...init,
    })
}

function metadata(overrides: Record<string, unknown> = {}): Record<string, unknown> {
    return {
        client_id: documentUrl,
        client_name: 'Claude',
        redirect_uris: ['https://claude.ai/api/mcp/auth_callback'],
        token_endpoint_auth_method: 'none',
        grant_types: ['authorization_code', 'refresh_token'],
        response_types: ['code'],
        ...overrides,
    }
}

function resolver(options: ClientMetadataResolverOptions = {}) {
    return createClientMetadataResolver({
        fetch: (async () => jsonResponse(metadata())) as unknown as typeof fetch,
        ...options,
    })
}

describe('client ID metadata documents', () => {
    it('reads a document into the client shape every surface already uses', async () => {
        const resolved = await resolver().resolve(clientId)
        expect(resolved.ok).toBe(true)
        if (!resolved.ok) return
        expect(resolved.client.clientId).toBe(clientId)
        expect(resolved.client.clientName).toBe('Claude')
        expect(resolved.client.redirectUris).toEqual(['https://claude.ai/api/mcp/auth_callback'])
    })

    it('refuses a client_id that is not an HTTPS URL', async () => {
        for (const [identity, reason] of [
            ['http://client.example.com/meta.json', 'insecure'],
            ['not-a-url', 'not_a_url'],
            ['https://user:secret@client.example.com/meta.json', 'credentials_in_url'],
            ['https://client.example.com/meta.json#fragment', 'fragment_not_allowed'],
        ] as const) {
            const one = resolver()
            const resolved = await one.resolve(identity)
            expect(resolved.ok).toBe(false)
            expect(one.lastRefusal(identity)).toBe(reason)
        }
    })

    it('refuses hosts that cannot serve a public client document', async () => {
        for (const identity of [
            'https://localhost/meta.json',
            'https://app.localhost/meta.json',
            'https://service.internal/meta.json',
            'https://127.0.0.1/meta.json',
            'https://10.0.0.5/meta.json',
            'https://169.254.169.254/latest/meta-data',
            'https://[::1]/meta.json',
            'https://192.168.1.10/meta.json',
        ]) {
            let fetched = false
            const one = createClientMetadataResolver({
                fetch: (async () => {
                    fetched = true
                    return jsonResponse(metadata())
                }) as unknown as typeof fetch,
            })
            expect((await one.resolve(identity)).ok).toBe(false)
            expect(one.lastRefusal(identity)).toBe('blocked_host')
            // The whole point: nothing leaves the process for a blocked host.
            expect(fetched).toBe(false)
        }
    })

    it('refuses a document that moves, fails, or answers slowly', async () => {
        const redirect = createClientMetadataResolver({
            fetch: (async () =>
                new Response(null, {
                    status: 302,
                    headers: { location: 'https://internal.example.com/meta.json' },
                })) as unknown as typeof fetch,
        })
        expect((await redirect.resolve(clientId)).ok).toBe(false)
        expect(redirect.lastRefusal(clientId)).toBe('redirected')

        const failing = createClientMetadataResolver({
            fetch: (async () => new Response('', { status: 500 })) as unknown as typeof fetch,
        })
        expect((await failing.resolve(clientId)).ok).toBe(false)
        expect(failing.lastRefusal(clientId)).toBe('fetch_failed')

        const timingOut = createClientMetadataResolver({
            fetch: (async () => {
                const error = new Error('timed out')
                error.name = 'TimeoutError'
                throw error
            }) as unknown as typeof fetch,
        })
        expect((await timingOut.resolve(clientId)).ok).toBe(false)
        expect(timingOut.lastRefusal(clientId)).toBe('timed_out')
    })

    it('refuses a body over the size cap without reading all of it', async () => {
        const oversized = createClientMetadataResolver({
            maxBytes: 64,
            fetch: (async () =>
                jsonResponse(metadata({ padding: 'x'.repeat(4096) }))) as unknown as typeof fetch,
        })
        expect((await oversized.resolve(clientId)).ok).toBe(false)
        expect(oversized.lastRefusal(clientId)).toBe('too_large')
    })

    it('refuses a document whose identity, redirects or client type do not fit', () => {
        const cases: readonly [Record<string, unknown>, string][] = [
            [{ client_id: 'https://other.example.com/meta.json' }, 'client_id_mismatch'],
            [{ redirect_uris: [] }, 'missing_redirect_uris'],
            [{ redirect_uris: 'https://claude.ai/cb' }, 'missing_redirect_uris'],
            [{ redirect_uris: ['http://evil.example.com/cb'] }, 'invalid_redirect_uri'],
            [{ redirect_uris: ['https://claude.ai/cb#fragment'] }, 'invalid_redirect_uri'],
            [{ token_endpoint_auth_method: 'client_secret_basic' }, 'confidential_client'],
            // A confidential preference is a refusal only when the client cannot
            // exchange as a public client at all.
            [
                {
                    token_endpoint_auth_method: 'private_key_jwt',
                    token_endpoint_auth_methods_supported: ['private_key_jwt'],
                },
                'confidential_client',
            ],
            [{ grant_types: ['client_credentials'] }, 'unsupported_grant'],
        ]
        for (const [overrides, reason] of cases) {
            const result = readClientMetadataDocument(metadata(overrides), documentUrl)
            expect(result.ok).toBe(false)
            if (!result.ok) expect(result.reason).toBe(reason as never)
        }
    })

    it('reads the documents Claude and ChatGPT publish', () => {
        // Both documents were read from the clients on 2026-12-18. ChatGPT prefers
        // private_key_jwt and lists a jwt-bearer grant, but it also supports none
        // for public-client token exchange, so it is read as a public client and
        // the grants it cannot use here are dropped, not refused (#548).
        const chatgpt = {
            client_id: 'https://chatgpt.com/oauth/client.json',
            client_uri: 'https://chatgpt.com/',
            redirect_uris: ['https://chatgpt.com/connector_platform_oauth_redirect'],
            client_name: 'ChatGPT',
            token_endpoint_auth_method: 'private_key_jwt',
            token_endpoint_auth_methods_supported: ['none', 'private_key_jwt'],
            grant_types: [
                'authorization_code',
                'refresh_token',
                'urn:ietf:params:oauth:grant-type:jwt-bearer',
            ],
            response_types: ['code'],
        }
        const acceptedChatgpt = readClientMetadataDocument(chatgpt, chatgpt.client_id)
        expect(acceptedChatgpt.ok).toBe(true)
        if (acceptedChatgpt.ok) {
            expect(acceptedChatgpt.client.clientName).toBe('ChatGPT')
            expect(acceptedChatgpt.client.grantTypes).toEqual([
                'authorization_code',
                'refresh_token',
            ])
            expect(acceptedChatgpt.client.redirectUris).toEqual([
                'https://chatgpt.com/connector_platform_oauth_redirect',
            ])
        }

        const claudeCode = {
            client_id: 'https://claude.ai/oauth/claude-code-client-metadata',
            client_name: 'Claude Code',
            client_uri: 'https://claude.ai',
            redirect_uris: ['http://localhost/callback', 'http://127.0.0.1/callback'],
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            application_type: 'native',
            token_endpoint_auth_method: 'none',
        }
        const accepted = readClientMetadataDocument(claudeCode, claudeCode.client_id)
        expect(accepted.ok).toBe(true)
        if (accepted.ok) {
            expect(accepted.client.clientName).toBe('Claude Code')
            expect(accepted.client.redirectUris).toEqual([
                'http://localhost/callback',
                'http://127.0.0.1/callback',
            ])
        }
    })

    it('accepts loopback redirects but never a fragment or a scheme downgrade', () => {
        expect(isAllowedRedirectUri('http://127.0.0.1:4118/callback')).toBe(true)
        expect(isAllowedRedirectUri('http://localhost/callback')).toBe(true)
        expect(isAllowedRedirectUri('http://localhost/callback#code')).toBe(false)
        expect(isAllowedRedirectUri('http://localhost.example.com/callback')).toBe(false)
        expect(isAllowedRedirectUri('javascript:alert(1)')).toBe(false)
    })

    it('caches a document, refreshes it when stale, and stays bounded', async () => {
        let fetches = 0
        let clock = 1_000
        const one = createClientMetadataResolver({
            now: () => clock,
            cacheTtlMs: 60_000,
            fetch: (async () => {
                fetches += 1
                return jsonResponse(metadata())
            }) as unknown as typeof fetch,
        })
        await one.resolve(clientId)
        await one.resolve(clientId)
        expect(fetches).toBe(1)

        clock += 60_001
        await one.resolve(clientId)
        expect(fetches).toBe(2)

        // A bounded cache evicts the oldest entry, so a document comes back only
        // while it is still one of the recent ones.
        let fetchesForThree = 0
        const bounded = createClientMetadataResolver({
            maxEntries: 2,
            fetch: (async (input: string | URL | Request) => {
                fetchesForThree += 1
                const url = typeof input === 'string' ? input : input.toString()
                return jsonResponse(metadata({ client_id: url }))
            }) as unknown as typeof fetch,
        })
        const second = 'https://client2.example.com/meta.json'
        const third = 'https://client3.example.com/meta.json'
        await bounded.resolve(clientId)
        await bounded.resolve(second)
        await bounded.resolve(clientId)
        expect(fetchesForThree).toBe(2)
        await bounded.resolve(third)
        await bounded.resolve(clientId)
        expect(fetchesForThree).toBe(4)
    })
})

describe('client ID metadata documents: the fetch refuses inward addresses and pins', () => {
    function networkResolver(addresses: readonly { address: string; family: 4 | 6 }[]): {
        one: ReturnType<typeof createClientMetadataResolver>
        requests: CustomHttpRequest[]
    } {
        const requests: CustomHttpRequest[] = []
        const requester: CustomHttpRequester = {
            request: async input => {
                requests.push(input)
                return {
                    status: 200,
                    headers: { 'content-type': 'application/json' },
                    body: JSON.stringify(metadata()),
                    bodyTruncated: false,
                }
            },
        }
        const one = createClientMetadataResolver({
            resolveHostname: async () => addresses,
            requester,
        })
        return { one, requests }
    }

    it('refuses a host name that resolves to a loopback, private or mapped address', async () => {
        for (const address of [
            { address: '127.0.0.1', family: 4 as const },
            { address: '10.0.0.5', family: 4 as const },
            { address: '172.16.0.9', family: 4 as const },
            { address: '192.168.1.10', family: 4 as const },
            { address: '100.64.0.1', family: 4 as const },
            { address: '::1', family: 6 as const },
            { address: 'fd00::1', family: 6 as const },
            { address: 'fe80::1', family: 6 as const },
            { address: '::ffff:127.0.0.1', family: 6 as const },
            { address: '64:ff9b::127.0.0.1', family: 6 as const },
        ]) {
            const { one, requests } = networkResolver([address])
            const resolved = await one.resolve(clientId)
            expect(resolved.ok).toBe(false)
            expect(one.lastRefusal(clientId)).toBe('blocked_host')
            // The whole point: nothing leaves the process for a restricted address.
            expect(requests).toHaveLength(0)
        }
    })

    it('refuses a host name that resolves to a cloud metadata address', async () => {
        for (const address of [
            { address: '169.254.169.254', family: 4 as const },
            { address: '169.254.170.2', family: 4 as const },
            { address: 'fd00:ec2::254', family: 6 as const },
        ]) {
            const { one, requests } = networkResolver([address])
            expect((await one.resolve(clientId)).ok).toBe(false)
            expect(one.lastRefusal(clientId)).toBe('blocked_host')
            expect(requests).toHaveLength(0)
        }
    })

    it('refuses when every resolved address is restricted even if one is public', async () => {
        // A host with both a public and a private address needs an operator rule;
        // with none configured the mixed answer is refused rather than risked.
        const { one, requests } = networkResolver([
            { address: '8.8.8.8', family: 4 },
            { address: '10.0.0.5', family: 4 },
        ])
        expect((await one.resolve(clientId)).ok).toBe(false)
        expect(one.lastRefusal(clientId)).toBe('blocked_host')
        expect(requests).toHaveLength(0)
    })

    it('fetches a public address and pins the connection to the verified one', async () => {
        const { one, requests } = networkResolver([{ address: '8.8.8.8', family: 4 }])
        const resolved = await one.resolve(clientId)
        expect(resolved.ok).toBe(true)
        expect(requests).toHaveLength(1)
        // The connection targets the verified address while keeping the host name.
        expect(requests[0]!.address).toEqual({ address: '8.8.8.8', family: 4 })
        expect(requests[0]!.url.hostname).toBe('client.example.com')
        expect(requests[0]!.url.pathname).toBe('/oauth/client-metadata.json')
    })

    it('does not resolve again between the check and the connect (rebinding)', async () => {
        // The name answers publicly for the check; a rebinding attacker would answer
        // inward on a second resolution. The connection must keep the verified address.
        let resolutions = 0
        const requests: CustomHttpRequest[] = []
        const requester: CustomHttpRequester = {
            request: async input => {
                requests.push(input)
                return {
                    status: 200,
                    headers: {},
                    body: JSON.stringify(metadata()),
                    bodyTruncated: false,
                }
            },
        }
        const one = createClientMetadataResolver({
            resolveHostname: async () => {
                resolutions += 1
                return resolutions === 1
                    ? [{ address: '8.8.8.8', family: 4 as const }]
                    : [{ address: '127.0.0.1', family: 4 as const }]
            },
            requester,
        })
        const resolved = await one.resolve(clientId)
        expect(resolved.ok).toBe(true)
        expect(resolutions).toBe(1)
        expect(requests[0]!.address.address).toBe('8.8.8.8')
    })
})
