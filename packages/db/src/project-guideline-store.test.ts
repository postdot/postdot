import { expect, test } from 'bun:test'

import { createProjectGuidelineStore } from './project-guideline-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

test('persists shared project guidelines and cascades only with the project', async () => {
    const { database } = await openTestDatabase()
    try {
        const { sql } = database
        const workspace = await seedTestWorkspace(database)
        await sql
            .statement(
                `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
             values ('project', 'Editorial', 'UTC', ?1, 100, 100)`
            )
            .run(workspace)
        await sql
            .statement(
                `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values ('person', 'Ada', 'ada@postdot.test', 1, 100, 100)`
            )
            .run()
        const store = createProjectGuidelineStore(database)
        const entry = {
            id: 'guideline-1',
            projectId: 'project',
            topic: 'vocabulary',
            statement: 'Use subscriber instead of customer.',
            channelIds: ['channel'],
            source: 'studio',
            sourceRef: null,
            sourceConversationId: null,
            basisMessageId: null,
            basis: null,
            origins: [],
            createdBy: 'person',
            updatedBy: 'person',
            revision: 1,
            createdAt: 100,
            updatedAt: 100,
        } satisfies Parameters<typeof store.save>[0]
        await store.save(entry)
        expect(await store.list('project')).toEqual([
            { ...entry, createdByName: 'Ada', updatedByName: 'Ada' },
        ])
        expect(await store.list('other')).toEqual([])
        expect(await store.limits()).toEqual({ maxEntries: 30, maxCharacters: 2400 })
        await store.setLimits({ maxEntries: 10, maxCharacters: 1000 })
        expect(await store.limits()).toEqual({ maxEntries: 10, maxCharacters: 1000 })
        await sql.statement(`delete from "user" where id = 'person'`).run()
        expect(await store.list('project')).toEqual([
            {
                ...entry,
                createdBy: null,
                createdByName: null,
                updatedBy: null,
                updatedByName: null,
            },
        ])
        await sql.statement(`delete from projects where id = 'project'`).run()
        expect(await store.list('project')).toEqual([])
    } finally {
        await closeTestDatabase(database)
    }
})
