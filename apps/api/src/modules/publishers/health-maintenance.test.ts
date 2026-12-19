import { describe, expect, test } from 'bun:test'

import type { ProviderConnectionPolicy, PublisherCredential } from '@postdot/core'
import type {
    ConnectionMaintenanceRecord,
    PublisherCredentialRefreshContext,
    ReplacePublisherCredentialTokensResult,
} from '@postdot/db'
import { InstagramOAuthError } from '@postdot/instagram'
import type { ThreadsFetcher } from '@postdot/threads'

import { createConnectionMaintainer } from './health-maintenance'
import type { PublisherRuntime } from './runtime'

const day = 24 * 60 * 60 * 1000
const now = 1_800_000_000_000

const instagramPolicy: ProviderConnectionPolicy = {
    providerId: 'instagram',
    refresh: 'access_token',
    accessTokenLifetimeMs: 60 * day,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}

const threadsPolicy: ProviderConnectionPolicy = {
    ...instagramPolicy,
    providerId: 'threads',
}

const youtubePolicy: ProviderConnectionPolicy = {
    providerId: 'youtube',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 60 * 60 * 1000,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: false,
    refreshExtendsGrant: true,
    maximumIdleMs: 30 * day,
    keepAlive: null,
}

const xPolicy: ProviderConnectionPolicy = {
    providerId: 'x',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 2 * 60 * 60 * 1000,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: null,
    keepAlive: null,
}

interface RenewalFake {
    readonly replaced: { readonly accessToken: string; readonly refreshToken?: string | null }[]
    readonly markedReconnectRequired: () => number
    readonly publisher: PublisherRuntime
}

function renewalFake(input: {
    readonly providerId: string
    readonly accessToken?: string
    readonly refreshToken?: string | null
    readonly providerSession?: string | null
    readonly expiresAt?: number | null
    readonly replaceKind?: ReplacePublisherCredentialTokensResult['kind']
    readonly instagramRefresh?: () => Promise<unknown>
    readonly resolveXOAuth?: () => Promise<unknown>
}): RenewalFake {
    const replaced: RenewalFake['replaced'] = []
    let marked = 0
    const credential: PublisherCredential = {
        id: 'credential-1',
        projectId: 'project-1',
        providerId: input.providerId,
        providerApplicationId: 'application-1',
        externalAccountId: 'account-1',
        externalAccountName: 'Account One',
        scopes: [],
        state: 'active',
        expiresAt: input.expiresAt === undefined ? now + 20 * day : input.expiresAt,
        connectedByActorId: 'actor-1',
        createdAt: now - 40 * day,
        updatedAt: now - 40 * day,
    }
    const context: PublisherCredentialRefreshContext = {
        credential,
        now: () => now,
        secrets: {
            accessToken: input.accessToken ?? 'stored-access-token',
            refreshToken: input.refreshToken === undefined ? null : input.refreshToken,
            providerSession: input.providerSession ?? null,
        },
        async replaceTokens(value) {
            replaced.push(value)
            const kind = input.replaceKind ?? 'updated'
            return kind === 'updated'
                ? { kind, credential, revision: 4 }
                : { kind: kind as 'conflict' | 'not_found' }
        },
        async markReconnectRequired() {
            marked += 1
            return 4
        },
    }
    const publisher = {
        credentialStore: {
            async withPublisherCredentialRefresh(
                _projectId: string,
                _credentialId: string,
                operation: (context: PublisherCredentialRefreshContext | null) => Promise<unknown>
            ) {
                return operation(context)
            },
        },
        async resolveInstagramApplication() {
            return input.instagramRefresh === undefined
                ? undefined
                : { applicationId: 'application-1', oauth: { refresh: input.instagramRefresh } }
        },
        async resolveXOAuth() {
            return input.resolveXOAuth?.()
        },
        async resolveLinkedInOAuth() {
            return undefined
        },
    } as unknown as PublisherRuntime
    return { replaced, publisher, markedReconnectRequired: () => marked }
}

function record(providerId: string): ConnectionMaintenanceRecord {
    return {
        credentialId: 'credential-1',
        workspaceId: 'workspace-1',
        providerId,
        projectId: 'project-1',
        connectedByActorId: 'actor-1',
        revision: 3,
        hasRefreshToken: false,
        connectedAt: now - 40 * day,
        tokenExpiresAt: now + 20 * day,
        lastSuccessAt: null,
        lastMaintenanceAt: null,
        lastFailure: null,
        quota: null,
        refreshTokenIssuedAt: null,
        refreshTokenLifetimeMs: null,
        retryAfter: null,
        notifiedReason: null,
    }
}

const maintenance = { kind: 'refresh', because: 'expiring' } as const

describe('connection health maintainer', () => {
    test('instagram renews with the access token itself, never a missing refresh token', async () => {
        const session = JSON.stringify({
            version: 1,
            issuedAt: now - 40 * day,
            appScopedId: '12345',
            accountType: 'BUSINESS',
        })
        const fake = renewalFake({
            providerId: 'instagram',
            providerSession: session,
            instagramRefresh: async () => ({
                accessToken: 'renewed-access-token',
                tokenType: 'bearer',
                expiresInSeconds: 60 * 24 * 60 * 60,
                expiresAt: now + 60 * day,
                issuedAt: now,
            }),
        })
        const maintainer = createConnectionMaintainer(fake.publisher)
        const outcome = await maintainer.maintain({
            record: record('instagram'),
            maintenance,
            policy: instagramPolicy,
        })
        expect(outcome.outcome).toBe('refreshed')
        // The maintainer propagates the revision its replacement committed (record
        // revision 3, replacement committed 4) for the runtime's guarded health writes.
        expect(outcome.credentialRevision).toBe(4)
        expect(fake.replaced).toHaveLength(1)
        expect(fake.replaced[0]).toMatchObject({
            accessToken: 'renewed-access-token',
            refreshToken: null,
            expiresAt: now + 60 * day,
        })
        expect(
            JSON.parse((fake.replaced[0] as { providerSession?: string }).providerSession!)
        ).toMatchObject({
            issuedAt: now,
            appScopedId: '12345',
        })
    })

    test('an expired instagram token needs a reconnect and is never presented for renewal', async () => {
        let refreshCalls = 0
        const fake = renewalFake({
            providerId: 'instagram',
            expiresAt: now - day,
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: now - 61 * day,
                appScopedId: '12345',
                accountType: 'MEDIA_CREATOR',
            }),
            instagramRefresh: async () => {
                refreshCalls += 1
                throw new Error('must not be called')
            },
        })
        const maintainer = createConnectionMaintainer(fake.publisher)
        const outcome = await maintainer.maintain({
            record: record('instagram'),
            maintenance,
            policy: instagramPolicy,
        })
        expect(outcome.outcome).toBe('reconnect_required')
        expect(refreshCalls).toBe(0)
    })

    test('a unified instagram token is skipped as unsupported, not marked rejected', async () => {
        const fake = renewalFake({
            providerId: 'instagram',
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: now - 40 * day,
                appScopedId: '12345',
                accountType: 'BUSINESS',
                graphOrigin: 'https://graph.facebook.com',
            }),
            instagramRefresh: async () => {
                throw new Error('must not be called')
            },
        })
        const maintainer = createConnectionMaintainer(fake.publisher)
        const outcome = await maintainer.maintain({
            record: record('instagram'),
            maintenance,
            policy: instagramPolicy,
        })
        expect(outcome.outcome).toBe('unsupported')
        expect(fake.markedReconnectRequired()).toBe(0)
    })

    test('an instagram token the platform rejects is marked reconnect-required', async () => {
        const fake = renewalFake({
            providerId: 'instagram',
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: now - 40 * day,
                appScopedId: '12345',
                accountType: 'BUSINESS',
            }),
            instagramRefresh: async () => {
                throw new InstagramOAuthError('token_invalid')
            },
        })
        const maintainer = createConnectionMaintainer(fake.publisher)
        const outcome = await maintainer.maintain({
            record: record('instagram'),
            maintenance,
            policy: instagramPolicy,
        })
        expect(outcome.outcome).toBe('reconnect_required')
        expect(outcome.credentialRevision).toBe(4)
        expect(fake.markedReconnectRequired()).toBe(1)
    })

    test('a renewal that loses the revision race is a benign conflict', async () => {
        const fake = renewalFake({
            providerId: 'instagram',
            replaceKind: 'conflict',
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: now - 40 * day,
                appScopedId: '12345',
                accountType: 'BUSINESS',
            }),
            instagramRefresh: async () => ({
                accessToken: 'renewed-access-token',
                tokenType: 'bearer',
                expiresInSeconds: 60 * 24 * 60 * 60,
                expiresAt: now + 60 * day,
                issuedAt: now,
            }),
        })
        const maintainer = createConnectionMaintainer(fake.publisher)
        const outcome = await maintainer.maintain({
            record: record('instagram'),
            maintenance,
            policy: instagramPolicy,
        })
        expect(outcome.outcome).toBe('conflict')
        expect(fake.markedReconnectRequired()).toBe(0)
    })

    test('threads renews with the access token itself', async () => {
        const fetcher: ThreadsFetcher = async () =>
            Response.json({
                access_token: 'long-lived-token',
                token_type: 'bearer',
                expires_in: 5_184_000,
            })
        const fake = renewalFake({
            providerId: 'threads',
            providerSession: JSON.stringify({
                version: 1,
                issuedAt: now - 40 * day,
                userId: '17841400008460056',
            }),
        })
        const maintainer = createConnectionMaintainer(fake.publisher, {
            accessTokenRenewalFetcher: fetcher,
        })
        const outcome = await maintainer.maintain({
            record: record('threads'),
            maintenance,
            policy: threadsPolicy,
        })
        expect(outcome.outcome).toBe('refreshed')
        expect(fake.replaced[0]).toMatchObject({
            accessToken: 'long-lived-token',
            refreshToken: null,
        })
    })

    test('a refresh-token provider this job cannot renew is unsupported, even without a refresh token', async () => {
        const fake = renewalFake({ providerId: 'youtube', refreshToken: null })
        const maintainer = createConnectionMaintainer(fake.publisher)
        const outcome = await maintainer.maintain({
            record: record('youtube'),
            maintenance,
            policy: youtubePolicy,
        })
        expect(outcome.outcome).toBe('unsupported')
    })

    test('a refresh-token provider with a grant but no stored refresh token needs a reconnect', async () => {
        const fake = renewalFake({
            providerId: 'x',
            refreshToken: null,
            resolveXOAuth: async () => ({
                authorizationServer: {},
                clientId: 'client-id',
                clientAuthentication: {},
            }),
        })
        const maintainer = createConnectionMaintainer(fake.publisher)
        const outcome = await maintainer.maintain({
            record: record('x'),
            maintenance,
            policy: xPolicy,
        })
        expect(outcome.outcome).toBe('reconnect_required')
    })
})
