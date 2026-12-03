import { describe, expect, it } from 'bun:test'

import { providerApplicationPolicies } from '../../../apps/api/src/providers/registry'
import { createSecretCipher } from './encrypted-secret-crypto'
import { createProviderApplicationStore } from './provider-application-store'
import { closeTestDatabase, openTestDatabase } from './testing'

const now = 1_800_000_000_000

async function createFixture() {
    const database = (await openTestDatabase()).database
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values (?1, ?2, ?3, 1, ?4, ?4)`
        )
        .run('user-1', 'Postdot Operator', 'operator@postdot.test', now)

    let timestamp = now
    let sequence = 0
    const store = createProviderApplicationStore(database, {
        policies: providerApplicationPolicies,
        cipher: createSecretCipher({
            domain: 'postdot.provider-application',
            keyId: 'primary',
            key: new Uint8Array(32).fill(7),
        }),
        now: () => ++timestamp,
        createId: () => `application-${++sequence}`,
    })

    return { database, store }
}

describe('provider application store', () => {
    it('encrypts client secrets and only exposes safe metadata', async () => {
        const fixture = await createFixture()

        try {
            const secret = 'unique-provider-client-secret-for-file-scan'
            const result = await fixture.store.createProviderApplication({
                providerId: 'linkedin',
                name: 'Postdot LinkedIn',
                clientId: 'linkedin-client-id',
                clientSecret: secret,
                createdByUserId: 'user-1',
            })

            expect(result.kind).toBe('created')
            if (result.kind !== 'created') return
            expect(result.configuration).toMatchObject({
                providerId: 'linkedin',
                clientId: 'linkedin-client-id',
                isDefault: true,
                hasClientSecret: true,
            })
            expect(result.configuration).not.toHaveProperty('clientSecret')
            expect(await fixture.store.listProviderApplicationConfigurations()).toEqual([
                result.configuration,
            ])

            const resolved = await fixture.store.resolveProviderApplication('linkedin')
            expect(resolved?.clientSecret).toBe(secret)

            const stored = await fixture.database.sql
                .statement<{ ciphertext: Uint8Array }, []>(
                    `select client_secret_ciphertext as ciphertext
                     from provider_application_configurations`
                )
                .get()
            expect(stored).not.toBeNull()
            expect(Buffer.from(stored?.ciphertext ?? []).includes(Buffer.from(secret))).toBe(false)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('maintains one active default and promotes a fallback when disabling it', async () => {
        const fixture = await createFixture()

        try {
            const first = await fixture.store.createProviderApplication({
                providerId: 'linkedin',
                name: 'Primary LinkedIn',
                clientId: 'linkedin-client-1',
                clientSecret: 'linkedin-secret-1',
                createdByUserId: 'user-1',
            })
            const second = await fixture.store.createProviderApplication({
                providerId: 'linkedin',
                name: 'Secondary LinkedIn',
                clientId: 'linkedin-client-2',
                clientSecret: 'linkedin-secret-2',
                createdByUserId: 'user-1',
                isDefault: false,
            })

            expect(first.kind).toBe('created')
            expect(second.kind).toBe('created')
            if (first.kind !== 'created' || second.kind !== 'created') return

            await fixture.store.updateProviderApplication({
                id: second.configuration.id,
                isDefault: true,
            })
            expect((await fixture.store.resolveProviderApplication('linkedin'))?.id).toBe(
                second.configuration.id
            )

            await fixture.store.updateProviderApplication({
                id: second.configuration.id,
                state: 'disabled',
            })
            expect((await fixture.store.resolveProviderApplication('linkedin'))?.id).toBe(
                first.configuration.id
            )
            expect(
                (await fixture.store.listProviderApplicationConfigurations('linkedin')).filter(
                    configuration => configuration.isDefault
                )
            ).toHaveLength(1)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('keeps X quote posts off by default and accepts the setting only for X', async () => {
        const fixture = await createFixture()

        try {
            const created = await fixture.store.createProviderApplication({
                providerId: 'x',
                name: 'Postdot X',
                clientId: 'x-client-id',
                clientSecret: 'x-client-secret',
                createdByUserId: 'user-1',
            })
            if (created.kind !== 'created') throw new Error('X application was not created')
            expect(created.configuration.quotePostsEnabled).toBe(false)

            const enabled = await fixture.store.updateProviderApplication({
                id: created.configuration.id,
                quotePostsEnabled: true,
            })
            expect(enabled).toMatchObject({
                kind: 'updated',
                configuration: { quotePostsEnabled: true, hasClientSecret: true },
            })
            // Other edits keep the setting.
            expect(
                await fixture.store.updateProviderApplication({
                    id: created.configuration.id,
                    name: 'Postdot X Pro',
                })
            ).toMatchObject({ configuration: { quotePostsEnabled: true } })
            expect((await fixture.store.resolveProviderApplication('x'))?.quotePostsEnabled).toBe(
                true
            )
            expect(
                await fixture.store.updateProviderApplication({
                    id: created.configuration.id,
                    quotePostsEnabled: false,
                })
            ).toMatchObject({ configuration: { quotePostsEnabled: false } })

            await expect(
                fixture.store.createProviderApplication({
                    providerId: 'linkedin',
                    name: 'Postdot LinkedIn',
                    clientId: 'linkedin-client-id',
                    clientSecret: 'linkedin-secret',
                    quotePostsEnabled: true,
                    createdByUserId: 'user-1',
                })
            ).rejects.toThrow('does not accept quotePostsEnabled')
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('validates provider-specific configuration shapes', async () => {
        const fixture = await createFixture()

        try {
            const loopback = await fixture.store.createProviderApplication({
                providerId: 'bluesky',
                name: 'Postdot Bluesky local',
                clientMetadataUrl: null,
                createdByUserId: 'user-1',
            })
            expect(loopback.kind).toBe('created')
            if (loopback.kind !== 'created') return
            expect(loopback.configuration).toMatchObject({
                providerId: 'bluesky',
                clientMetadataUrl: null,
                oauthMode: 'loopback',
                handleResolver: 'https://bsky.social/',
                hasClientSecret: false,
            })

            await expect(
                fixture.store.createProviderApplication({
                    providerId: 'bluesky',
                    name: 'Invalid Bluesky',
                    clientMetadataUrl: 'http://localhost/client-metadata.json',
                    createdByUserId: 'user-1',
                })
            ).rejects.toThrow('clientMetadataUrl must use HTTPS')

            const result = await fixture.store.createProviderApplication({
                providerId: 'bluesky',
                name: 'Postdot Bluesky',
                clientMetadataUrl: 'https://postdot.example.test/client-metadata.json',
                createdByUserId: 'user-1',
            })
            expect(result.kind).toBe('created')
            if (result.kind !== 'created') return
            expect(result.configuration).toMatchObject({
                providerId: 'bluesky',
                clientId: null,
                clientMetadataUrl: 'https://postdot.example.test/client-metadata.json',
                oauthMode: 'web',
                handleResolver: 'https://bsky.social/',
                hasClientSecret: false,
            })

            const switched = await fixture.store.updateProviderApplication({
                id: result.configuration.id,
                clientMetadataUrl: null,
            })
            expect(switched.kind).toBe('updated')
            if (switched.kind !== 'updated') return
            expect(switched.configuration).toMatchObject({
                clientMetadataUrl: null,
                oauthMode: 'loopback',
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})

it('encrypts Facebook application secrets and rejects non-numeric application IDs', async () => {
    const { database, store } = await createFixture()
    try {
        await expect(
            store.createProviderApplication({
                providerId: 'facebook',
                name: 'Invalid',
                clientId: 'not-an-app-id',
                clientSecret: 'synthetic-secret',
                createdByUserId: 'user-1',
            })
        ).rejects.toThrow('Facebook application ID must be numeric')
        const saved = await store.createProviderApplication({
            providerId: 'facebook',
            name: 'Facebook',
            clientId: '12345',
            clientSecret: 'facebook-encrypted-secret',
            createdByUserId: 'user-1',
        })
        expect(saved.kind).toBe('created')
        expect(
            JSON.stringify(await store.listProviderApplicationConfigurations('facebook'))
        ).not.toContain('facebook-encrypted-secret')
        expect((await store.resolveProviderApplication('facebook'))?.clientSecret).toBe(
            'facebook-encrypted-secret'
        )
        expect(
            JSON.stringify(
                await database.sql
                    .statement('select * from provider_application_configurations')
                    .all()
            )
        ).not.toContain('facebook-encrypted-secret')
    } finally {
        await closeTestDatabase(database)
    }
})

it('encrypts Instagram application secrets and only exposes safe metadata', async () => {
    const { database, store } = await createFixture()
    try {
        const secret = 'instagram-encrypted-secret'
        const saved = await store.createProviderApplication({
            providerId: 'instagram',
            name: 'Postdot Instagram',
            clientId: '17841400000000000',
            clientSecret: secret,
            createdByUserId: 'user-1',
        })
        expect(saved.kind).toBe('created')
        if (saved.kind !== 'created') return
        expect(saved.configuration).toMatchObject({
            providerId: 'instagram',
            clientId: '17841400000000000',
            clientMetadataUrl: null,
            handleResolver: null,
            oauthMode: null,
            hasClientSecret: true,
            isDefault: true,
        })
        expect(saved.configuration).not.toHaveProperty('clientSecret')
        expect(
            JSON.stringify(await store.listProviderApplicationConfigurations('instagram'))
        ).not.toContain(secret)
        const stored = await database.sql
            .statement<{ ciphertext: Uint8Array }, []>(
                `select client_secret_ciphertext as ciphertext
                 from provider_application_configurations
                 where provider_id = 'instagram'`
            )
            .get()
        expect(stored).not.toBeNull()
        expect(Buffer.from(stored?.ciphertext ?? []).includes(Buffer.from(secret))).toBe(false)
        ;(await expect((await store.resolveProviderApplication('instagram'))?.clientSecret)).toBe(
            secret
        )
    } finally {
        await closeTestDatabase(database)
    }
})

it('rejects unusable Instagram application identifiers and public configuration fields', async () => {
    const { database, store } = await createFixture()
    try {
        for (const clientId of ['not-an-app-id', '0', '-12', '12.5', '0123', ' 1234']) {
            await expect(
                store.createProviderApplication({
                    providerId: 'instagram',
                    name: 'Invalid Instagram',
                    clientId,
                    clientSecret: 'synthetic-secret',
                    createdByUserId: 'user-1',
                })
            ).rejects.toThrow('Instagram application ID must be numeric')
        }
        await expect(
            store.createProviderApplication({
                providerId: 'instagram',
                name: 'Instagram',
                clientId: '12345',
                clientMetadataUrl: 'https://postdot.example.test/client-metadata.json',
                clientSecret: 'synthetic-secret',
                createdByUserId: 'user-1',
            })
        ).rejects.toThrow('instagram application configuration does not accept clientMetadataUrl')
        await expect(
            store.createProviderApplication({
                providerId: 'instagram',
                name: 'Instagram',
                clientId: '12345',
                handleResolver: 'https://bsky.social',
                clientSecret: 'synthetic-secret',
                createdByUserId: 'user-1',
            })
        ).rejects.toThrow('instagram application configuration does not accept handleResolver')
        await expect(
            store.createProviderApplication({
                providerId: 'instagram',
                name: 'Instagram',
                clientId: '12345',
                clientSecret: '   ',
                createdByUserId: 'user-1',
            })
        ).rejects.toThrow('clientSecret must not be blank')
    } finally {
        await closeTestDatabase(database)
    }
})

it('keeps Instagram defaults, secret preservation and disabling independent per provider', async () => {
    const { database, store } = await createFixture()
    try {
        const facebook = await store.createProviderApplication({
            providerId: 'facebook',
            name: 'Facebook',
            clientId: '12345',
            clientSecret: 'facebook-secret',
            createdByUserId: 'user-1',
        })
        const primary = await store.createProviderApplication({
            providerId: 'instagram',
            name: 'Primary Instagram',
            clientId: '10001',
            clientSecret: 'instagram-secret-1',
            createdByUserId: 'user-1',
        })
        const secondary = await store.createProviderApplication({
            providerId: 'instagram',
            name: 'Secondary Instagram',
            clientId: '10002',
            clientSecret: 'instagram-secret-2',
            createdByUserId: 'user-1',
        })
        expect(facebook.kind).toBe('created')
        expect(primary.kind).toBe('created')
        expect(secondary.kind).toBe('created')
        if (
            facebook.kind !== 'created' ||
            primary.kind !== 'created' ||
            secondary.kind !== 'created'
        )
            return

        expect((await store.resolveProviderApplication('instagram'))?.id).toBe(
            primary.configuration.id
        )
        expect(primary.configuration.isDefault).toBe(true)
        expect(secondary.configuration.isDefault).toBe(false)

        const renamed = await store.updateProviderApplication({
            id: primary.configuration.id,
            name: 'Renamed Instagram',
        })
        expect(renamed.kind).toBe('updated')
        if (renamed.kind !== 'updated') return
        expect(renamed.configuration.hasClientSecret).toBe(true)
        expect((await store.resolveProviderApplication('instagram'))?.clientSecret).toBe(
            'instagram-secret-1'
        )

        await store.updateProviderApplication({
            id: primary.configuration.id,
            state: 'disabled',
        })
        expect(
            await store.resolveProviderApplication('instagram', primary.configuration.id)
        ).toBeNull()
        expect((await store.resolveProviderApplication('instagram'))?.id).toBe(
            secondary.configuration.id
        )
        expect((await store.resolveProviderApplication('instagram'))?.clientSecret).toBe(
            'instagram-secret-2'
        )
        expect((await store.resolveProviderApplication('facebook'))?.id).toBe(
            facebook.configuration.id
        )
    } finally {
        await closeTestDatabase(database)
    }
})

it('reports active connected channel and project usage for a provider application', async () => {
    const { database, store } = await createFixture()

    try {
        expect(await store.getProviderApplicationUsage('missing-app')).toBeNull()

        const appOne = await store.createProviderApplication({
            providerId: 'linkedin',
            name: 'LinkedIn Primary',
            clientId: 'linkedin-1',
            clientSecret: 'secret-1',
            createdByUserId: 'user-1',
        })
        const appTwo = await store.createProviderApplication({
            providerId: 'linkedin',
            name: 'LinkedIn Secondary',
            clientId: 'linkedin-2',
            clientSecret: 'secret-2',
            createdByUserId: 'user-1',
        })
        expect(appOne.kind).toBe('created')
        expect(appTwo.kind).toBe('created')
        if (appOne.kind !== 'created' || appTwo.kind !== 'created') return

        expect(await store.getProviderApplicationUsage(appOne.configuration.id)).toEqual({
            connectedChannelCount: 0,
            projectCount: 0,
            projectNames: [],
        })

        // Seed workspace, projects, actors, profile version, channels, publishers, credentials, connections.
        await database.sql
            .statement(
                `insert into organization (id, name, slug, created_at)
                 values ('org-1', 'Main org', 'main-org', ?1)`
            )
            .run(now)
        await database.sql
            .statement(
                `insert into workspaces (id, organization_id, name, slug, created_at, updated_at)
                 values ('ws-1', 'org-1', 'Main workspace', 'main-workspace', ?1, ?1)`
            )
            .run(now)
        await database.sql
            .statement(
                `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
                 values
                   ('proj-b', 'Beta Launch', 'UTC', 'ws-1', ?1, ?1),
                   ('proj-a', 'Alpha Docs', 'UTC', 'ws-1', ?1, ?1),
                   ('proj-detached', 'Detached Project', 'UTC', 'ws-1', ?1, ?1)`
            )
            .run(now)
        await database.sql
            .statement(
                `insert into actors (id, project_id, workspace_id, kind, subject_id, display_name, created_at, updated_at)
                 values ('actor-1', null, 'ws-1', 'human', 'user-1', 'Operator', ?1, ?1)`
            )
            .run(now)
        await database.sql
            .statement(
                `insert into channels (id, workspace_id, name, profile_version_id, state, archived_at, created_at, updated_at)
                 values
                   ('ch-active-1', 'ws-1', 'Active 1', 'pv-1', 'active', null, ?1, ?1),
                   ('ch-reconnect', 'ws-1', 'Reconnect 2', 'pv-1', 'active', null, ?1, ?1),
                   ('ch-revoked', 'ws-1', 'Revoked 3', 'pv-1', 'active', null, ?1, ?1),
                   ('ch-archived', 'ws-1', 'Archived 4', 'pv-1', 'archived', ?1, ?1, ?1),
                   ('ch-other-app', 'ws-1', 'Other App 5', 'pv-1', 'active', null, ?1, ?1)`
            )
            .run(now)
        await database.sql
            .statement(
                `insert into project_channel_attachments (project_id, channel_id, workspace_id, state, origin, attached_by_actor_id, attached_at, detached_at)
                 values
                   ('proj-b', 'ch-active-1', 'ws-1', 'active', 'explicit', 'actor-1', ?1, null),
                   ('proj-a', 'ch-active-1', 'ws-1', 'active', 'explicit', 'actor-1', ?1, null),
                   ('proj-detached', 'ch-active-1', 'ws-1', 'detached', 'explicit', 'actor-1', ?1, ?1),
                   ('proj-a', 'ch-reconnect', 'ws-1', 'active', 'explicit', 'actor-1', ?1, null),
                   ('proj-a', 'ch-revoked', 'ws-1', 'active', 'explicit', 'actor-1', ?1, null),
                   ('proj-a', 'ch-archived', 'ws-1', 'active', 'explicit', 'actor-1', ?1, null),
                   ('proj-b', 'ch-other-app', 'ws-1', 'active', 'explicit', 'actor-1', ?1, null)`
            )
            .run(now)
        await database.sql
            .statement(
                `insert into publishers (id, workspace_id, channel_id, kind, created_at, updated_at)
                 values
                   ('pub-1', 'ws-1', 'ch-active-1', 'linkedin', ?1, ?1),
                   ('pub-2', 'ws-1', 'ch-reconnect', 'linkedin', ?1, ?1),
                   ('pub-3', 'ws-1', 'ch-revoked', 'linkedin', ?1, ?1),
                   ('pub-4', 'ws-1', 'ch-archived', 'linkedin', ?1, ?1),
                   ('pub-5', 'ws-1', 'ch-other-app', 'linkedin', ?1, ?1)`
            )
            .run(now)
        const ciphertext = new Uint8Array(24).fill(1)
        const nonce = new Uint8Array(12).fill(5)
        await database.sql
            .statement(
                `insert into publisher_credentials (
                    id, workspace_id, provider_id, external_account_id, scopes, state,
                    connected_by_actor_id, provider_application_id,
                    encryption_version, encryption_key_id, access_token_ciphertext, access_token_nonce,
                    created_at, updated_at
                 ) values
                   ('cred-1', 'ws-1', 'linkedin', 'acct-1', '[]', 'active', 'actor-1', ?1, 1, 'primary', ?4, ?5, ?3, ?3),
                   ('cred-2', 'ws-1', 'linkedin', 'acct-2', '[]', 'reconnect_required', 'actor-1', ?1, 1, 'primary', ?4, ?5, ?3, ?3),
                   ('cred-3', 'ws-1', 'linkedin', 'acct-3', '[]', 'revoked', 'actor-1', ?1, null, null, null, null, ?3, ?3),
                   ('cred-4', 'ws-1', 'linkedin', 'acct-4', '[]', 'active', 'actor-1', ?1, 1, 'primary', ?4, ?5, ?3, ?3),
                   ('cred-5', 'ws-1', 'linkedin', 'acct-5', '[]', 'active', 'actor-1', ?2, 1, 'primary', ?4, ?5, ?3, ?3)`
            )
            .run(appOne.configuration.id, appTwo.configuration.id, now, ciphertext, nonce)
        await database.sql
            .statement(
                `insert into publisher_connections (id, workspace_id, publisher_id, credential_id, connected_by_actor_id, created_at, updated_at)
                 values
                   ('conn-1', 'ws-1', 'pub-1', 'cred-1', 'actor-1', ?1, ?1),
                   ('conn-2', 'ws-1', 'pub-2', 'cred-2', 'actor-1', ?1, ?1),
                   ('conn-3', 'ws-1', 'pub-3', 'cred-3', 'actor-1', ?1, ?1),
                   ('conn-4', 'ws-1', 'pub-4', 'cred-4', 'actor-1', ?1, ?1),
                   ('conn-5', 'ws-1', 'pub-5', 'cred-5', 'actor-1', ?1, ?1)`
            )
            .run(now)

        // appOne has ch-active-1 (shared by proj-a and proj-b, detached from proj-detached)
        // and ch-reconnect (proj-a). ch-revoked and ch-archived are excluded.
        expect(await store.getProviderApplicationUsage(appOne.configuration.id)).toEqual({
            connectedChannelCount: 2,
            projectCount: 2,
            projectNames: ['Alpha Docs', 'Beta Launch'],
        })
        expect(await store.getProviderApplicationUsage(appTwo.configuration.id)).toEqual({
            connectedChannelCount: 1,
            projectCount: 1,
            projectNames: ['Beta Launch'],
        })
    } finally {
        await closeTestDatabase(database)
    }
})
