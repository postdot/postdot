import { describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createManualChannelProfile } from '@postdot/core'

import { closeDatabase, createDatabase } from './client'
import { createConnectionHealthStore } from './connection-health-store'
import { createManualStore } from './manual-store'
import { runMigrations } from './migrations'
import { createPublisherCredentialCipher } from './publisher-credential-crypto'
import { createPublisherCredentialStore } from './publisher-credential-store'
import { createPublisherStore } from './publisher-store'
import { describeSchema } from './sql/schema-introspection'
import { rotateStoredSecrets } from './stored-secret-rotation'
import {
    closeTestDatabase,
    fromDbRow,
    openTestDatabase,
    seedTestWorkspace,
    testEngine,
    type TestRow,
} from './testing'

const now = 1_800_000_000_000

async function createFixture() {
    const database = (await openTestDatabase()).database

    let timestamp = now
    let sequence = 0
    const manualStore = createManualStore(database, { now: () => timestamp })
    const project = await manualStore.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Credential Project',
        subjectId: 'user-1',
        displayName: 'Postdot Operator',
    })
    const cipher = createPublisherCredentialCipher({
        keyId: 'primary',
        key: new Uint8Array(32).fill(1),
    })
    const store = createPublisherCredentialStore(database, {
        cipher,
        now: () => ++timestamp,
        createId: () => `credential-${++sequence}`,
    })

    return { database, project, cipher, store }
}

describe('publisher credential store', () => {
    it.skipIf(testEngine === 'postgres')(
        'never writes plaintext token bytes to the SQLite file',
        async () => {
            const directory = await mkdtemp(join(tmpdir(), 'postdot-credentials-'))
            const databasePath = join(directory, 'postdot.sqlite')
            const database = createDatabase(databasePath)
            await runMigrations(database)
            let databaseClosed = false

            try {
                const manualStore = createManualStore(database, { now: () => now })
                const project = await manualStore.createProject({
                    workspaceId: await seedTestWorkspace(database),
                    name: 'Credential File',
                    subjectId: 'user-1',
                    displayName: 'Postdot Operator',
                })
                const store = createPublisherCredentialStore(database, {
                    cipher: createPublisherCredentialCipher({
                        keyId: 'primary',
                        key: new Uint8Array(32).fill(1),
                    }),
                })
                const accessToken = 'unique-plaintext-access-token-for-file-scan'
                const refreshToken = 'unique-plaintext-refresh-token-for-file-scan'
                const providerSession = 'unique-plaintext-provider-session-for-file-scan'

                expect(
                    (
                        await store.createPublisherCredential({
                            projectId: project.project.id,
                            connectedByActorId: project.actor.id,
                            providerId: 'linkedin',
                            externalAccountId: 'member-file',
                            accessToken,
                            refreshToken,
                            providerSession,
                        })
                    ).kind
                ).toBe('created')
                closeDatabase(database)
                databaseClosed = true

                const databaseBytes = Buffer.from(await Bun.file(databasePath).arrayBuffer())
                expect(databaseBytes.includes(Buffer.from(accessToken))).toBe(false)
                expect(databaseBytes.includes(Buffer.from(refreshToken))).toBe(false)
                expect(databaseBytes.includes(Buffer.from(providerSession))).toBe(false)
            } finally {
                if (!databaseClosed) closeDatabase(database)
                await rm(directory, { recursive: true, force: true })
            }
        }
    )

    it('rotates all secrets that share a publisher credential envelope', async () => {
        const { database, project, store } = await createFixture()
        try {
            const secrets = {
                accessToken: 'access-token',
                refreshToken: 'refresh-token',
                providerSession: '{"dpopJwk":"private-provider-state"}',
            }
            const result = await store.createPublisherCredential({
                projectId: project.project.id,
                connectedByActorId: project.actor.id,
                providerId: 'linkedin',
                externalAccountId: 'member-rotation',
                ...secrets,
            })
            if (result.kind !== 'created') throw new Error('Expected credential creation')
            const key = new Uint8Array(32).fill(2)
            const rotated = await rotateStoredSecrets(
                database,
                {
                    initialKeyId: 'primary',
                    keys: new Map([
                        ['primary', new Uint8Array(32).fill(1)],
                        ['rotated', key],
                    ]),
                },
                'rotated'
            )
            expect(rotated.remaining).toBe(0)
            const newStore = createPublisherCredentialStore(database, {
                cipher: createPublisherCredentialCipher({ keyId: 'rotated', key }),
                now: () => now,
            })
            const read = () =>
                newStore.resolvePublisherCredentialSecrets(project.project.id, result.credential.id)
            expect(await read()).toEqual(secrets)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('stores project-owned encrypted secrets while exposing metadata separately', async () => {
        const fixture = await createFixture()

        try {
            const result = await fixture.store.createPublisherCredential({
                projectId: fixture.project.project.id,
                connectedByActorId: fixture.project.actor.id,
                providerId: 'linkedin',
                externalAccountId: 'member-1',
                externalAccountName: 'Postdot Operator',
                scopes: ['w_member_social', 'openid'],
                accessToken: 'access-token-plaintext',
                refreshToken: 'refresh-token-plaintext',
                providerSession: '{"dpopJwk":"provider-session-plaintext"}',
                expiresAt: now + 60_000,
            })

            expect(result.kind).toBe('created')
            if (result.kind !== 'created') return
            // Attribution is a workspace actor snapshot whose provenance is the project actor.
            expect(
                (
                    await fixture.database.sql
                        .statement<{ origin: string }, [string]>(
                            'select origin_actor_id as origin from actors where id = ?'
                        )
                        .get(result.credential.connectedByActorId)
                )?.origin
            ).toBe(fixture.project.actor.id)
            expect(result.credential).toMatchObject({
                projectId: fixture.project.project.id,
                providerId: 'linkedin',
                externalAccountId: 'member-1',
                scopes: ['openid', 'w_member_social'],
                state: 'active',
            })
            expect(result.credential).not.toHaveProperty('accessToken')
            expect(result.credential).not.toHaveProperty('refreshToken')
            expect(result.credential).not.toHaveProperty('ciphertext')
            expect(
                await fixture.store.listPublisherCredentials(fixture.project.project.id)
            ).toEqual([result.credential])

            const stored = await fixture.database.sql
                .statement<
                    {
                        accessToken: Uint8Array
                        refreshToken: Uint8Array
                        providerSession: Uint8Array
                        encryptionKeyId: string
                    },
                    []
                >(`
                    select access_token_ciphertext as accessToken,
                           refresh_token_ciphertext as refreshToken,
                           provider_session_ciphertext as providerSession,
                           encryption_key_id as encryptionKeyId
                    from publisher_credentials
                `)
                .get()
            expect(stored?.encryptionKeyId).toBe('primary')
            expect(new TextDecoder().decode(stored?.accessToken)).not.toContain(
                'access-token-plaintext'
            )
            expect(new TextDecoder().decode(stored?.refreshToken)).not.toContain(
                'refresh-token-plaintext'
            )
            expect(new TextDecoder().decode(stored?.providerSession)).not.toContain(
                'provider-session-plaintext'
            )
            expect(
                await fixture.store.resolvePublisherCredentialSecrets(
                    fixture.project.project.id,
                    result.credential.id
                )
            ).toEqual({
                accessToken: 'access-token-plaintext',
                refreshToken: 'refresh-token-plaintext',
                providerSession: '{"dpopJwk":"provider-session-plaintext"}',
            })

            const duplicate = await fixture.store.createPublisherCredential({
                projectId: fixture.project.project.id,
                connectedByActorId: fixture.project.actor.id,
                providerId: 'linkedin',
                externalAccountId: 'member-1',
                accessToken: 'unused-token',
            })
            expect(duplicate).toEqual({
                kind: 'already_exists',
                credential: result.credential,
            })
            expect(
                (
                    await fixture.database.sql
                        .statement<TestRow>(
                            'select "publisher_credentials"."id" as "id", "publisher_credentials"."workspace_id" as "workspaceId", "publisher_credentials"."provider_id" as "providerId", "publisher_credentials"."external_account_id" as "externalAccountId", "publisher_credentials"."external_account_name" as "externalAccountName", "publisher_credentials"."scopes" as "scopes", "publisher_credentials"."state" as "state", "publisher_credentials"."expires_at" as "expiresAt", "publisher_credentials"."connected_by_actor_id" as "connectedByActorId", "publisher_credentials"."provider_application_id" as "providerApplicationId", "publisher_credentials"."encryption_version" as "encryptionVersion", "publisher_credentials"."encryption_key_id" as "encryptionKeyId", "publisher_credentials"."access_token_ciphertext" as "accessTokenCiphertext", "publisher_credentials"."access_token_nonce" as "accessTokenNonce", "publisher_credentials"."refresh_token_ciphertext" as "refreshTokenCiphertext", "publisher_credentials"."refresh_token_nonce" as "refreshTokenNonce", "publisher_credentials"."provider_session_ciphertext" as "providerSessionCiphertext", "publisher_credentials"."provider_session_nonce" as "providerSessionNonce", "publisher_credentials"."revision" as "revision", "publisher_credentials"."created_at" as "createdAt", "publisher_credentials"."updated_at" as "updatedAt" from "publisher_credentials"'
                        )
                        .all()
                ).map(row => fromDbRow<TestRow>(row, { scopes: 'json' }))
            ).toHaveLength(1)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('preserves workspace ownership independently from application users and source projects', async () => {
        const fixture = await createFixture()

        try {
            const created = await fixture.store.createPublisherCredential({
                projectId: fixture.project.project.id,
                connectedByActorId: fixture.project.actor.id,
                providerId: 'linkedin',
                externalAccountId: 'member-1',
                accessToken: 'access-token',
            })
            expect(created.kind).toBe('created')
            if (created.kind !== 'created') return

            const foreignKeys = (await describeSchema(fixture.database)).tables
                .publisher_credentials!.foreignKeys.map(key => /->(\w+)\(/.exec(key)![1])
                .sort()
            expect(foreignKeys).toEqual([
                'actors',
                'provider_application_configurations',
                'workspaces',
            ])
            expect(foreignKeys).not.toContain('user')
            expect(foreignKeys).not.toContain('account')

            // The credential belongs to the workspace: its source project is provenance, not its owner.
            await fixture.database.sql
                .statement('delete from "projects" where "projects"."id" = ?1')
                .run(fixture.project.project.id)
            expect(
                (
                    await fixture.database.sql
                        .statement<TestRow>(
                            'select "publisher_credentials"."id" as "id", "publisher_credentials"."workspace_id" as "workspaceId", "publisher_credentials"."provider_id" as "providerId", "publisher_credentials"."external_account_id" as "externalAccountId", "publisher_credentials"."external_account_name" as "externalAccountName", "publisher_credentials"."scopes" as "scopes", "publisher_credentials"."state" as "state", "publisher_credentials"."expires_at" as "expiresAt", "publisher_credentials"."connected_by_actor_id" as "connectedByActorId", "publisher_credentials"."provider_application_id" as "providerApplicationId", "publisher_credentials"."encryption_version" as "encryptionVersion", "publisher_credentials"."encryption_key_id" as "encryptionKeyId", "publisher_credentials"."access_token_ciphertext" as "accessTokenCiphertext", "publisher_credentials"."access_token_nonce" as "accessTokenNonce", "publisher_credentials"."refresh_token_ciphertext" as "refreshTokenCiphertext", "publisher_credentials"."refresh_token_nonce" as "refreshTokenNonce", "publisher_credentials"."provider_session_ciphertext" as "providerSessionCiphertext", "publisher_credentials"."provider_session_nonce" as "providerSessionNonce", "publisher_credentials"."revision" as "revision", "publisher_credentials"."created_at" as "createdAt", "publisher_credentials"."updated_at" as "updatedAt" from "publisher_credentials"'
                        )
                        .all()
                ).map(row => fromDbRow<TestRow>(row, { scopes: 'json' }))
            ).toHaveLength(1)
            await fixture.database.sql
                .statement('delete from "workspaces" where "workspaces"."id" = ?1')
                .run(fixture.project.project.workspaceId!)
            expect(
                (
                    await fixture.database.sql
                        .statement<TestRow>(
                            'select "publisher_credentials"."id" as "id", "publisher_credentials"."workspace_id" as "workspaceId", "publisher_credentials"."provider_id" as "providerId", "publisher_credentials"."external_account_id" as "externalAccountId", "publisher_credentials"."external_account_name" as "externalAccountName", "publisher_credentials"."scopes" as "scopes", "publisher_credentials"."state" as "state", "publisher_credentials"."expires_at" as "expiresAt", "publisher_credentials"."connected_by_actor_id" as "connectedByActorId", "publisher_credentials"."provider_application_id" as "providerApplicationId", "publisher_credentials"."encryption_version" as "encryptionVersion", "publisher_credentials"."encryption_key_id" as "encryptionKeyId", "publisher_credentials"."access_token_ciphertext" as "accessTokenCiphertext", "publisher_credentials"."access_token_nonce" as "accessTokenNonce", "publisher_credentials"."refresh_token_ciphertext" as "refreshTokenCiphertext", "publisher_credentials"."refresh_token_nonce" as "refreshTokenNonce", "publisher_credentials"."provider_session_ciphertext" as "providerSessionCiphertext", "publisher_credentials"."provider_session_nonce" as "providerSessionNonce", "publisher_credentials"."revision" as "revision", "publisher_credentials"."created_at" as "createdAt", "publisher_credentials"."updated_at" as "updatedAt" from "publisher_credentials"'
                        )
                        .all()
                ).map(row => fromDbRow<TestRow>(row, { scopes: 'json' }))
            ).toEqual([])
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('rotates tokens atomically, preserves refresh tokens, and detects conflicts', async () => {
        const fixture = await createFixture()

        try {
            const created = await fixture.store.createPublisherCredential({
                projectId: fixture.project.project.id,
                connectedByActorId: fixture.project.actor.id,
                providerId: 'linkedin',
                externalAccountId: 'member-1',
                accessToken: 'access-token-1',
                refreshToken: 'refresh-token-1',
                providerSession: 'provider-session-1',
                expiresAt: now + 60_000,
            })
            expect(created.kind).toBe('created')
            if (created.kind !== 'created') return

            // Both writers race from the same stored revision, read from the row
            // before either starts. Unconditional replaces would both succeed
            // whenever one loads after the other commits: the compare-and-swap on
            // revision is what makes exactly one conflict.
            const stored = await fixture.database.sql
                .statement<{ revision: number }, [string]>(
                    'select revision from publisher_credentials where id = ?1'
                )
                .get(created.credential.id)
            const staleRevision = Number(stored!.revision)
            const updates = await Promise.all([
                fixture.store.replacePublisherCredentialTokens({
                    projectId: fixture.project.project.id,
                    credentialId: created.credential.id,
                    accessToken: 'access-token-2',
                    refreshToken: 'refresh-token-2',
                    expiresAt: now + 120_000,
                    expectedRevision: staleRevision,
                }),
                fixture.store.replacePublisherCredentialTokens({
                    projectId: fixture.project.project.id,
                    credentialId: created.credential.id,
                    accessToken: 'access-token-competing',
                    refreshToken: 'refresh-token-competing',
                    expiresAt: now + 120_000,
                    expectedRevision: staleRevision,
                }),
            ])
            expect(updates.map(result => result.kind).sort()).toEqual(['conflict', 'updated'])
            // The losing order, forced sequentially: a writer holding the pre-race
            // revision still conflicts after the winner committed.
            const stale = await fixture.store.replacePublisherCredentialTokens({
                projectId: fixture.project.project.id,
                credentialId: created.credential.id,
                accessToken: 'access-token-stale',
                expiresAt: now + 120_000,
                expectedRevision: staleRevision,
            })
            expect(stale.kind).toBe('conflict')

            const secrets = await fixture.store.resolvePublisherCredentialSecrets(
                fixture.project.project.id,
                created.credential.id
            )
            expect(secrets).not.toBeNull()
            if (secrets === null) throw new Error('Expected active credential secrets')
            // The stored pair (access plus refresh) belongs to the winning writer:
            // no torn state where one writer's access token meets the other's refresh.
            const winner = updates.findIndex(result => result.kind === 'updated')
            expect(secrets.accessToken).toBe(['access-token-2', 'access-token-competing'][winner]!)
            expect(secrets.refreshToken).toBe(
                ['refresh-token-2', 'refresh-token-competing'][winner]!
            )
            expect(secrets.providerSession).toBe('provider-session-1')

            // Sibling coverage for callers that pass no expectedRevision (the
            // provider routes): the compare-and-swap still runs against the loaded
            // revision. Deterministic on SQLite, where both loads run before either
            // update can commit; on PostgreSQL the second load can legitimately
            // land after the first commit (the original flake), so this pair is
            // SQLite-only and the race above carries the PostgreSQL coverage.
            if (testEngine !== 'postgres') {
                const unconditional = await Promise.all([
                    fixture.store.replacePublisherCredentialTokens({
                        projectId: fixture.project.project.id,
                        credentialId: created.credential.id,
                        accessToken: 'access-token-unconditional-a',
                        expiresAt: now + 120_000,
                    }),
                    fixture.store.replacePublisherCredentialTokens({
                        projectId: fixture.project.project.id,
                        credentialId: created.credential.id,
                        accessToken: 'access-token-unconditional-b',
                        expiresAt: now + 120_000,
                    }),
                ])
                expect(unconditional.map(result => result.kind).sort()).toEqual([
                    'conflict',
                    'updated',
                ])
                const afterUnconditional = await fixture.store.resolvePublisherCredentialSecrets(
                    fixture.project.project.id,
                    created.credential.id
                )
                expect(afterUnconditional).not.toBeNull()
                if (afterUnconditional === null)
                    throw new Error('Expected active credential secrets')
                expect(['access-token-unconditional-a', 'access-token-unconditional-b']).toContain(
                    afterUnconditional.accessToken
                )
                // Neither unconditional writer passed a refresh token, so the
                // winner's refresh token from the race above is preserved.
                expect(afterUnconditional.refreshToken).toBe(secrets.refreshToken)
            }

            const removedRefresh = await fixture.store.replacePublisherCredentialTokens({
                projectId: fixture.project.project.id,
                credentialId: created.credential.id,
                accessToken: 'access-token-3',
                refreshToken: null,
                providerSession: 'provider-session-2',
                expiresAt: null,
            })
            expect(removedRefresh.kind).toBe('updated')
            expect(
                await fixture.store.resolvePublisherCredentialSecrets(
                    fixture.project.project.id,
                    created.credential.id
                )
            ).toEqual({
                accessToken: 'access-token-3',
                refreshToken: null,
                providerSession: 'provider-session-2',
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('serializes concurrent connection attempts for the same external account', async () => {
        const fixture = await createFixture()

        try {
            const input = {
                projectId: fixture.project.project.id,
                connectedByActorId: fixture.project.actor.id,
                providerId: 'linkedin',
                externalAccountId: 'member-1',
                accessToken: 'access-token',
            } as const
            const results = await Promise.all([
                fixture.store.createPublisherCredential(input),
                fixture.store.createPublisherCredential(input),
            ])

            expect(results.map(result => result.kind).sort()).toEqual(['already_exists', 'created'])
            expect(
                (
                    await fixture.database.sql
                        .statement<TestRow>(
                            'select "publisher_credentials"."id" as "id", "publisher_credentials"."workspace_id" as "workspaceId", "publisher_credentials"."provider_id" as "providerId", "publisher_credentials"."external_account_id" as "externalAccountId", "publisher_credentials"."external_account_name" as "externalAccountName", "publisher_credentials"."scopes" as "scopes", "publisher_credentials"."state" as "state", "publisher_credentials"."expires_at" as "expiresAt", "publisher_credentials"."connected_by_actor_id" as "connectedByActorId", "publisher_credentials"."provider_application_id" as "providerApplicationId", "publisher_credentials"."encryption_version" as "encryptionVersion", "publisher_credentials"."encryption_key_id" as "encryptionKeyId", "publisher_credentials"."access_token_ciphertext" as "accessTokenCiphertext", "publisher_credentials"."access_token_nonce" as "accessTokenNonce", "publisher_credentials"."refresh_token_ciphertext" as "refreshTokenCiphertext", "publisher_credentials"."refresh_token_nonce" as "refreshTokenNonce", "publisher_credentials"."provider_session_ciphertext" as "providerSessionCiphertext", "publisher_credentials"."provider_session_nonce" as "providerSessionNonce", "publisher_credentials"."revision" as "revision", "publisher_credentials"."created_at" as "createdAt", "publisher_credentials"."updated_at" as "updatedAt" from "publisher_credentials"'
                        )
                        .all()
                ).map(row => fromDbRow<TestRow>(row, { scopes: 'json' }))
            ).toHaveLength(1)
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('removes secret usability on reconnect-required and revocation states', async () => {
        const fixture = await createFixture()

        try {
            const created = await fixture.store.createPublisherCredential({
                projectId: fixture.project.project.id,
                connectedByActorId: fixture.project.actor.id,
                providerId: 'linkedin',
                externalAccountId: 'member-1',
                accessToken: 'access-token-1',
                refreshToken: 'refresh-token-1',
            })
            expect(created.kind).toBe('created')
            if (created.kind !== 'created') return

            expect(
                (
                    await fixture.store.markPublisherCredentialReconnectRequired(
                        fixture.project.project.id,
                        created.credential.id
                    )
                )?.state
            ).toBe('reconnect_required')
            expect(
                await fixture.store.resolvePublisherCredentialSecrets(
                    fixture.project.project.id,
                    created.credential.id
                )
            ).toBeNull()

            const reconnected = await fixture.store.replacePublisherCredentialTokens({
                projectId: fixture.project.project.id,
                credentialId: created.credential.id,
                accessToken: 'access-token-2',
                expiresAt: now + 60_000,
            })
            expect(reconnected.kind).toBe('updated')
            expect(
                await fixture.store.resolvePublisherCredentialSecrets(
                    fixture.project.project.id,
                    created.credential.id
                )
            ).toEqual({
                accessToken: 'access-token-2',
                refreshToken: 'refresh-token-1',
                providerSession: null,
            })

            const revoked = await fixture.store.revokePublisherCredential(
                fixture.project.project.id,
                created.credential.id
            )
            expect(revoked?.state).toBe('revoked')
            expect(
                await fixture.store.resolvePublisherCredentialSecrets(
                    fixture.project.project.id,
                    created.credential.id
                )
            ).toBeNull()

            const stored = (row =>
                row === null ? undefined : fromDbRow<TestRow>(row, { scopes: 'json' }))(
                await fixture.database.sql
                    .statement<TestRow>(
                        'select "publisher_credentials"."id" as "id", "publisher_credentials"."workspace_id" as "workspaceId", "publisher_credentials"."provider_id" as "providerId", "publisher_credentials"."external_account_id" as "externalAccountId", "publisher_credentials"."external_account_name" as "externalAccountName", "publisher_credentials"."scopes" as "scopes", "publisher_credentials"."state" as "state", "publisher_credentials"."expires_at" as "expiresAt", "publisher_credentials"."connected_by_actor_id" as "connectedByActorId", "publisher_credentials"."provider_application_id" as "providerApplicationId", "publisher_credentials"."encryption_version" as "encryptionVersion", "publisher_credentials"."encryption_key_id" as "encryptionKeyId", "publisher_credentials"."access_token_ciphertext" as "accessTokenCiphertext", "publisher_credentials"."access_token_nonce" as "accessTokenNonce", "publisher_credentials"."refresh_token_ciphertext" as "refreshTokenCiphertext", "publisher_credentials"."refresh_token_nonce" as "refreshTokenNonce", "publisher_credentials"."provider_session_ciphertext" as "providerSessionCiphertext", "publisher_credentials"."provider_session_nonce" as "providerSessionNonce", "publisher_credentials"."revision" as "revision", "publisher_credentials"."created_at" as "createdAt", "publisher_credentials"."updated_at" as "updatedAt" from "publisher_credentials"'
                    )
                    .get()
            )
            expect(stored).toMatchObject({
                state: 'revoked',
                encryptionVersion: null,
                encryptionKeyId: null,
                accessTokenCiphertext: null,
                accessTokenNonce: null,
                refreshTokenCiphertext: null,
                refreshTokenNonce: null,
                providerSessionCiphertext: null,
                providerSessionNonce: null,
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('reactivates a revoked credential with the scopes from a fresh grant', async () => {
        const fixture = await createFixture()

        try {
            const created = await fixture.store.createPublisherCredential({
                projectId: fixture.project.project.id,
                connectedByActorId: fixture.project.actor.id,
                providerId: 'bluesky',
                externalAccountId: 'did:plc:account-1',
                scopes: ['atproto'],
                accessToken: 'access-token-1',
            })
            expect(created.kind).toBe('created')
            if (created.kind !== 'created') return

            await fixture.store.revokePublisherCredential(
                fixture.project.project.id,
                created.credential.id
            )

            const reconnected = await fixture.store.replacePublisherCredentialTokens({
                projectId: fixture.project.project.id,
                credentialId: created.credential.id,
                scopes: ['blob:image/*', 'atproto', 'repo:app.bsky.feed.post?action=create'],
                accessToken: 'access-token-2',
                refreshToken: null,
                expiresAt: null,
            })

            expect(reconnected).toMatchObject({
                kind: 'updated',
                credential: {
                    state: 'active',
                    scopes: ['atproto', 'blob:image/*', 'repo:app.bsky.feed.post?action=create'],
                },
            })
            expect(
                await fixture.store.resolvePublisherCredentialSecrets(
                    fixture.project.project.id,
                    created.credential.id
                )
            ).toEqual({
                accessToken: 'access-token-2',
                refreshToken: null,
                providerSession: null,
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })

    it('fails closed when the database envelope or deployment key is wrong', async () => {
        const fixture = await createFixture()

        try {
            const created = await fixture.store.createPublisherCredential({
                projectId: fixture.project.project.id,
                connectedByActorId: fixture.project.actor.id,
                providerId: 'linkedin',
                externalAccountId: 'member-1',
                accessToken: 'access-token',
            })
            expect(created.kind).toBe('created')
            if (created.kind !== 'created') return

            const wrongKeyStore = createPublisherCredentialStore(fixture.database, {
                cipher: createPublisherCredentialCipher({
                    keyId: 'primary',
                    key: new Uint8Array(32).fill(2),
                }),
            })
            await expect(
                wrongKeyStore.resolvePublisherCredentialSecrets(
                    fixture.project.project.id,
                    created.credential.id
                )
            ).rejects.toMatchObject({
                code: 'decryption_failed',
            })

            const row = (row =>
                row === null ? undefined : fromDbRow<TestRow>(row, { scopes: 'json' }))(
                await fixture.database.sql
                    .statement<TestRow>(
                        'select "publisher_credentials"."id" as "id", "publisher_credentials"."workspace_id" as "workspaceId", "publisher_credentials"."provider_id" as "providerId", "publisher_credentials"."external_account_id" as "externalAccountId", "publisher_credentials"."external_account_name" as "externalAccountName", "publisher_credentials"."scopes" as "scopes", "publisher_credentials"."state" as "state", "publisher_credentials"."expires_at" as "expiresAt", "publisher_credentials"."connected_by_actor_id" as "connectedByActorId", "publisher_credentials"."provider_application_id" as "providerApplicationId", "publisher_credentials"."encryption_version" as "encryptionVersion", "publisher_credentials"."encryption_key_id" as "encryptionKeyId", "publisher_credentials"."access_token_ciphertext" as "accessTokenCiphertext", "publisher_credentials"."access_token_nonce" as "accessTokenNonce", "publisher_credentials"."refresh_token_ciphertext" as "refreshTokenCiphertext", "publisher_credentials"."refresh_token_nonce" as "refreshTokenNonce", "publisher_credentials"."provider_session_ciphertext" as "providerSessionCiphertext", "publisher_credentials"."provider_session_nonce" as "providerSessionNonce", "publisher_credentials"."revision" as "revision", "publisher_credentials"."created_at" as "createdAt", "publisher_credentials"."updated_at" as "updatedAt" from "publisher_credentials"'
                    )
                    .get()
            )
            if (row?.accessTokenCiphertext === null || row?.accessTokenCiphertext === undefined) {
                throw new Error('Expected encrypted access token')
            }
            const tampered = Buffer.from(row.accessTokenCiphertext)
            tampered[0] = (tampered[0] ?? 0) ^ 1
            await fixture.database.sql
                .statement('update "publisher_credentials" set "access_token_ciphertext" = ?1')
                .run(tampered)

            await expect(
                fixture.store.resolvePublisherCredentialSecrets(
                    fixture.project.project.id,
                    created.credential.id
                )
            ).rejects.toMatchObject({
                code: 'decryption_failed',
            })
        } finally {
            await closeTestDatabase(fixture.database)
        }
    })
})

describe('coordinated publisher credential renewal', () => {
    async function fixture() {
        const f = await createFixture()
        const result = await f.store.createPublisherCredential({
            projectId: f.project.project.id,
            connectedByActorId: f.project.actor.id,
            providerId: 'x',
            externalAccountId: 'account-1',
            accessToken: 'expired-access',
            refreshToken: 'single-use-refresh',
            expiresAt: now - 1,
        })
        if (result.kind !== 'created') throw new Error('Credential fixture failed')
        return { ...f, credential: result.credential }
    }

    it('renews one shared credential once across project contexts and store facades', async () => {
        const f = await fixture()
        try {
            const manual = createManualStore(f.database, { now: () => now })
            const target = await manual.createProject({
                workspaceId: f.project.project.workspaceId!,
                name: 'Shared renewal',
                subjectId: 'user-1',
                displayName: 'Operator',
            })
            const channel = (await manual.createChannel({
                projectId: f.project.project.id,
                subjectId: 'user-1',
                name: 'Shared account',
                profile: {
                    ...createManualChannelProfile(),
                    id: 'x',
                    execution: { kind: 'built_in', contractId: 'x', revision: 'text-v1' },
                },
            }))!
            const context = (await manual.sharedChannels.contextFor({
                subjectId: 'user-1',
                contextProjectId: f.project.project.id,
                authorization: {
                    authorizeProject: async () => true,
                    authorizeProjects: async projectIds =>
                        new Map(projectIds.map(projectId => [projectId, true])),
                    authorizeWorkspace: async () => false,
                    authorizeSharing: async () => true,
                },
            }))!
            expect(
                (
                    await manual.sharedChannels.attach(context, {
                        channelId: channel.id,
                        projectId: target.project.id,
                        expectedRevision: 1,
                    })
                ).kind
            ).toBe('changed')
            expect(
                (
                    await createPublisherStore(f.database, {
                        credentialRevoker: f.store,
                        connectionPolicies: {
                            x: {
                                defaultDestination: credential => ({
                                    type: 'account',
                                    id: credential.externalAccountId,
                                    name: credential.externalAccountName,
                                }),
                                validateDestination: destination => destination.type === 'account',
                            },
                        },
                    }).createPublisherConnection({
                        projectId: f.project.project.id,
                        channelId: channel.id,
                        subjectId: 'user-1',
                        kind: 'x',
                        credentialId: f.credential.id,
                    })
                ).kind
            ).toBe('created')
            const entered = Promise.withResolvers<void>()
            const release = Promise.withResolvers<void>()
            const secondStore = createPublisherCredentialStore(f.database, { cipher: f.cipher })
            let renewals = 0
            const prepare = (store: typeof f.store, projectId: string) =>
                store.withPublisherCredentialRefresh(projectId, f.credential.id, async context => {
                    expect(context).not.toBeNull()
                    if (!context) throw new Error('Missing context')
                    if (
                        context.credential.expiresAt !== null &&
                        context.credential.expiresAt <= now
                    ) {
                        renewals++
                        entered.resolve()
                        await release.promise
                        expect(
                            (
                                await context.replaceTokens({
                                    accessToken: 'fresh-access',
                                    refreshToken: 'rotated-refresh',
                                    expiresAt: now + 60000,
                                })
                            ).kind
                        ).toBe('updated')
                        return 'fresh-access'
                    }
                    return context.secrets.accessToken
                })
            const first = prepare(f.store, f.project.project.id)
            await entered.promise
            const second = prepare(secondStore, target.project.id)
            release.resolve()
            expect(await Promise.all([first, second])).toEqual(['fresh-access', 'fresh-access'])
            expect(renewals).toBe(1)
            expect(
                (
                    await secondStore.resolvePublisherCredentialSecrets(
                        target.project.id,
                        f.credential.id
                    )
                )?.refreshToken
            ).toBe('rotated-refresh')
            expect(
                (
                    await f.store.resolvePublisherCredentialSecrets(
                        f.project.project.id,
                        f.credential.id
                    )
                )?.refreshToken
            ).toBe('rotated-refresh')
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('does not block an unrelated account while renewal is waiting on a provider', async () => {
        const f = await fixture()
        try {
            const other = await f.store.createPublisherCredential({
                projectId: f.project.project.id,
                connectedByActorId: f.project.actor.id,
                providerId: 'x',
                externalAccountId: 'account-2',
                accessToken: 'other-access',
            })
            if (other.kind !== 'created') throw new Error('Other credential missing')
            const entered = Promise.withResolvers<void>()
            const release = Promise.withResolvers<void>()
            const first = f.store.withPublisherCredentialRefresh(
                f.project.project.id,
                f.credential.id,
                async () => {
                    entered.resolve()
                    await release.promise
                }
            )
            await entered.promise
            try {
                expect(
                    await f.store.withPublisherCredentialRefresh(
                        f.project.project.id,
                        other.credential.id,
                        async context => context?.secrets.accessToken
                    )
                ).toBe('other-access')
            } finally {
                release.resolve()
                await first
            }
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('cannot overwrite or mark a newer OAuth grant reconnect-required after a stale renewal', async () => {
        const f = await fixture()
        try {
            await f.store.withPublisherCredentialRefresh(
                f.project.project.id,
                f.credential.id,
                async context => {
                    if (!context) throw new Error('Missing context')
                    expect(
                        (
                            await f.store.replacePublisherCredentialTokens({
                                projectId: f.project.project.id,
                                credentialId: f.credential.id,
                                accessToken: 'new-owner-grant',
                                refreshToken: 'new-owner-refresh',
                                expiresAt: now + 60000,
                            })
                        ).kind
                    ).toBe('updated')
                    expect(
                        await context.replaceTokens({
                            accessToken: 'late-renewal',
                            expiresAt: now + 30000,
                        })
                    ).toEqual({ kind: 'conflict' })
                    await context.markReconnectRequired()
                }
            )
            expect(
                (await f.store.getPublisherCredential(f.project.project.id, f.credential.id))?.state
            ).toBe('active')
            expect(
                (
                    await f.store.resolvePublisherCredentialSecrets(
                        f.project.project.id,
                        f.credential.id
                    )
                )?.accessToken
            ).toBe('new-owner-grant')
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('cannot resurrect a credential revoked during renewal', async () => {
        const f = await fixture()
        try {
            await f.store.withPublisherCredentialRefresh(
                f.project.project.id,
                f.credential.id,
                async context => {
                    if (!context) throw new Error('Missing context')
                    await f.store.revokePublisherCredential(f.project.project.id, f.credential.id)
                    expect(
                        await context.replaceTokens({
                            accessToken: 'late-renewal',
                            expiresAt: null,
                        })
                    ).toEqual({ kind: 'conflict' })
                    await context.markReconnectRequired()
                }
            )
            expect(
                (await f.store.getPublisherCredential(f.project.project.id, f.credential.id))?.state
            ).toBe('revoked')
            expect(
                await f.store.resolvePublisherCredentialSecrets(
                    f.project.project.id,
                    f.credential.id
                )
            ).toBeNull()
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('cancels a queued caller without interrupting its predecessor or admitting its successor early', async () => {
        const f = await fixture()
        try {
            const entered = Promise.withResolvers<void>()
            const release = Promise.withResolvers<void>()
            const order: string[] = []
            const first = f.store.withPublisherCredentialRefresh(
                f.project.project.id,
                f.credential.id,
                async () => {
                    order.push('first')
                    entered.resolve()
                    await release.promise
                    order.push('first-done')
                }
            )
            await entered.promise
            const controller = new AbortController()
            const second = f.store.withPublisherCredentialRefresh(
                f.project.project.id,
                f.credential.id,
                async () => {
                    order.push('cancelled')
                },
                controller.signal
            )
            controller.abort(new Error('Caller stopped'))
            await expect(second).rejects.toThrow('Caller stopped')
            const third = f.store.withPublisherCredentialRefresh(
                f.project.project.id,
                f.credential.id,
                async () => {
                    order.push('third')
                }
            )
            expect(order).toEqual(['first'])
            release.resolve()
            await Promise.all([first, third])
            expect(order).toEqual(['first', 'first-done', 'third'])
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('releases ownership after failure and refuses unknown project scope', async () => {
        const f = await fixture()
        try {
            await expect(
                f.store.withPublisherCredentialRefresh(
                    f.project.project.id,
                    f.credential.id,
                    async () => {
                        throw new Error('Provider failed')
                    }
                )
            ).rejects.toThrow('Provider failed')
            expect(
                await f.store.withPublisherCredentialRefresh(
                    f.project.project.id,
                    f.credential.id,
                    async context => context?.secrets.accessToken
                )
            ).toBe('expired-access')
            expect(
                await f.store.withPublisherCredentialRefresh(
                    'unknown-project',
                    f.credential.id,
                    async context => context
                )
            ).toBeNull()
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    it('a fresh grant resets remembered health and re-anchors it; a renewal does not', async () => {
        const { database, project, store } = await createFixture()
        try {
            const created = await store.createPublisherCredential({
                projectId: project.project.id,
                connectedByActorId: project.actor.id,
                providerId: 'linkedin',
                externalAccountId: 'member-reconnect',
                accessToken: 'first-access',
                refreshToken: 'first-refresh',
                expiresAt: now + 30 * 24 * 60 * 60 * 1000,
            })
            expect(created.kind).toBe('created')
            if (created.kind !== 'created') return
            const credentialId = created.credential.id
            const health = createConnectionHealthStore(database)
            const anchor = now - 300 * 24 * 60 * 60 * 1000
            await health.recordConnectionFailure({
                credentialId,
                at: now,
                reason: 'unauthorized',
                detail: 'stale rejection',
                retryAfter: null,
            })
            await health.recordMaintenance({
                credentialId,
                at: now,
                refreshTokenIssuedAt: anchor,
                refreshTokenLifetimeMs: 365 * 24 * 60 * 60 * 1000,
            })
            await health.markConnectionNotified({
                credentialId,
                at: now,
                reason: 'expires_soon',
            })
            const readHealth = () =>
                database.sql
                    .statement<
                        {
                            readonly lastFailureReason: string | null
                            readonly notifiedReason: string | null
                            readonly refreshTokenIssuedAt: number | null
                            readonly refreshTokenLifetimeMs: number | null
                            readonly lastSuccessAt: number | null
                        },
                        [string]
                    >(
                        `select last_failure_reason as lastFailureReason,
                                notified_reason as notifiedReason,
                                refresh_token_issued_at as refreshTokenIssuedAt,
                                refresh_token_lifetime_ms as refreshTokenLifetimeMs,
                                last_success_at as lastSuccessAt
                         from publisher_credential_health where credential_id = ?1`
                    )
                    .get(credentialId)

            // An ordinary renewal carries its revision: history and anchor stay untouched, so
            // a fixed refresh-token lifetime is not extended by refreshing.
            const [before] = await health.listMaintenanceCandidates()
            const renewed = await store.replacePublisherCredentialTokens({
                projectId: project.project.id,
                credentialId,
                accessToken: 'renewed-access',
                expiresAt: now + 40 * 24 * 60 * 60 * 1000,
                expectedRevision: before!.revision,
            })
            expect(renewed.kind).toBe('updated')
            expect(await readHealth()).toMatchObject({
                lastFailureReason: 'unauthorized',
                notifiedReason: 'expires_soon',
                refreshTokenIssuedAt: anchor,
            })

            // A reconnect replaces the same stored credential without a revision: the stale
            // rejection and alert are forgotten and the deadline re-anchors at the reconnect.
            const reconnected = await store.replacePublisherCredentialTokens({
                projectId: project.project.id,
                credentialId,
                accessToken: 'reconnected-access',
                refreshToken: 'reconnected-refresh',
                expiresAt: now + 50 * 24 * 60 * 60 * 1000,
            })
            expect(reconnected.kind).toBe('updated')
            const credentialRow = await database.sql
                .statement<{ readonly updatedAt: number }, [string]>(
                    `select updated_at as updatedAt from publisher_credentials where id = ?1`
                )
                .get(credentialId)
            expect(await readHealth()).toEqual({
                lastFailureReason: null,
                notifiedReason: null,
                refreshTokenIssuedAt: credentialRow!.updatedAt,
                refreshTokenLifetimeMs: null,
                lastSuccessAt: credentialRow!.updatedAt,
            })
        } finally {
            await closeTestDatabase(database)
        }
    })
})
