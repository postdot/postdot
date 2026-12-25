import { expect, test } from 'bun:test'

import { closeDatabase, createDatabase } from './client'
import { createInstallationBackupStore } from './installation-backup-store'
import { createNotificationStore } from './notification-store'
import { loadPortableMigrations, runPortableMigrations } from './sql/migrator'
import { testEngines } from './sql/test-engines'

const person = `insert into "user" (id, name, email, created_at, updated_at, role)
    values ('admin', 'Ada', 'ada@example.com', 1, 1, 'admin')`

for (const engine of testEngines) {
    test(`backups start by themselves on a new installation, not on one people use, on ${engine.name}`, async () => {
        const before = loadPortableMigrations().findIndex(
            migration => migration.name === 'installation_backups'
        )
        for (const used of [false, true]) {
            const { database, close } = await engine.open()
            try {
                await runPortableMigrations(database, loadPortableMigrations().slice(0, before))
                if (used) await database.sql.statement(person).run()
                await runPortableMigrations(database)
                const store = createInstallationBackupStore(database)
                expect((await store.readSettings()).automatic).toBe(!used)
                const saved = {
                    automatic: true,
                    hour: 2,
                    timeZone: 'Europe/Paris',
                    keepCount: 14,
                } as const
                await store.writeSettings(saved)
                expect(await store.readSettings()).toEqual(saved)
            } finally {
                await close()
            }
        }
    }, 20_000)

    test(`tells each administrator once that backups fail on ${engine.name}`, async () => {
        const { database, close } = await engine.open()
        try {
            await runPortableMigrations(database)
            await database.sql.statement(person).run()
            await database.sql
                .statement(
                    `insert into instance_memberships (id, user_id, role, state, created_at, updated_at)
                     values ('membership', 'admin', 'admin', 'enabled', 1, 1)`
                )
                .run()
            let time = 10
            const store = createInstallationBackupStore(database, { now: () => time++ })
            const inbox = createNotificationStore(database)
            const fail = () => store.recordFailure({ reason: 'The disk is full.' })

            expect((await fail()).notified).toEqual(['admin'])
            expect((await fail()).notified).toEqual([])
            const page = await inbox.listForUser({ userId: 'admin' })
            expect(page.items).toMatchObject([
                { kind: 'backup_failed', projectId: null, body: 'The disk is full.' },
            ])

            // One that works closes the matter; the next failure is news again.
            await store.record({ action: 'backup.created', subject: 'postdot-1.tar' })
            expect((await fail()).notified).toEqual(['admin'])
            expect((await store.listEvents(10)).map(event => event.action)).toEqual([
                'backup.failed',
                'backup.created',
                'backup.failed',
                'backup.failed',
            ])
        } finally {
            await close()
        }
    }, 20_000)
}

test('keeps the notifications people already have', async () => {
    const database = createDatabase(':memory:')
    try {
        const migrations = loadPortableMigrations()
        const index = migrations.findIndex(migration => migration.name === 'installation_backups')
        await runPortableMigrations(database, migrations.slice(0, index))
        database.$client.run(
            `insert into notifications (id, recipient_user_id, source_event_id, kind, severity,
                subject_type, subject_id, title, body, created_at, read_at)
             values ('n', 'admin', 'e', 'publication_failed', 'error', 'publication', 'p', 'T', 'B', 10, 11)`
        )
        const read = () => database.$client.query('select * from notifications').all()
        const before = read()
        await runPortableMigrations(database, migrations)
        expect(read()).toEqual(before)
    } finally {
        closeDatabase(database)
    }
})
