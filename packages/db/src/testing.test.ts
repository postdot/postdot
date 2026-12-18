import { describe, expect, it } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { closeDatabase, createDatabase } from './client'
import {
    closeTestDatabase,
    openTestDatabase,
    seedTestWorkspace,
    testEngine,
    writeMigratedSqliteDatabase,
} from './testing'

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
                const foreignKeys = await opened.database.sql
                    .statement<{ readonly foreign_keys: number }>('pragma foreign_keys')
                    .get()
                const busyTimeout = await opened.database.sql
                    .statement<{ readonly timeout: number }>('pragma busy_timeout')
                    .get()
                const synchronous = await opened.database.sql
                    .statement<{ readonly synchronous: number }>('pragma synchronous')
                    .get()
                const journalMode = await opened.database.sql
                    .statement<{ readonly journal_mode: string }>('pragma journal_mode')
                    .get()
                expect(foreignKeys?.foreign_keys).toBe(1)
                expect(busyTimeout?.timeout).toBe(5000)
                expect(synchronous?.synchronous).toBe(2)
                expect(journalMode?.journal_mode).toBe('memory')
            }
        } finally {
            await closeTestDatabase(opened.database)
        }
    })
})

describe('writeMigratedSqliteDatabase', () => {
    it('writes an image a command can open without running the migration chain', async () => {
        const directory = await mkdtemp(join(tmpdir(), 'postdot-migrated-file-'))
        const filename = join(directory, 'instance.sqlite')
        try {
            await writeMigratedSqliteDatabase(filename)
            const database = createDatabase(filename)
            try {
                const migrations = await database.sql
                    .statement<{ readonly count: number }>(
                        'select count(*) as count from postdot_migrations'
                    )
                    .get()
                expect(migrations?.count).toBeGreaterThan(0)
                const workspaces = await database.sql
                    .statement<{ readonly count: number }>(
                        'select count(*) as count from workspaces'
                    )
                    .get()
                expect(workspaces?.count).toBe(0)
            } finally {
                closeDatabase(database)
            }
        } finally {
            await rm(directory, { recursive: true, force: true })
        }
    })
})
