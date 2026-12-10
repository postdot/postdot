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
            expect(await store.revokeTokenByAnyHash('refresh-1', now + 1_000)).toBe(true)
            expect(await store.getAccessTokenContext('access-1', now + 2_000)).toBeNull()
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
