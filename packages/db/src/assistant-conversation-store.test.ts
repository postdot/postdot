import { expect, it } from 'bun:test'

import { createAssistantConversationStore } from './assistant-conversation-store'
import { createManualStore } from './manual-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

it('isolates history, searches literal titles, and expires conversations by their last message', async () => {
    const { database } = await openTestDatabase()
    try {
        const user = database.sql.statement(
            'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
        )
        await user.run('ada', 'ada@postdot.test')
        await user.run('bo', 'bo@postdot.test')
        const store = createAssistantConversationStore(database)
        await store.create('ada', 'older', 'small', 100, 'conn-a', 'low')
        await store.create('ada', 'newer', 'large', 200, 'conn-b', null)
        await store.create('bo', 'older', 'large', 200, 'conn-b', null)
        await store.patch('ada', 'older', { title: '25% growth', pinned: true })
        expect(await store.read('ada', 'older')).toMatchObject({
            connectionId: 'conn-a',
            model: 'small',
            reasoningLevel: 'low',
        })
        await store.patch('ada', 'older', {
            connectionId: 'conn-b',
            model: 'large',
            reasoningLevel: null,
        })
        expect(await store.read('ada', 'older')).toMatchObject({
            connectionId: 'conn-b',
            model: 'large',
            reasoningLevel: null,
        })
        await store.name('ada', 'older', 'Late model title')
        await store.provisionalTitle('ada', 'older', 'Late provisional title')
        expect((await store.list('ada')).map(row => row.id)).toEqual(['older', 'newer'])
        expect(await store.list('ada', '% GROWTH')).toHaveLength(1)
        expect(await store.list('bo', '%')).toEqual([])
        expect((await store.expired(150)).map(row => row.id)).toEqual(['older'])
        await store.activity('ada', 'older', 175)
        await store.activity('ada', 'older', 140)
        expect(await store.expired(150)).toEqual([])
        await store.remove('ada', 'older')
        expect(await store.read('bo', 'older')).not.toBeNull()
    } finally {
        await closeTestDatabase(database)
    }
})

it('remembers the project a conversation was last about, and forgets a deleted one', async () => {
    const { database } = await openTestDatabase()
    try {
        await database.sql
            .statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
            )
            .run('ada', 'ada@postdot.test')
        const { project } = await createManualStore(database).createProject({
            name: 'Field notes',
            subjectId: 'ada',
            displayName: 'Ada',
            workspaceId: await seedTestWorkspace(database),
        })
        const store = createAssistantConversationStore(database)
        await store.create('ada', 'chat', 'small', 100)
        expect((await store.read('ada', 'chat'))?.projectId).toBeNull()
        await store.place('ada', 'chat', project.id)
        expect((await store.list('ada'))[0]?.projectId).toBe(project.id)
        await store.place('ada', 'chat', 'deleted-meanwhile')
        expect((await store.read('ada', 'chat'))?.projectId).toBeNull()
    } finally {
        await closeTestDatabase(database)
    }
})
