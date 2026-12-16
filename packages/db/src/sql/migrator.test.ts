import { describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadPortableMigrations, runPortableMigrations } from './migrator'
import type { SqlDatabase } from './port'
import { postgresTestUrl, testEngines } from './test-engines'

async function withMigrationFolder(run: (folder: string) => Promise<void>): Promise<void> {
    const folder = mkdtempSync(join(tmpdir(), 'postdot-migrator-'))
    writeFileSync(
        join(folder, '0000_widget.sql'),
        '-- postdot:common\nCREATE TABLE "widget" ("id" INTEGER PRIMARY KEY, "label" TEXT NOT NULL);\n'
    )
    writeFileSync(
        join(folder, '0001_widget_label_idx.sql'),
        [
            '-- postdot:sqlite',
            'CREATE INDEX "widget_label_idx" ON "widget" ("label");',
            '',
            '-- postdot:postgres-maintenance',
            'CREATE UNIQUE INDEX CONCURRENTLY IF NOT EXISTS "widget_label_idx" ON "widget" ("label");',
            '',
        ].join('\n')
    )
    try {
        await run(folder)
    } finally {
        rmSync(folder, { recursive: true, force: true })
    }
}

async function indexValidity(sql: SqlDatabase): Promise<boolean | null> {
    if (sql.dialect === 'postgres') {
        const row = await sql
            .statement<{ readonly valid: number }, [string]>(
                `select x.indisvalid::int as valid
                 from pg_index x
                 join pg_class i on i.oid = x.indexrelid
                 where i.relname = ?1`
            )
            .get('widget_label_idx')
        return row === null ? null : row.valid === 1
    }
    const row = await sql
        .statement<{ readonly name: string }>(
            "select name from sqlite_master where type = 'index' and name = 'widget_label_idx'"
        )
        .get()
    return row === null ? null : true
}

describe('portable migrator maintenance sections', () => {
    for (const engine of testEngines) {
        it(`applies maintenance sections outside the transaction on ${engine.name}`, async () => {
            await withMigrationFolder(async folder => {
                const migrations = loadPortableMigrations(folder)
                const opened = await engine.open()
                try {
                    const first = await runPortableMigrations(opened.database, migrations)
                    expect(first.applied).toEqual(['0000_widget', '0001_widget_label_idx'])
                    expect(await indexValidity(opened.database.sql)).toBe(true)

                    const second = await runPortableMigrations(opened.database, migrations)
                    expect(second.applied).toEqual([])
                } finally {
                    await opened.close()
                }
            })
        }, 60_000)
    }

    it.skipIf(postgresTestUrl === undefined)(
        'drops an invalid index left by an interrupted concurrent build and rebuilds it',
        async () => {
            const engine = testEngines.find(candidate => candidate.name === 'postgres')!
            await withMigrationFolder(async folder => {
                const migrations = loadPortableMigrations(folder)
                const opened = await engine.open()
                try {
                    await runPortableMigrations(opened.database, migrations.slice(0, 1))
                    const { sql } = opened.database
                    await sql.exec("insert into widget (id, label) values (1, 'dup'), (2, 'dup')")
                    // A unique concurrent build over duplicate labels fails
                    // and leaves an invalid index with the migration's name.
                    await expect(
                        sql.exec(
                            'CREATE UNIQUE INDEX CONCURRENTLY "widget_label_idx" ON "widget" ("label")'
                        )
                    ).rejects.toThrow()
                    expect(await indexValidity(sql)).toBe(false)
                    await sql.exec('delete from widget where id = 2')

                    const applied = await runPortableMigrations(opened.database, migrations)
                    expect(applied.applied).toEqual(['0001_widget_label_idx'])
                    expect(await indexValidity(sql)).toBe(true)
                    await expect(
                        sql.exec("insert into widget (id, label) values (3, 'dup')")
                    ).rejects.toThrow()
                } finally {
                    await opened.close()
                }
            })
        },
        60_000
    )
})
