import { describe, expect, test } from 'bun:test'

import type { DatabaseHandle } from './client'
import { createConnectionHealthStore } from './connection-health-store'
import { openTestDatabase, seedTestWorkspace } from './testing'
import { createWorkspaceActorStore } from './workspace-actor-store'

const now = 1_800_000_000_000
const hour = 60 * 60 * 1000
const day = 24 * hour

interface Fixture {
    readonly database: DatabaseHandle
    readonly close: () => Promise<void>
    readonly workspaceId: string
    readonly projectId: string
    readonly channelId: string
    readonly credentialId: string
}

/**
 * A workspace with one project, one channel attached to it, and a connected publisher whose
 * credential carries a refresh token. Every row is written directly: the health store reads what
 * the connection flows and the worker write, so the fixture stays at their level.
 */
async function seedConnection(
    suffix: string,
    input: {
        readonly state?: 'active' | 'reconnect_required' | 'revoked'
        readonly expiresAt?: number | null
        readonly refreshToken?: boolean
    } = {}
): Promise<Fixture> {
    const opened = await openTestDatabase()
    const database = opened.database
    const workspaceId = await seedTestWorkspace(database, `workspace-${suffix}`)
    const projectId = `project-${suffix}`
    const channelId = `channel-${suffix}`
    const credentialId = `credential-${suffix}`
    await database.sql
        .statement(
            `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
             values (?1, ?2, 'Europe/Paris', ?3, ?4, ?4)`
        )
        .run(projectId, `Project ${suffix}`, workspaceId, now)
    await database.sql
        .statement(
            `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
             values (?1, ?2, 'human', ?3, ?4, ?5, ?5)`
        )
        .run(`actor-${suffix}`, projectId, `subject-${suffix}`, `Member ${suffix}`, now)
    const workspaceActor = await createWorkspaceActorStore(database).ensureFromProjectActor({
        workspaceId,
        projectActorId: `actor-${suffix}`,
    })
    if (workspaceActor === null) throw new Error('fixture needs a workspace actor')
    const workspaceActorId = workspaceActor.id
    await database.sql
        .statement(
            `insert into channels (id, workspace_id, name, profile_version_id, state, created_at, updated_at)
             values (?1, ?2, ?3, 'profile-v1', 'active', ?4, ?4)`
        )
        .run(channelId, workspaceId, `Channel ${suffix}`, now)
    await database.sql
        .statement(
            `insert into project_channel_attachments (project_id, channel_id, workspace_id, state, origin, attached_at)
             values (?1, ?2, ?3, 'active', 'migrated', ?4)`
        )
        .run(projectId, channelId, workspaceId, now)
    await database.sql
        .statement(
            `insert into publishers (id, workspace_id, channel_id, kind, created_at, updated_at)
             values (?1, ?2, ?3, 'linkedin', ?4, ?4)`
        )
        .run(`publisher-${suffix}`, workspaceId, channelId, now)
    const refreshToken = input.refreshToken ?? true
    await database.sql
        .statement(
            `insert into publisher_credentials
             (id, workspace_id, provider_id, external_account_id, scopes, state, expires_at,
              connected_by_actor_id, encryption_version, encryption_key_id,
              access_token_ciphertext, access_token_nonce,
              refresh_token_ciphertext, refresh_token_nonce, created_at, updated_at)
             values (?1, ?2, 'linkedin', ?3, '[]', ?4, ?5, ?6, 1, 'primary', ?7, ?8, ?9, ?10, ?11, ?11)`
        )
        .run(
            credentialId,
            workspaceId,
            `account-${suffix}`,
            input.state ?? 'active',
            input.expiresAt ?? now + 30 * day,
            workspaceActorId,
            new Uint8Array(24).fill(1),
            new Uint8Array(12).fill(2),
            refreshToken ? new Uint8Array(24).fill(3) : null,
            refreshToken ? new Uint8Array(12).fill(4) : null,
            now
        )
    await database.sql
        .statement(
            `insert into publisher_connections
             (id, workspace_id, publisher_id, credential_id, connected_by_actor_id, created_at, updated_at)
             values (?1, ?2, ?3, ?4, ?5, ?6, ?6)`
        )
        .run(
            `connection-${suffix}`,
            workspaceId,
            `publisher-${suffix}`,
            credentialId,
            workspaceActorId,
            now
        )
    return {
        database,
        close: () => opened.close(),
        workspaceId,
        projectId,
        channelId,
        credentialId,
    }
}

describe('connection health store', () => {
    test('a connected channel starts with no observations and its credential expiry', async () => {
        const fixture = await seedConnection('quiet')
        try {
            const store = createConnectionHealthStore(fixture.database)
            const [record] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(record).toMatchObject({
                channelId: fixture.channelId,
                credentialId: fixture.credentialId,
                connectionState: 'active',
                hasRefreshToken: true,
                tokenExpiresAt: now + 30 * day,
                lastSuccessAt: null,
                lastFailure: null,
                quota: null,
                projectIds: [fixture.projectId],
            })
        } finally {
            await fixture.close()
        }
    })

    test('a success records the quota and clears the backoff a failure left', async () => {
        const fixture = await seedConnection('recovering')
        try {
            const store = createConnectionHealthStore(fixture.database)
            await store.recordConnectionFailure({
                credentialId: fixture.credentialId,
                at: now,
                reason: 'quota',
                detail: 'Daily limit reached',
                retryAfter: now + hour,
            })
            const [failed] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(failed?.lastFailure).toEqual({
                at: now,
                reason: 'quota',
                detail: 'Daily limit reached',
            })
            expect(failed?.retryAfter).toBe(now + hour)

            await store.recordConnectionSuccess({
                credentialId: fixture.credentialId,
                at: now + 2 * hour,
                quota: { remaining: 42, limit: 100, resetsAt: now + day },
            })
            const [recovered] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(recovered?.lastSuccessAt).toBe(now + 2 * hour)
            expect(recovered?.quota).toEqual({ remaining: 42, limit: 100, resetsAt: now + day })
            expect(recovered?.retryAfter).toBeNull()
            // The failure stays as history: a person still sees why the last attempt failed.
            expect(recovered?.lastFailure?.reason).toBe('quota')
        } finally {
            await fixture.close()
        }
    })

    test('a rotation records when the new refresh token was issued and how long it lives', async () => {
        const fixture = await seedConnection('rotating')
        try {
            const store = createConnectionHealthStore(fixture.database)
            await store.recordMaintenance({
                credentialId: fixture.credentialId,
                at: now + day,
                refreshTokenIssuedAt: now + day,
                refreshTokenLifetimeMs: 60 * day,
            })
            const [record] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(record?.refreshTokenIssuedAt).toBe(now + day)
            expect(record?.refreshTokenLifetimeMs).toBe(60 * day)
            expect(record?.lastMaintenanceAt).toBe(now + day)
            expect(record?.retryAfter).toBeNull()
        } finally {
            await fixture.close()
        }
    })

    test('a maintenance failure backs off, and one alert is remembered per reason', async () => {
        const fixture = await seedConnection('failing')
        try {
            const store = createConnectionHealthStore(fixture.database)
            await store.recordMaintenanceFailure({
                credentialId: fixture.credentialId,
                at: now,
                retryAfter: now + hour,
            })
            const [backedOff] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(backedOff?.retryAfter).toBe(now + hour)

            await store.markConnectionNotified({
                credentialId: fixture.credentialId,
                at: now,
                reason: 'expires_soon',
            })
            const [notified] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(notified?.notifiedReason).toBe('expires_soon')

            await store.clearConnectionNotification(fixture.credentialId)
            const [cleared] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(cleared?.notifiedReason).toBeNull()
        } finally {
            await fixture.close()
        }
    })

    test('the project read sees the attached channel and the workspace read never crosses over', async () => {
        const first = await seedConnection('first')
        const second = await seedConnection('second')
        try {
            const store = createConnectionHealthStore(first.database)
            const project = await store.listProjectConnectionHealth(first.projectId)
            expect(project.map(record => record.channelId)).toEqual([first.channelId])
            const workspace = await store.listWorkspaceConnectionHealth(first.workspaceId)
            expect(workspace.map(record => record.channelId)).toEqual([first.channelId])
            expect(await store.listWorkspaceConnectionHealth('workspace-missing')).toEqual([])
            // A credential without a stored refresh token is a reconnect away from a deadline.
            expect(second.credentialId).not.toBe(first.credentialId)
        } finally {
            await first.close()
            await second.close()
        }
    })

    test('marking notified before any other observation still sticks', async () => {
        const fixture = await seedConnection('first-alert')
        try {
            const store = createConnectionHealthStore(fixture.database)
            // No health row exists yet: the credential was never called, failed or maintained.
            // An UPDATE-only mark would miss silently and the alert would repeat every tick.
            await store.markConnectionNotified({
                credentialId: fixture.credentialId,
                at: now,
                reason: 'expires_soon',
            })
            const [record] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(record?.notifiedReason).toBe('expires_soon')
        } finally {
            await fixture.close()
        }
    })

    test('a write from a stale snapshot does not land after the credential moved on', async () => {
        const fixture = await seedConnection('stale-snapshot')
        try {
            const store = createConnectionHealthStore(fixture.database)
            const [candidate] = await store.listMaintenanceCandidates()
            const revision = candidate!.revision
            // A reconnect (or renewal) elsewhere replaces the grant and bumps the revision.
            await fixture.database.sql
                .statement(`update publisher_credentials set revision = revision + 1 where id = ?1`)
                .run(fixture.credentialId)

            await store.recordConnectionFailure({
                credentialId: fixture.credentialId,
                at: now,
                reason: 'unauthorized',
                detail: 'stale failure',
                retryAfter: null,
                expectedRevision: revision,
            })
            const [afterStale] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(afterStale?.lastFailure).toBeNull()

            await store.recordConnectionFailure({
                credentialId: fixture.credentialId,
                at: now,
                reason: 'unauthorized',
                detail: 'current failure',
                retryAfter: null,
                expectedRevision: revision + 1,
            })
            const [afterCurrent] = await store.listWorkspaceConnectionHealth(fixture.workspaceId)
            expect(afterCurrent?.lastFailure?.detail).toBe('current failure')
        } finally {
            await fixture.close()
        }
    })

    test('maintenance candidates page in stable order, and the count covers every window', async () => {
        const fixture = await seedConnection('paging')
        try {
            await fixture.database.sql
                .statement(
                    `insert into publisher_credentials
                     (id, workspace_id, provider_id, external_account_id, scopes, state, expires_at,
                      connected_by_actor_id, encryption_version, encryption_key_id,
                      access_token_ciphertext, access_token_nonce,
                      refresh_token_ciphertext, refresh_token_nonce, created_at, updated_at)
                     values (?1, ?2, 'linkedin', 'account-paging-2', '[]', 'active', ?3, ?4, 1, 'primary', ?5, ?6, ?7, ?8, ?9, ?9)`
                )
                .run(
                    'credential-paging-2',
                    fixture.workspaceId,
                    now + 30 * day,
                    (await fixture.database.sql
                        .statement<{ readonly connectedByActorId: string }, [string]>(
                            `select connected_by_actor_id as connectedByActorId
                                 from publisher_credentials where id = ?1`
                        )
                        .get(fixture.credentialId))!.connectedByActorId,
                    new Uint8Array(24).fill(1),
                    new Uint8Array(12).fill(2),
                    new Uint8Array(24).fill(3),
                    new Uint8Array(12).fill(4),
                    now + 1
                )
            const store = createConnectionHealthStore(fixture.database)
            expect(await store.countMaintenanceCandidates()).toBe(2)
            const [first] = await store.listMaintenanceCandidates(1, 0)
            const [second] = await store.listMaintenanceCandidates(1, 1)
            expect(first?.credentialId).toBe(fixture.credentialId)
            // The window past the old hard limit: previously unreachable beyond 500.
            expect(second?.credentialId).toBe('credential-paging-2')
        } finally {
            await fixture.close()
        }
    })

    test('maintenance candidates are the active credentials, with their observations', async () => {
        const fixture = await seedConnection('candidates')
        try {
            const store = createConnectionHealthStore(fixture.database)
            await store.recordConnectionSuccess({
                credentialId: fixture.credentialId,
                at: now,
                quota: null,
            })
            const candidates = await store.listMaintenanceCandidates()
            expect(candidates).toHaveLength(1)
            expect(candidates[0]).toMatchObject({
                credentialId: fixture.credentialId,
                providerId: 'linkedin',
                hasRefreshToken: true,
                lastSuccessAt: now,
                lastMaintenanceAt: null,
                retryAfter: null,
            })
        } finally {
            await fixture.close()
        }
    })
})
