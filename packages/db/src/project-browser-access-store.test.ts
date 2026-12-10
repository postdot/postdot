import { afterAll, describe, expect, test } from 'bun:test'

import { createProjectBrowserAccessStore } from './project-browser-access-store'
import { closeTestDatabase, openTestDatabase } from './testing'

/**
 * Project browser access is runtime configuration (SPEC-022 PR 5): the
 * environment seeds the first value, and a saved value always wins, so an
 * administrator who narrows access to owners is not overridden by a restart.
 */

const databases: Awaited<ReturnType<typeof openTestDatabase>>[] = []
afterAll(async () => {
    for (const database of databases) await closeTestDatabase(database.database)
})

async function open() {
    const opened = await openTestDatabase()
    databases.push(opened)
    return opened
}

describe('project browser access store', () => {
    test('defaults to editors and owners, and saves an owners-only value', async () => {
        const { database } = await open()
        const store = createProjectBrowserAccessStore(database, { now: () => 1_800 })

        expect(await store.read()).toBe('editors')
        expect(await store.write('owners')).toBe('owners')
        expect(await store.read()).toBe('owners')

        const reopened = createProjectBrowserAccessStore(database)
        expect(await reopened.read()).toBe('owners')
    })

    test('uses the environment seed only until a value is saved', async () => {
        const { database } = await open()
        const seeded = createProjectBrowserAccessStore(database, { initial: 'owners' })
        expect(await seeded.read()).toBe('owners')

        await seeded.write('editors')
        const restarted = createProjectBrowserAccessStore(database, { initial: 'owners' })
        expect(await restarted.read()).toBe('editors')
    })
})
