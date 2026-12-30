import { expect, test } from 'bun:test'

import { createAssistantPermissionStore } from './assistant-permission-store'
import { closeTestDatabase, openTestDatabase, seedTestWorkspace } from './testing'

const now = 1_800_000_000_000

async function withStore(
    run: (
        store: ReturnType<typeof createAssistantPermissionStore>,
        opened: Awaited<ReturnType<typeof openTestDatabase>>,
        clock: { at: number }
    ) => Promise<void>
) {
    const opened = await openTestDatabase()
    try {
        const { sql } = opened.database
        for (const id of ['ana', 'bo'])
            await sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at)
                     values (?1, ?1, ?2, 1, ?3, ?3)`
                )
                .run(id, `${id}@postdot.test`, now)
        const workspace = await seedTestWorkspace(opened.database)
        for (const id of ['bakery', 'shop'])
            await sql
                .statement(
                    `insert into projects (id, name, time_zone, workspace_id, created_at, updated_at)
                     values (?1, ?1, 'UTC', ?2, ?3, ?3)`
                )
                .run(id, workspace, now)
        const clock = { at: now }
        await run(
            createAssistantPermissionStore(opened.database, () => clock.at),
            opened,
            clock
        )
    } finally {
        await closeTestDatabase(opened.database)
    }
}

test('a permission belongs to one person in one project', async () => {
    await withStore(async (store, opened) => {
        await store.choose('ana', 'bakery', { plan: 'alone', publish: 'ask' })
        expect(await store.read('ana', 'bakery')).toEqual({
            plan: { choice: 'alone', chosenAt: now },
            publish: { choice: 'ask', chosenAt: now },
        })
        expect(await store.read('bo', 'bakery')).toEqual({})
        expect(await store.read('ana', 'shop')).toEqual({})

        await opened.database.sql.statement('delete from projects where id = ?').run('bakery')
        expect(await store.read('ana', 'bakery')).toEqual({})
    })
})

test('changing one family keeps the others, and null forgets one', async () => {
    await withStore(async store => {
        await store.choose('ana', 'bakery', { plan: 'alone', publish: 'alone' })
        await store.choose('ana', 'bakery', { plan: null })
        expect(await store.read('ana', 'bakery')).toEqual({
            publish: { choice: 'alone', chosenAt: now },
        })
    })
})

test('a card says what it replaced, and never undoes a newer choice', async () => {
    await withStore(async (store, _opened, clock) => {
        expect(await store.allow('ana', 'bakery', 'plan', now)).toBeNull()
        clock.at = now + 10
        await store.choose('ana', 'bakery', { plan: 'ask' })
        // Answered before the person withdrew it, and saved after.
        expect(await store.allow('ana', 'bakery', 'plan', now + 5)).toBeUndefined()
        expect((await store.read('ana', 'bakery')).plan?.choice).toBe('ask')
        expect(await store.allow('ana', 'bakery', 'plan', now + 20)).toBe('ask')
        expect((await store.read('ana', 'bakery')).plan?.choice).toBe('alone')
    })
})
