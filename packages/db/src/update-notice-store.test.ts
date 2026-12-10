import { describe, expect, it } from 'bun:test'

import { createInstallationUpdateSettingsStore, createUpdateNoticeDismissalsStore } from './index'
import { closeTestDatabase, openTestDatabase } from './testing'

async function insertUser(
    database: Awaited<ReturnType<typeof openTestDatabase>>['database'],
    id: string
) {
    await database.sql
        .statement(
            `insert into "user" (id, name, email, email_verified, created_at, updated_at)
             values (?1, ?2, ?3, 0, 1, 1)`
        )
        .run(id, id, `${id}@postdot.local`)
}

describe('installation update settings store', () => {
    it('starts from the environment seed and keeps a saved choice', async () => {
        const database = (await openTestDatabase()).database
        try {
            const seeded = createInstallationUpdateSettingsStore(database, {
                initialCheckForUpdates: false,
                now: () => 100,
            })
            expect(await seeded.read()).toEqual({ checkForUpdates: false, updatedAt: null })

            const store = createInstallationUpdateSettingsStore(database, {
                initialCheckForUpdates: false,
                now: () => 200,
            })
            expect((await store.read()).checkForUpdates).toBe(false)
            expect(await store.write({ checkForUpdates: true })).toEqual({
                checkForUpdates: true,
                updatedAt: 200,
            })

            // A restart that still carries the variable reads the saved choice, not the seed.
            const restarted = createInstallationUpdateSettingsStore(database, {
                initialCheckForUpdates: false,
            })
            expect(await restarted.read()).toEqual({ checkForUpdates: true, updatedAt: 200 })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('checks for updates by default', async () => {
        const database = (await openTestDatabase()).database
        try {
            const store = createInstallationUpdateSettingsStore(database)
            expect((await store.read()).checkForUpdates).toBe(true)
        } finally {
            await closeTestDatabase(database)
        }
    })
})

describe('update notice dismissals store', () => {
    it('keeps dismissals per person and per release', async () => {
        const database = (await openTestDatabase()).database
        try {
            await insertUser(database, 'user-one')
            await insertUser(database, 'user-two')
            const store = createUpdateNoticeDismissalsStore(database, { now: () => 500 })

            expect(await store.list('user-one')).toEqual([])
            expect(await store.dismiss('user-one', '0.5.1')).toEqual(['0.5.1'])
            expect(await store.list('user-two')).toEqual([])

            // Repeating a dismissal stays one row, and a newer release is a separate version.
            expect(await store.dismiss('user-one', '0.5.1')).toEqual(['0.5.1'])
            expect(await store.dismiss('user-one', '0.6.0')).toEqual(['0.6.0', '0.5.1'])
            expect(await store.list('user-two')).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('refuses a value that is not a release version', async () => {
        const database = (await openTestDatabase()).database
        try {
            await insertUser(database, 'user-three')
            const store = createUpdateNoticeDismissalsStore(database)
            await expect(store.dismiss('user-three', 'nightly')).rejects.toThrow(
                'Unsupported release version: nightly'
            )
            await expect(store.dismiss('user-three', '0.6.1-alpha.2')).rejects.toThrow(
                'Unsupported release version: 0.6.1-alpha.2'
            )
            expect(await store.list('user-three')).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })
})
