import { describe, expect, it } from 'bun:test'

import { createOAuthStore, type OAuthGrantRecord } from './oauth-store'
import { closeTestDatabase, openTestDatabase } from './testing'

const now = 1_800_000_000_000

async function createFixture() {
    const opened = await openTestDatabase()
    await opened.database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('user-1', 'Ada', 'ada@postdot.test', 1, ?1, ?1)`
        )
        .run(now)
    return opened
}

function grant(overrides: Partial<OAuthGrantRecord> = {}): OAuthGrantRecord {
    return {
        id: 'grant-1',
        userId: 'user-1',
        clientId: 'client-1',
        clientName: 'Test client',
        projectIds: ['project-1'],
        capabilities: ['project:read', 'publication:manage'],
        scope: 'project:read publication:manage offline_access',
        resource: 'http://localhost:3000/mcp',
        createdAt: now,
        revokedAt: null,
        lastUsedAt: null,
        lastClient: null,
        ...overrides,
    }
}

describe('oauth store', () => {
    it('registers clients and approves an authorization request exactly once', async () => {
        const opened = await createFixture()
        try {
            const store = createOAuthStore(opened.database)
            await store.registerClient({
                clientId: 'client-1',
                clientSecretHash: null,
                name: 'Test client',
                redirectUris: ['http://localhost:9999/callback'],
                grantTypes: ['authorization_code', 'refresh_token'],
                responseTypes: ['code'],
                tokenEndpointAuthMethod: 'none',
                registrationTokenHash: 'reg-hash',
                createdAt: now,
            })
            expect((await store.getClient('client-1'))?.redirectUris).toEqual([
                'http://localhost:9999/callback',
            ])
            await store.createAuthorizationRequest({
                id: 'request-1',
                clientId: 'client-1',
                userId: null,
                redirectUri: 'http://localhost:9999/callback',
                state: 'state-1',
                codeChallenge: 'challenge-1',
                scope: 'offline_access',
                resource: null,
                status: 'pending',
                grantId: null,
                expiresAt: now + 600_000,
                createdAt: now,
                decidedAt: null,
            })
            const approved = await store.approveAuthorizationRequest({
                requestId: 'request-1',
                userId: 'user-1',
                grant: grant(),
                codeHash: 'code-hash',
                codeExpiresAt: now + 600_000,
                now,
            })
            expect(approved).toBe(true)
            const secondApproval = await store.approveAuthorizationRequest({
                requestId: 'request-1',
                userId: 'user-1',
                grant: grant({ id: 'grant-2' }),
                codeHash: 'code-hash-2',
                codeExpiresAt: now + 600_000,
                now,
            })
            expect(secondApproval).toBe(false)
            expect((await store.listGrantsForUser('user-1')).map(item => item.id)).toEqual([
                'grant-1',
            ])

            const consumed = await store.consumeAuthorizationCode('code-hash', now + 1_000)
            expect(consumed?.grantId).toBe('grant-1')
            expect(await store.consumeAuthorizationCode('code-hash', now + 2_000)).toBeNull()
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('rotates refresh tokens and revokes the grant when a retired token is reused', async () => {
        const opened = await createFixture()
        try {
            const store = createOAuthStore(opened.database)
            await store.registerClient({
                clientId: 'client-1',
                clientSecretHash: null,
                name: 'Test client',
                redirectUris: [],
                grantTypes: ['refresh_token'],
                responseTypes: ['code'],
                tokenEndpointAuthMethod: 'none',
                registrationTokenHash: null,
                createdAt: now,
            })
            await store.createDeviceRequest({
                deviceCodeHash: 'device-hash',
                userCodeHash: 'user-hash',
                clientId: 'client-1',
                clientName: 'Test client',
                scope: 'offline_access',
                resource: null,
                status: 'pending',
                userId: null,
                grantId: null,
                lastPolledAt: null,
                expiresAt: now + 600_000,
                createdAt: now,
                decidedAt: null,
            })
            expect(
                await store.approveDeviceRequest({
                    userCodeHash: 'user-hash',
                    userId: 'user-1',
                    grant: grant(),
                    now,
                })
            ).toBe(true)
            const consumed = await store.consumeDeviceRequest('device-hash', now + 1_000)
            expect(consumed?.grantId).toBe('grant-1')
            expect(await store.consumeDeviceRequest('device-hash', now + 2_000)).toBeNull()

            await store.issueTokenPair({
                id: 'token-1',
                grantId: 'grant-1',
                familyId: 'family-1',
                accessHash: 'access-1',
                refreshHash: 'refresh-1',
                accessExpiresAt: now + 3_600_000,
                refreshExpiresAt: now + 2_592_000_000,
                now,
            })
            expect((await store.getAccessTokenContext('access-1', now + 2_000))?.grant.id).toBe(
                'grant-1'
            )

            const rotated = await store.rotateRefreshToken({
                presentedRefreshHash: 'refresh-1',
                expectedClientId: 'client-1',
                newTokenId: 'token-2',
                newAccessHash: 'access-2',
                newRefreshHash: 'refresh-2',
                accessExpiresAt: now + 3_600_000,
                refreshExpiresAt: now + 2_592_000_000,
                now: now + 3_000,
            })
            expect(rotated).toBe('rotated')
            expect((await store.getAccessTokenContext('access-2', now + 4_000))?.grant.id).toBe(
                'grant-1'
            )

            const reused = await store.rotateRefreshToken({
                presentedRefreshHash: 'refresh-1',
                expectedClientId: 'client-1',
                newTokenId: 'token-3',
                newAccessHash: 'access-3',
                newRefreshHash: 'refresh-3',
                accessExpiresAt: now + 3_600_000,
                refreshExpiresAt: now + 2_592_000_000,
                now: now + 5_000,
            })
            expect(reused).toBe('reuse')
            expect(await store.getAccessTokenContext('access-2', now + 6_000)).toBeNull()
            expect(await store.listGrantsForUser('user-1')).toEqual([])
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('revokes a grant and its tokens together', async () => {
        const opened = await createFixture()
        try {
            const store = createOAuthStore(opened.database)
            await store.registerClient({
                clientId: 'client-1',
                clientSecretHash: null,
                name: 'Test client',
                redirectUris: [],
                grantTypes: [],
                responseTypes: ['code'],
                tokenEndpointAuthMethod: 'none',
                registrationTokenHash: null,
                createdAt: now,
            })
            await store.createDeviceRequest({
                deviceCodeHash: 'device-hash',
                userCodeHash: 'user-hash',
                clientId: 'client-1',
                clientName: 'Test client',
                scope: '',
                resource: null,
                status: 'pending',
                userId: null,
                grantId: null,
                lastPolledAt: null,
                expiresAt: now + 600_000,
                createdAt: now,
                decidedAt: null,
            })
            await store.approveDeviceRequest({
                userCodeHash: 'user-hash',
                userId: 'user-1',
                grant: grant(),
                now,
            })
            await store.issueTokenPair({
                id: 'token-1',
                grantId: 'grant-1',
                familyId: 'family-1',
                accessHash: 'access-1',
                refreshHash: 'refresh-1',
                accessExpiresAt: now + 3_600_000,
                refreshExpiresAt: now + 2_592_000_000,
                now,
            })
            const located = await store.getTokenGrantByAnyHash('refresh-1')
            expect(located).toEqual({
                grantId: 'grant-1',
                clientId: 'client-1',
                familyId: 'family-1',
            })
            await store.revokeTokenFamily(located!.familyId, now + 1_000)
            expect(await store.getAccessTokenContext('access-1', now + 2_000)).toBeNull()
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('sweeps expired requests, codes, device rows, tokens, and abandoned clients', async () => {
        const opened = await createFixture()
        try {
            const store = createOAuthStore(opened.database)
            await store.registerClient({
                clientId: 'abandoned-client',
                clientSecretHash: null,
                name: 'Abandoned',
                redirectUris: [],
                grantTypes: [],
                responseTypes: ['code'],
                tokenEndpointAuthMethod: 'none',
                registrationTokenHash: 'reg-hash',
                createdAt: now - 40 * 86_400_000,
            })
            await store.registerClient({
                clientId: 'live-client',
                clientSecretHash: null,
                name: 'Live',
                redirectUris: [],
                grantTypes: [],
                responseTypes: ['code'],
                tokenEndpointAuthMethod: 'none',
                registrationTokenHash: 'reg-hash',
                createdAt: now - 40 * 86_400_000,
            })
            await store.createAuthorizationRequest({
                id: 'expired-request',
                clientId: 'live-client',
                userId: null,
                redirectUri: 'http://localhost:9999/callback',
                state: null,
                codeChallenge: 'challenge',
                scope: '',
                resource: null,
                status: 'pending',
                grantId: null,
                expiresAt: now - 1_000,
                createdAt: now - 20_000,
                decidedAt: null,
            })
            await store.createDeviceRequest({
                deviceCodeHash: 'expired-device',
                userCodeHash: 'expired-user',
                clientId: 'live-client',
                clientName: 'Live',
                scope: '',
                resource: null,
                status: 'pending',
                userId: null,
                grantId: null,
                lastPolledAt: null,
                expiresAt: now - 1_000,
                createdAt: now - 20_000,
                decidedAt: null,
            })
            await store.approveDeviceRequest({
                userCodeHash: 'expired-user',
                userId: 'user-1',
                grant: grant({ clientId: 'live-client', clientName: 'Live' }),
                now: now - 30_000,
            })
            await store.issueTokenPair({
                id: 'expired-token',
                grantId: 'grant-1',
                familyId: 'family-1',
                accessHash: 'expired-access',
                refreshHash: 'expired-refresh',
                accessExpiresAt: now - 2_000,
                refreshExpiresAt: now - 1_000,
                now: now - 30_000,
            })
            expect(await store.countActiveGrants('user-1', 'live-client')).toBe(1)

            await store.sweepExpired(now)

            expect(await store.getClient('abandoned-client')).toBeNull()
            expect(await store.getClient('live-client')).not.toBeNull()
            expect(await store.getAuthorizationRequest('expired-request')).toBeNull()
            expect(await store.getDeviceRequestByDeviceCodeHash('expired-device')).toBeNull()
            expect(await store.getAccessTokenContext('expired-access', now)).toBeNull()
            // The grant itself survives the sweep; only dead protocol rows go.
            expect((await store.getGrant('grant-1'))?.id).toBe('grant-1')
        } finally {
            await closeTestDatabase(opened.database)
        }
    })

    it('lists a document client and prunes one whose use is over', async () => {
        const opened = await createFixture()
        try {
            const store = createOAuthStore(opened.database)
            const longAgo = now - 60 * 86_400_000
            const documentClientId = 'https://client.example.com/oauth/client-metadata.json'
            const documentClient = {
                clientSecretHash: null,
                name: 'Claude',
                redirectUris: ['http://localhost:9999/callback'],
                grantTypes: ['authorization_code', 'refresh_token'],
                responseTypes: ['code'],
                tokenEndpointAuthMethod: 'none',
                registrationTokenHash: null,
                createdAt: longAgo,
            }
            await store.registerClient({ clientId: documentClientId, ...documentClient })
            // Listing is not limited to the ids an operator minted.
            expect((await store.listClients()).map(client => client.clientId)).toContain(
                documentClientId
            )

            await store.createAuthorizationRequest({
                id: 'document-request',
                clientId: documentClientId,
                userId: null,
                redirectUri: 'http://localhost:9999/callback',
                state: null,
                codeChallenge: 'challenge',
                scope: 'project:read offline_access',
                resource: null,
                status: 'pending',
                grantId: null,
                expiresAt: longAgo + 600_000,
                createdAt: longAgo,
                decidedAt: null,
            })
            await store.approveAuthorizationRequest({
                requestId: 'document-request',
                userId: 'user-1',
                grant: grant({
                    id: 'document-grant',
                    clientId: documentClientId,
                    clientName: 'Claude',
                    createdAt: longAgo,
                }),
                codeHash: 'document-code',
                codeExpiresAt: longAgo + 600_000,
                now: longAgo,
            })

            // A client whose grant is over goes; one holding a live refresh token stays.
            await store.registerClient({ clientId: 'live-token-client', ...documentClient })
            await store.createAuthorizationRequest({
                id: 'live-request',
                clientId: 'live-token-client',
                userId: null,
                redirectUri: 'http://localhost:9999/callback',
                state: null,
                codeChallenge: 'challenge',
                scope: 'project:read offline_access',
                resource: null,
                status: 'pending',
                grantId: null,
                expiresAt: longAgo + 600_000,
                createdAt: longAgo,
                decidedAt: null,
            })
            await store.approveAuthorizationRequest({
                requestId: 'live-request',
                userId: 'user-1',
                grant: grant({
                    id: 'live-grant',
                    clientId: 'live-token-client',
                    createdAt: longAgo,
                }),
                codeHash: 'live-code',
                codeExpiresAt: longAgo + 600_000,
                now: longAgo,
            })
            await store.issueTokenPair({
                id: 'live-token',
                grantId: 'live-grant',
                familyId: 'live-family',
                accessHash: 'live-access',
                refreshHash: 'live-refresh',
                accessExpiresAt: now - 1_000,
                refreshExpiresAt: now + 30 * 86_400_000,
                now,
            })

            await store.sweepExpired(now)

            expect(await store.getClient(documentClientId)).toBeNull()
            expect(await store.getClient('live-token-client')).not.toBeNull()
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
