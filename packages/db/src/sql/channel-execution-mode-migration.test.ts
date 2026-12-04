import { describe, expect, test } from 'bun:test'

import { createManualChannelProfile, type ChannelProfileDefinition } from '@postdot/core'

import { createManualStore } from '../manual-store'
import { seedTestWorkspace, seedWorkspaceChannel } from '../testing'
import { loadPortableMigrations, runPortableMigrations } from './migrator'
import { testEngines } from './test-engines'

const automaticProfile: ChannelProfileDefinition = {
    ...createManualChannelProfile(),
    id: 'example-platform',
    origin: 'built_in',
    execution: { kind: 'built_in', contractId: 'example-platform', revision: 'v1' },
}

describe('channel execution mode migration (GH #146)', () => {
    for (const engine of testEngines) {
        test(`marks existing manual channels as published by hand on ${engine.name}`, async () => {
            const migrations = loadPortableMigrations()
            const index = migrations.findIndex(
                migration => migration.name === 'channel_execution_mode'
            )
            expect(index).toBeGreaterThan(0)
            const opened = await engine.open()
            try {
                const database = opened.database
                await runPortableMigrations(database, migrations.slice(0, index))
                const store = createManualStore(database, { now: () => 1_800_000_000_000 })
                const { project, actor } = await store.createProject({
                    workspaceId: await seedTestWorkspace(database),
                    name: 'Before the column',
                    subjectId: 'operator',
                    displayName: 'Operator',
                })
                for (const [channelId, profile] of [
                    ['manual-channel', createManualChannelProfile()],
                    ['platform-channel', automaticProfile],
                ] as const)
                    await seedWorkspaceChannel(database, {
                        projectId: project.id,
                        channelId,
                        name: channelId,
                        profileVersionId: `${channelId}-profile`,
                        profile,
                        createdByActorId: actor.id,
                    })

                await runPortableMigrations(database, migrations)

                const rows = await database.sql
                    .statement<{ id: string; mode: string }, []>(
                        'select id, execution_mode as mode from project_channel_contexts order by id'
                    )
                    .all()
                expect(rows).toEqual([
                    { id: 'manual-channel', mode: 'manual' },
                    { id: 'platform-channel', mode: 'automatic' },
                ])
            } finally {
                await opened.close()
            }
        })
    }
})
