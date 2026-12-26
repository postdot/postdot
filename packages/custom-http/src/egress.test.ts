import { describe, expect, test } from 'bun:test'

import {
    createCustomHttpEndpointAuthorizer,
    CustomHttpPolicyError,
    normalizeCustomHttpEndpoint,
} from './egress'

const publicResolver = async () => [{ address: '8.8.8.8', family: 4 as const }]

describe('custom HTTP egress policy', () => {
    test('normalizes HTTPS endpoints with and without a base path', () => {
        expect(normalizeCustomHttpEndpoint('https://Example.test')).toEqual({
            url: new URL('https://Example.test/'),
            hostname: 'example.test',
            port: 443,
            scheme: 'https',
        })
        expect(normalizeCustomHttpEndpoint('https://Example.test/social/')).toEqual({
            url: new URL('https://Example.test/social'),
            hostname: 'example.test',
            port: 443,
            scheme: 'https',
        })
    })

    test('rejects credentials, query strings, and fragments', () => {
        expect(() => normalizeCustomHttpEndpoint('https://user:pass@example.test')).toThrow(
            'must not contain credentials'
        )
        expect(() => normalizeCustomHttpEndpoint('https://example.test/social?a=1')).toThrow(
            'must not contain a query or fragment'
        )
        expect(() => normalizeCustomHttpEndpoint('https://example.test/social#top')).toThrow(
            'must not contain a query or fragment'
        )
    })

    test('allows public HTTPS and rejects public HTTP', async () => {
        const authorizer = createCustomHttpEndpointAuthorizer({ resolveHostname: publicResolver })

        await expect(authorizer.authorize('https://example.test')).resolves.toMatchObject({
            hostname: 'example.test',
            scheme: 'https',
            selectedAddress: { address: '8.8.8.8', family: 4 },
        })
        await expect(authorizer.authorize('http://example.test')).rejects.toBeInstanceOf(
            CustomHttpPolicyError
        )
    })

    test('denies private addresses until the operator explicitly allows them', async () => {
        const resolver = async () => [{ address: '127.0.0.1', family: 4 as const }]
        const denied = createCustomHttpEndpointAuthorizer({ resolveHostname: resolver })
        await expect(denied.authorize('http://localhost')).rejects.toBeInstanceOf(
            CustomHttpPolicyError
        )

        const allowed = createCustomHttpEndpointAuthorizer({
            resolveHostname: resolver,
            privateDestinations: [
                { kind: 'cidr', cidr: '127.0.0.0/8', port: 80, schemes: ['http'] },
            ],
        })
        await expect(allowed.authorize('http://localhost')).resolves.toMatchObject({
            selectedAddress: { address: '127.0.0.1', family: 4 },
        })
    })

    test('rejects mixed public and private DNS answers without a hostname rule', async () => {
        const authorizer = createCustomHttpEndpointAuthorizer({
            resolveHostname: async () => [
                { address: '8.8.8.8', family: 4 },
                { address: '10.0.0.5', family: 4 },
            ],
            privateDestinations: [
                { kind: 'cidr', cidr: '10.0.0.0/8', port: 443, schemes: ['https'] },
            ],
        })

        await expect(authorizer.authorize('https://mixed.example.test')).rejects.toBeInstanceOf(
            CustomHttpPolicyError
        )
    })

    test('classifies IPv6 forms embedding a private IPv4 by that address', async () => {
        // NAT64 (64:ff9b::/96) and IPv4-compatible (::/96) carry the IPv4 in
        // the last 32 bits; 6to4 (2002::/16) in bits 16 to 47. All three
        // below embed 10.0.0.5 and must not pass as public IPv6.
        for (const address of ['64:ff9b::a00:5', '::a00:5', '2002:a00:5::']) {
            const authorizer = createCustomHttpEndpointAuthorizer({
                resolveHostname: async () => [{ address, family: 6 }],
            })
            await expect(
                authorizer.authorize('https://embedded.example.test')
            ).rejects.toBeInstanceOf(CustomHttpPolicyError)
        }
    })

    test('allows an embedded public IPv4 in NAT64 form', async () => {
        const authorizer = createCustomHttpEndpointAuthorizer({
            resolveHostname: async () => [{ address: '64:ff9b::808:808', family: 6 }],
        })

        await expect(authorizer.authorize('https://embedded.example.test')).resolves.toMatchObject({
            selectedAddress: { address: '64:ff9b::808:808', family: 6 },
        })
    })

    test('classifies IPv4-mapped IPv6 loopback as private', async () => {
        const authorizer = createCustomHttpEndpointAuthorizer({
            resolveHostname: async () => [{ address: '::ffff:127.0.0.1', family: 6 }],
            privateDestinations: [
                { kind: 'cidr', cidr: '127.0.0.0/8', port: 443, schemes: ['https'] },
            ],
        })

        await expect(authorizer.authorize('https://mapped.example.test')).rejects.toBeInstanceOf(
            CustomHttpPolicyError
        )
    })
})
