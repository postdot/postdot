// cspell:words aclexplode relacl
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

                await database.sql.exec(
                    'create view dependent_channel_names as select name from project_channel_contexts'
                )
                if (engine.name === 'postgres') {
                    await database.sql.exec('grant select on project_channel_contexts to public')
                }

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

                expect(
                    await database.sql
                        .statement('select name from dependent_channel_names order by name')
                        .all()
                ).toEqual([{ name: 'manual-channel' }, { name: 'platform-channel' }])
                if (engine.name === 'postgres') {
                    expect(
                        await database.sql
                            .statement(`
                            select 1 as found
                            from pg_class, lateral aclexplode(relacl) as privilege
                            where oid = 'project_channel_contexts'::regclass
                              and privilege.grantee = 0 and privilege.privilege_type = 'SELECT'
                        `)
                            .get()
                    ).toEqual({ found: 1 })
                }

                // An older binary can read a platform profile and attempt these writes without
                // consulting execution_mode. Exercise the database boundary directly.
                await database.sql.exec(`
                    insert into publishers (id, workspace_id, channel_id, kind)
                    select 'retained-publisher', workspace_id, id, 'example-platform'
                    from channels where id = 'platform-channel'
                `)
                await database.sql.exec(
                    "update channels set execution_mode = 'manual' where id = 'platform-channel'"
                )
                const post = await store.createPost({
                    projectId: project.id,
                    subjectId: 'operator',
                    sourceContent: { body: { text: 'By hand', format: 'plain_text' }, media: [] },
                    publications: [
                        {
                            channelId: 'platform-channel',
                            deliveryMode: 'manual',
                            targetContent: { body: 'By hand', media: [] },
                        },
                    ],
                })
                const publicationId = post!.publications[0]!.id
                await expect(
                    database.sql
                        .statement<never, [string]>(
                            "update publications set delivery_mode = 'automatic' where id = ?1"
                        )
                        .run(publicationId)
                ).rejects.toThrow('cannot publish automatically')
                await expect(
                    database.sql.exec(`
                    insert into publishers (id, workspace_id, channel_id, kind)
                    select 'legacy-publisher', workspace_id, id, 'example-platform'
                    from channels where id = 'platform-channel'
                `)
                ).rejects.toThrow('cannot have a publisher')
                await expect(
                    database.sql.exec(`
                    insert into publisher_connections
                        (id, workspace_id, publisher_id, credential_id, connected_by_actor_id,
                         created_at, updated_at)
                    select 'legacy-connection', workspace_id, id, 'legacy-credential', 'actor', 1, 1
                    from publishers where id = 'retained-publisher'
                `)
                ).rejects.toThrow('cannot have a publisher')
            } finally {
                await opened.close()
            }
        })
    }
})
