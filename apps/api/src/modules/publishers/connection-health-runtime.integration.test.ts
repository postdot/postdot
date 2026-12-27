import { describe, expect, test } from 'bun:test'

import type { ChannelProfileDefinition, ProviderConnectionPolicy } from '@postdot/core'
import {
    createConnectionHealthStore,
    createEventJournalStore,
    createManualStore,
    createPublisherCredentialCipher,
    createPublisherCredentialStore,
    createPublisherStore,
    createWorkflowStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from '@postdot/db/testing'

import {
    createConnectionHealthRuntime,
    type ConnectionMaintainer,
    type ConnectionMaintenanceOutcome,
} from './connection-health-runtime'
import { createConnectionAttentionNotifier } from './health-maintenance'

const minute = 60 * 1000
const hour = 60 * minute
const day = 24 * hour
const issuedAt = 1_800_000_000_000

const policy: ProviderConnectionPolicy = {
    providerId: 'linkedin',
    refresh: 'refresh_token',
    accessTokenLifetimeMs: 2 * hour,
    refreshTokenLifetimeMs: null,
    refreshTokenRotates: true,
    refreshExtendsGrant: true,
    maximumIdleMs: 30 * day,
    keepAlive: null,
}

const linkedinProfile: ChannelProfileDefinition = {
    id: 'linkedin',
    version: 1,
    profileHash: 'sha256:linkedin-profile-v1',
    schemaHash: 'sha256:linkedin-schema-v1',
    origin: 'built_in',
    contentSchema: {
        type: 'object',
        properties: { commentary: { type: 'string', minLength: 1, maxLength: 3000 } },
        required: ['commentary'],
        additionalProperties: false,
    },
    fieldBindings: [{ id: 'commentary', semantic: 'primary_text', path: '/commentary' }],
    capabilities: {
        revision: 'linkedin-v1',
        textFields: [
            {
                bindingId: 'commentary',
                acceptedSourceFormats: ['plain_text', 'markdown'],
                maxLength: 3000,
            },
        ],
        mediaFields: [],
        relations: [],
    },
    execution: { kind: 'built_in', contractId: 'linkedin', revision: 'text-v1' },
}

type Behavior = 'refresh' | 'reject' | 'stale_mark' | 'refresh_then_reconnect'

/**
 * A maintainer that drives the real credential store exactly as the production maintainer
 * does: renewal goes through the guarded refresh context, rejection marks through it, and the
 * outcome carries the revision the mutation actually committed (or null when it lost).
 */
function maintainerFor(
    credentialStore: ReturnType<typeof createPublisherCredentialStore>,
    behavior: Behavior,
    calls: string[]
): ConnectionMaintainer {
    return {
        async maintain({ record }): Promise<ConnectionMaintenanceOutcome> {
            calls.push(record.credentialId)
            return credentialStore.withPublisherCredentialRefresh(
                record.projectId!,
                record.credentialId,
                async context => {
                    if (context === null) return { outcome: 'reconnect_required' }
                    if (behavior === 'refresh' || behavior === 'refresh_then_reconnect') {
                        const replaced = await context.replaceTokens({
                            accessToken: 'renewed-access',
                            expiresAt: null,
                        })
                        if (replaced.kind !== 'updated') return { outcome: 'conflict' }
                        const committed = replaced.revision
                        if (behavior === 'refresh_then_reconnect') {
                            // A person reconnects a fresh grant after our renewal committed
                            // but before the runtime records its outcome.
                            await credentialStore.replacePublisherCredentialTokens({
                                projectId: record.projectId!,
                                credentialId: record.credentialId,
                                accessToken: 'reconnected-access',
                                refreshToken: 'reconnected-refresh',
                                expiresAt: context.now() + 2 * hour,
                            })
                        }
                        return { outcome: 'refreshed', credentialRevision: committed }
                    }
                    if (behavior === 'stale_mark') {
                        // A fresh grant lands while this renewal is in flight: the context
                        // still holds the old grant, so its mark must lose the race.
                        await credentialStore.replacePublisherCredentialTokens({
                            projectId: record.projectId!,
                            credentialId: record.credentialId,
                            accessToken: 'reconnected-access',
                            refreshToken: 'reconnected-refresh',
                            expiresAt: context.now() + 2 * hour,
                        })
                    }
                    const committed = await context.markReconnectRequired()
                    return {
                        outcome: 'reconnect_required',
                        detail: 'invalid_grant',
                        credentialRevision: committed,
                    }
                }
            )
        },
    }
}

async function fixture(input: { readonly expiresAt: number | null }) {
    const database = (await openTestDatabase()).database
    let timestamp = issuedAt
    const now = () => timestamp
    const manualStore = createManualStore(database, { now })
    const credentialStore = createPublisherCredentialStore(database, {
        cipher: createPublisherCredentialCipher({
            keyId: 'test-v1',
            key: new Uint8Array(32).fill(7),
        }),
        now,
    })
    const publisherStore = createPublisherStore(database, {
        credentialRevoker: credentialStore,
        connectionPolicies: {
            linkedin: {
                defaultDestination: credential => ({
                    type: 'member',
                    id: credential.externalAccountId,
                    name: credential.externalAccountName,
                }),
                validateDestination: destination =>
                    (destination.type === 'member' || destination.type === 'organization') &&
                    destination.id.trim().length > 0 &&
                    !/\s/.test(destination.id) &&
                    !destination.id.startsWith('urn:') &&
                    (destination.type !== 'organization' || /^[1-9]\d*$/.test(destination.id)) &&
                    (destination.type !== 'organization' ||
                        destination.name === null ||
                        destination.name.trim().length > 0),
            },
        },
        now,
    })
    const project = await manualStore.createProject({
        workspaceId: await seedTestWorkspace(database),
        name: 'Publisher Project',
        subjectId: 'user-1',
        displayName: 'Postdot Operator',
    })
    const channel = await manualStore.createChannel({
        projectId: project.project.id,
        subjectId: 'user-1',
        name: 'LinkedIn',
        profile: linkedinProfile,
    })
    if (channel === null) throw new Error('The test channel was not created')
    const created = await credentialStore.createPublisherCredential({
        projectId: project.project.id,
        connectedByActorId: project.actor.id,
        providerId: 'linkedin',
        externalAccountId: 'member-42',
        externalAccountName: 'Postdot Operator',
        scopes: ['openid'],
        accessToken: 'old-access',
        refreshToken: 'old-refresh',
        expiresAt: input.expiresAt,
    })
    if (created.kind !== 'created') throw new Error(`Credential was not created: ${created.kind}`)
    const connection = await publisherStore.createPublisherConnection({
        projectId: project.project.id,
        channelId: channel.id,
        subjectId: 'user-1',
        kind: 'linkedin',
        credentialId: created.credential.id,
    })
    if (connection.kind !== 'created')
        throw new Error(`Connection was not created: ${connection.kind}`)

    const healthStore = createConnectionHealthStore(database, { now })
    const journal = createEventJournalStore(database)
    const appends: string[] = []
    let failAppends = false
    const runtime = (behavior: Behavior, calls: string[]) =>
        createConnectionHealthRuntime({
            store: healthStore,
            policyOf: () => policy,
            maintainer: maintainerFor(credentialStore, behavior, calls),
            notifier: createConnectionAttentionNotifier({
                journal: {
                    async append(entry) {
                        appends.push(entry.projectId)
                        if (failAppends) throw new Error('journal unavailable')
                        return journal.append(entry)
                    },
                },
                store: healthStore,
                systemActor: createWorkflowStore(database).ensureSystemActor,
            }),
            now,
        })
    const healthRow = async () =>
        database.sql
            .statement<
                {
                    readonly lastSuccessAt: number | null
                    readonly lastMaintenanceAt: number | null
                    readonly lastFailureReason: string | null
                    readonly notifiedReason: string | null
                },
                [string]
            >(
                `select last_success_at as lastSuccessAt,
                        last_maintenance_at as lastMaintenanceAt,
                        last_failure_reason as lastFailureReason,
                        notified_reason as notifiedReason
                 from publisher_credential_health where credential_id = ?1`
            )
            .get(created.credential.id)
    return {
        database,
        projectId: project.project.id,
        credentialId: created.credential.id,
        credentialStore,
        healthStore,
        runtime,
        healthRow,
        attentionActors: async () =>
            (
                await database.sql
                    .statement<{ readonly kind: string }, []>(
                        `select actors.kind as kind from audit_events
                         join actors on actors.id = audit_events.actor_id
                         where audit_events.action = 'channel.connection.attention'`
                    )
                    .all()
            ).map(row => row.kind),
        appends,
        setFailAppends: (value: boolean) => {
            failAppends = value
        },
        advance: (ms: number) => {
            timestamp += ms
        },
        now: () => timestamp,
    }
}

describe('connection health runtime against the real stores', () => {
    test('a renewal records its timestamps under the committed revision and is not repeated next tick', async () => {
        const f = await fixture({ expiresAt: null })
        try {
            const calls: string[] = []
            const runtime = f.runtime('refresh', calls)
            const [before] = await f.healthStore.listMaintenanceCandidates()
            const report = await runtime.runOnce()
            expect(report.refreshed).toBe(1)
            expect(calls).toHaveLength(1)
            expect(await f.healthRow()).toMatchObject({
                lastMaintenanceAt: f.now(),
                lastSuccessAt: f.now(),
            })
            const [after] = await f.healthStore.listMaintenanceCandidates()
            expect(after?.revision).toBe(before!.revision + 1)

            // The recorded maintenance is what stops the idle renewal from firing again.
            expect((await runtime.runOnce()).refreshed).toBe(0)
            expect(calls).toHaveLength(1)
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    test('a renewal whose mark loses to a concurrent reconnect records and alerts nothing', async () => {
        const f = await fixture({ expiresAt: issuedAt + minute })
        try {
            const calls: string[] = []
            const runtime = f.runtime('stale_mark', calls)
            const report = await runtime.runOnce()
            expect(report.conflicts).toBe(1)
            expect(report.failed).toBe(0)
            expect(report.notifications).toBe(0)
            expect(f.appends).toEqual([])
            expect(
                (await f.credentialStore.getPublisherCredential(f.projectId, f.credentialId))?.state
            ).toBe('active')
            expect(
                (
                    await f.credentialStore.resolvePublisherCredentialSecrets(
                        f.projectId,
                        f.credentialId
                    )
                )?.accessToken
            ).toBe('reconnected-access')
            expect((await f.healthRow())?.lastFailureReason).toBeNull()
            expect((await f.healthRow())?.notifiedReason).toBeNull()
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    test('a renewal committed before a concurrent reconnect does not write health over the fresh grant', async () => {
        const f = await fixture({ expiresAt: issuedAt + minute })
        try {
            const calls: string[] = []
            const runtime = f.runtime('refresh_then_reconnect', calls)
            expect((await runtime.runOnce()).refreshed).toBe(1)
            // The fresh grant reset health; the stale renewal outcome must not refill it.
            expect((await f.healthRow())?.lastMaintenanceAt).toBeNull()
            expect((await f.healthRow())?.lastFailureReason).toBeNull()
            expect(
                (
                    await f.credentialStore.resolvePublisherCredentialSecrets(
                        f.projectId,
                        f.credentialId
                    )
                )?.accessToken
            ).toBe('reconnected-access')
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    test('a proactive rejection records unauthorized health and alerts in the same tick it leaves the candidates', async () => {
        const f = await fixture({ expiresAt: issuedAt + minute })
        try {
            const calls: string[] = []
            const runtime = f.runtime('reject', calls)
            const report = await runtime.runOnce()
            expect(report.failed).toBe(1)
            expect(report.notifications).toBe(1)
            expect(f.appends).toEqual([f.projectId])
            // Postdot noticed it: the history does not name whoever connected the account.
            expect(await f.attentionActors()).toEqual(['system'])
            expect(
                (await f.credentialStore.getPublisherCredential(f.projectId, f.credentialId))?.state
            ).toBe('reconnect_required')
            expect(await f.healthRow()).toMatchObject({
                lastFailureReason: 'unauthorized',
                notifiedReason: 'reconnect_required',
            })
            expect(await f.healthStore.listMaintenanceCandidates()).toEqual([])

            expect((await runtime.runOnce()).notifications).toBe(0)
            expect(f.appends).toHaveLength(1)
        } finally {
            await closeTestDatabase(f.database)
        }
    })

    test('a total journal failure does not mark the alert notified and the inactive credential is retried', async () => {
        const f = await fixture({ expiresAt: issuedAt + minute })
        try {
            const calls: string[] = []
            const runtime = f.runtime('reject', calls)
            f.setFailAppends(true)
            const first = await runtime.runOnce()
            expect(first.failed).toBe(1)
            expect(first.notifications).toBe(0)
            expect(f.appends).toHaveLength(1)
            expect(
                (await f.credentialStore.getPublisherCredential(f.projectId, f.credentialId))?.state
            ).toBe('reconnect_required')
            expect((await f.healthRow())?.notifiedReason).toBeNull()

            f.setFailAppends(false)
            f.advance(minute)
            const second = await runtime.runOnce()
            expect(second.notifications).toBe(1)
            expect(f.appends).toHaveLength(2)
            expect((await f.healthRow())?.notifiedReason).toBe('reconnect_required')

            expect((await runtime.runOnce()).notifications).toBe(0)
            expect(f.appends).toHaveLength(2)
        } finally {
            await closeTestDatabase(f.database)
        }
    })
})
