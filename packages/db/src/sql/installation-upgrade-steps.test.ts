import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import type { PublisherRuntimeOptions } from '../../../../apps/api/src/modules/publishers/runtime'
import {
    createLinkedInRuntime,
    linkedInCommunityManagementUpgradeStep,
} from '../../../../apps/api/src/providers/linkedin/runtime'
import { providerApplicationPolicies } from '../../../../apps/api/src/providers/registry'
import type { DatabaseHandle } from '../client'
import { createSecretCipher } from '../encrypted-secret-crypto'
import { runInstallationUpgradeStep } from '../installation-upgrade-steps'
import { runMigrations } from '../migrations'
import { createProviderApplicationStore } from '../provider-application-store'
import { insertRow } from '../testing'
import { exportDatabase, importDatabase } from '../transfer/database-transfer'
import { loadPortableMigrations, runPortableMigrations } from './migrator'
import { testEngines } from './test-engines'

const at = 1_800_000_000_000
const applicationCipher = createSecretCipher({
    domain: 'postdot.provider-application',
    keyId: 'primary',
    key: new Uint8Array(32).fill(7),
})

/** Upgrades a database that stores applications made before the runtime setting existed. */
async function seedPreviousRelease(database: DatabaseHandle) {
    await runPortableMigrations(database, loadPortableMigrations())
    await insertRow(database, 'user', {
        id: 'operator-user',
        name: 'Operator',
        email: 'operator@example.test',
        createdAt: at,
        updatedAt: at,
    })
    let sequence = 0
    const ids = ['environment-match', 'other-client', 'bluesky-application']
    const store = createProviderApplicationStore(database, {
        policies: providerApplicationPolicies,
        cipher: applicationCipher,
        now: () => at,
        createId: () => ids[sequence++]!,
    })
    for (const input of [
        { providerId: 'linkedin', clientId: 'env-client', clientSecret: 'secret-1' },
        { providerId: 'linkedin', clientId: 'other-client', clientSecret: 'secret-2' },
        { providerId: 'bluesky', handleResolver: 'https://bsky.social' },
    ] as const) {
        const created = await store.createProviderApplication({
            ...input,
            name: input.providerId,
            createdByUserId: 'operator-user',
        })
        expect(created.kind).toBe('created')
    }
}

function linkedInRuntime(database: DatabaseHandle, communityManagement: boolean) {
    const providerApplicationStore = createProviderApplicationStore(database, {
        policies: providerApplicationPolicies,
        cipher: applicationCipher,
        now: () => at + 1,
    })
    const options = {
        apiOrigin: 'https://postdot.example.test',
        webOrigin: 'https://postdot.example.test',
        publisherEncryptionKey: new Uint8Array(32),
        publisherEncryptionKeyId: 'primary',
        linkedin: {
            clientId: 'env-client',
            clientSecret: 'env-secret',
            ...(communityManagement ? { communityManagement: true } : {}),
        },
    } satisfies PublisherRuntimeOptions
    return {
        store: providerApplicationStore,
        runtime: createLinkedInRuntime({
            database,
            options,
            providerApplicationStore,
            now: () => at + 2,
        }),
    }
}

async function communityManagement(database: DatabaseHandle) {
    const rows = await database.sql
        .statement<{ id: string; enabled: number }, []>(`
            select id, community_management_enabled as enabled
            from provider_application_configurations
            order by id
        `)
        .all()
    return Object.fromEntries(rows.map(row => [row.id, Number(row.enabled) === 1]))
}

async function marker(database: DatabaseHandle) {
    const row = await database.sql
        .statement<{ completedAt: number }, [string]>(
            'select completed_at as "completedAt" from installation_upgrade_steps where id = ?1'
        )
        .get(linkedInCommunityManagementUpgradeStep)
    return row === null ? undefined : Number(row.completedAt)
}

describe('LinkedIn Community Management upgrade carry-over', () => {
    for (const engine of testEngines) {
        test(`turns the setting on once for the environment application on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                const database = opened.database
                await seedPreviousRelease(database)
                expect(await marker(database)).toBeUndefined()
                const { runtime, store } = linkedInRuntime(database, true)

                expect(await runtime.carryOverLinkedInCommunityManagement()).toBe(1)
                expect(await communityManagement(database)).toEqual({
                    'bluesky-application': false,
                    'environment-match': true,
                    'other-client': false,
                })
                expect(await marker(database)).toBe(at + 2)

                // A later Studio change wins over the environment on every following start.
                const updated = await store.updateProviderApplication({
                    id: 'environment-match',
                    communityManagementEnabled: false,
                })
                expect(updated.kind).toBe('updated')
                expect(await runtime.carryOverLinkedInCommunityManagement()).toBeUndefined()
                expect((await communityManagement(database))['environment-match']).toBe(false)
            } finally {
                await opened.close()
            }
        })

        test(`records the marker without changes when the flag was off on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                const database = opened.database
                await seedPreviousRelease(database)

                expect(
                    await linkedInRuntime(
                        database,
                        false
                    ).runtime.carryOverLinkedInCommunityManagement()
                ).toBe(0)
                expect(await marker(database)).toBe(at + 2)
                // Turning the flag on later only seeds new applications.
                expect(
                    await linkedInRuntime(
                        database,
                        true
                    ).runtime.carryOverLinkedInCommunityManagement()
                ).toBeUndefined()
                expect((await communityManagement(database))['environment-match']).toBe(false)
            } finally {
                await opened.close()
            }
        })

        test(`runs once when several servers start together on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                const database = opened.database
                await seedPreviousRelease(database)
                const runtimes = Array.from(
                    { length: 4 },
                    () => linkedInRuntime(database, true).runtime
                )

                const results = await Promise.all(
                    runtimes.map(runtime => runtime.carryOverLinkedInCommunityManagement())
                )
                expect(results.filter(result => result !== undefined)).toEqual([1])
                expect((await communityManagement(database))['environment-match']).toBe(true)
            } finally {
                await opened.close()
            }
        })

        test(`keeps a failed step pending for the next start on ${engine.name}`, async () => {
            const opened = await engine.open()
            try {
                const database = opened.database
                await seedPreviousRelease(database)

                await expect(
                    runInstallationUpgradeStep(
                        database,
                        linkedInCommunityManagementUpgradeStep,
                        async () => {
                            // The step's own writes roll back with the failure.
                            await database.sql
                                .statement(
                                    'update provider_application_configurations set community_management_enabled = 1'
                                )
                                .run()
                            throw new Error('step failed')
                        }
                    )
                ).rejects.toThrow('step failed')
                expect(await marker(database)).toBeUndefined()
                expect((await communityManagement(database))['environment-match']).toBe(false)

                expect(
                    await linkedInRuntime(
                        database,
                        true
                    ).runtime.carryOverLinkedInCommunityManagement()
                ).toBe(1)
                expect(await marker(database)).toBe(at + 2)
            } finally {
                await opened.close()
            }
        })
    }

    for (const from of testEngines)
        for (const to of testEngines)
            test(`a transfer ${from.name} -> ${to.name} into a fresh database keeps the step completed`, async () => {
                const source = await from.open()
                const target = await to.open()
                const directory = await mkdtemp(join(tmpdir(), 'postdot-upgrade-step-transfer-'))
                try {
                    await seedPreviousRelease(source.database)
                    expect(
                        await linkedInRuntime(
                            source.database,
                            true
                        ).runtime.carryOverLinkedInCommunityManagement()
                    ).toBe(1)
                    await exportDatabase(source.database, join(directory, 'export'))

                    // A freshly migrated target holds no rows, so the import accepts it.
                    await runMigrations(target.database)
                    await importDatabase(target.database, join(directory, 'export'))

                    expect(await marker(target.database)).toBe(at + 2)
                    expect(
                        await linkedInRuntime(
                            target.database,
                            true
                        ).runtime.carryOverLinkedInCommunityManagement()
                    ).toBeUndefined()
                    expect(await communityManagement(target.database)).toEqual(
                        await communityManagement(source.database)
                    )
                } finally {
                    await rm(directory, { recursive: true, force: true })
                    await target.close()
                    await source.close()
                }
            }, 30_000)
})
