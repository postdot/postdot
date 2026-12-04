import { describe, expect, test } from 'bun:test'

import { createManualChannelProfile } from '@postdot/core'

import { createManualStore } from '../manual-store'
import { insertRow, seedTestWorkspace, seedWorkspaceChannel } from '../testing'
import { loadPortableMigrations, runPortableMigrations } from './migrator'
import { testEngines } from './test-engines'

describe('provider application read access migration (PROV-790)', () => {
    for (const engine of testEngines) {
        test(`applies after the channel execution mode on a populated ${engine.name} database`, async () => {
            const migrations = loadPortableMigrations()
            const names = migrations.map(migration => migration.name)
            const executionMode = names.indexOf('channel_execution_mode')
            const readAccess = names.indexOf('provider_application_read_access')
            expect(executionMode).toBe(32)
            expect(readAccess).toBe(33)
            const opened = await engine.open()
            try {
                const database = opened.database
                // Populate the schema the previous release shipped, before both migrations.
                await runPortableMigrations(database, migrations.slice(0, executionMode))
                const at = { createdAt: 1_800_000_000_000, updatedAt: 1_800_000_000_000 }
                await insertRow(database, 'user', {
                    id: 'operator-user',
                    name: 'Operator',
                    email: 'operator@example.test',
                    ...at,
                })
                await insertRow(database, 'provider_application_configurations', {
                    id: 'bluesky-application',
                    providerId: 'bluesky',
                    name: 'Bluesky',
                    handleResolver: 'https://bsky.social',
                    createdByUserId: 'operator-user',
                    ...at,
                })
                const store = createManualStore(database, { now: () => at.createdAt })
                const { project, actor } = await store.createProject({
                    workspaceId: await seedTestWorkspace(database),
                    name: 'Before both columns',
                    subjectId: 'operator',
                    displayName: 'Operator',
                })
                await seedWorkspaceChannel(database, {
                    projectId: project.id,
                    channelId: 'manual-channel',
                    name: 'Manual',
                    profileVersionId: 'manual-channel-profile',
                    profile: createManualChannelProfile(),
                    createdByActorId: actor.id,
                })

                await runPortableMigrations(database, migrations)

                expect(
                    await database.sql
                        .statement<{ id: number; name: string }, []>(
                            'select id, name from postdot_migrations where id between 32 and 33 order by id'
                        )
                        .all()
                ).toEqual([
                    { id: 32, name: 'channel_execution_mode' },
                    { id: 33, name: 'provider_application_read_access' },
                ])
                const application = await database.sql
                    .statement<Record<string, unknown>, []>(`
                        select metered_reads_enabled as metered,
                            community_management_enabled as community,
                            member_feed_read_enabled as feed
                        from provider_application_configurations
                    `)
                    .get()
                expect(Object.values(application ?? {}).map(Number)).toEqual([0, 0, 0])
                expect(
                    await database.sql
                        .statement<{ mode: string }, []>(
                            'select execution_mode as mode from project_channel_contexts'
                        )
                        .all()
                ).toEqual([{ mode: 'manual' }])
                // A second start applies nothing.
                expect((await runPortableMigrations(database, migrations)).applied).toEqual([])
            } finally {
                await opened.close()
            }
        })
    }
})
