import { describe, expect, it } from 'bun:test'

import { closeTestDatabase, openTestDatabase, seedTestWorkspace, testEngine } from './testing'

describe('openTestDatabase', () => {
    it('gives cloned databases isolation from each other', async () => {
        const first = await openTestDatabase()
        // A write made after the template snapshot exists must stay in this database.
        await seedTestWorkspace(first.database, 'template-isolation-first')
        const second = await openTestDatabase()
        try {
            const leaked = await second.database.sql
                .statement<{ readonly id: string | null }, [string]>(
                    'select id from organization where id = ?1'
                )
                .get('template-isolation-first')
            expect(leaked).toBeNull()
            await seedTestWorkspace(second.database, 'template-isolation-second')
            const mirrored = await first.database.sql
                .statement<{ readonly id: string | null }, [string]>(
                    'select id from organization where id = ?1'
                )
                .get('template-isolation-second')
            expect(mirrored).toBeNull()
        } finally {
            await closeTestDatabase(second.database)
            await closeTestDatabase(first.database)
        }
    })

    it('opens migrated databases with the SQLite profile applied', async () => {
        const opened = await openTestDatabase()
        try {
            const migrations = await opened.database.sql
                .statement<{ readonly count: number }>(
                    'select count(*) as count from postdot_migrations'
                )
                .get()
            expect(migrations?.count).toBeGreaterThan(0)
            if (testEngine === 'sqlite') {
                const pragmas = await opened.database.sql
                    .statement<{ readonly foreign_keys: number }>('pragma foreign_keys')
                    .get()
                expect(pragmas?.foreign_keys).toBe(1)
            }
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})
