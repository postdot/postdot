import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { DatabaseHandle } from '../client'
import type { SqlDatabase, SqlDialect } from './port'

/**
 * Postdot-owned portable migrations (ADR-097 §6).
 *
 * A migration is `NNNN_name.sql`. Lines `-- postdot:common`, `-- postdot:sqlite`
 * and `-- postdot:postgres` open transactional sections; sections run in file
 * order and only `common` plus the current engine's sections apply.
 * `-- postdot:sqlite-maintenance` and `-- postdot:postgres-maintenance` open
 * sections that run outside the migration transaction, before it: index
 * builds there use `CREATE INDEX CONCURRENTLY` on PostgreSQL so writes are
 * not blocked during a rolling release. Applied migrations are recorded with
 * a checksum: editing an applied migration fails closed.
 */

export const portableMigrationsFolder = fileURLToPath(new URL('../../migrations', import.meta.url))

const sectionMarker =
    /^--\s*postdot:(common|sqlite|postgres|sqlite-maintenance|postgres-maintenance)\s*$/
const fileName = /^(\d{4})_([a-z0-9_]+)\.sql$/

/** Arbitrary constant identifying Postdot's migration advisory lock. */
const postgresMigrationLock = 7_310_201_611

/**
 * How long a migration waits for a lock before failing. Without a bound, a
 * migration queues behind long-running transactions (and queues writers
 * behind itself); failing fast surfaces the contention instead.
 */
const postgresMigrationLockTimeout = '30s'

export interface PortableMigration {
    readonly id: number
    readonly name: string
    readonly checksum: string
    readonly sections: readonly {
        readonly engine: SqlDialect | 'common'
        /** Runs outside the migration transaction (index builds). */
        readonly maintenance: boolean
        readonly sql: string
    }[]
}

export function loadPortableMigrations(folder = portableMigrationsFolder): PortableMigration[] {
    return readdirSync(folder)
        .filter(file => file.endsWith('.sql'))
        .sort()
        .map(file => {
            const match = fileName.exec(file)
            if (!match) throw new Error(`Invalid migration file name: ${file}`)
            const text = readFileSync(join(folder, file), 'utf8')
            return {
                id: Number(match[1]),
                name: match[2]!,
                checksum: createHash('sha256').update(text).digest('hex'),
                sections: parseSections(file, text),
            }
        })
        .map((migration, index) => {
            if (migration.id !== index) {
                throw new Error(`Migration ids must be contiguous from 0000; found ${migration.id}`)
            }
            return migration
        })
}

function parseSections(file: string, text: string): PortableMigration['sections'] {
    const sections: { engine: SqlDialect | 'common'; maintenance: boolean; lines: string[] }[] = []
    for (const line of text.split('\n')) {
        const marker = sectionMarker.exec(line.trim())
        if (marker) {
            const name = marker[1]!
            sections.push({
                engine: (name.endsWith('-maintenance')
                    ? name.slice(0, -'-maintenance'.length)
                    : name) as SqlDialect | 'common',
                maintenance: name.endsWith('-maintenance'),
                lines: [],
            })
        } else if (sections.length > 0) {
            sections.at(-1)!.lines.push(line)
        } else if (line.trim() !== '' && !line.trim().startsWith('--')) {
            throw new Error(`${file}: SQL before the first postdot section marker`)
        }
    }
    return sections.map(section => ({
        engine: section.engine,
        maintenance: section.maintenance,
        sql: section.lines.join('\n'),
    }))
}

/** The transactional SQL a migration runs on one engine, in file order. */
export function migrationSql(migration: PortableMigration, dialect: SqlDialect): string {
    return migration.sections
        .filter(
            section =>
                !section.maintenance && (section.engine === 'common' || section.engine === dialect)
        )
        .map(section => section.sql.trim())
        .filter(sql => sql.length > 0)
        .join('\n\n')
}

/** The non-transactional (maintenance) SQL a migration runs on one engine. */
export function migrationMaintenanceSql(migration: PortableMigration, dialect: SqlDialect): string {
    return migration.sections
        .filter(section => section.maintenance && section.engine === dialect)
        .map(section => section.sql.trim())
        .filter(sql => sql.length > 0)
        .join('\n\n')
}

export interface PortableMigrationResult {
    readonly applied: readonly string[]
    /**
     * Migrations recorded by a newer release. During a rolling release the
     * older servers keep running on the expanded schema (expand/contract
     * policy), so this is reported, not refused.
     */
    readonly newer: readonly string[]
}

const createHistorySql = `create table if not exists postdot_migrations (
    id bigint primary key not null,
    name text not null,
    checksum text not null,
    applied_at bigint not null
)`

/** Records a migration as applied without running it (adoption of an equivalent schema). */
export async function recordAppliedMigration(
    database: DatabaseHandle,
    migration: PortableMigration
): Promise<void> {
    await database.sql.exec(createHistorySql)
    await database.sql
        .statement<never, [number, string, string, number]>(
            'insert into postdot_migrations (id, name, checksum, applied_at) values (?1, ?2, ?3, ?4)'
        )
        .run(migration.id, migration.name, migration.checksum, Date.now())
}

export async function runPortableMigrations(
    database: DatabaseHandle,
    migrations: readonly PortableMigration[] = loadPortableMigrations()
): Promise<PortableMigrationResult> {
    const { sql } = database
    if (sql.inTransaction()) throw new Error('Database migrations require their own transaction')
    // SQLite table rebuilds need foreign keys disabled outside the transaction;
    // violations are checked before each migration commits.
    const foreignKeysWereEnabled =
        sql.dialect === 'sqlite' &&
        (await sql.statement<{ foreign_keys: number }>('pragma foreign_keys').get())
            ?.foreign_keys === 1
    if (sql.dialect === 'sqlite') await sql.exec('pragma foreign_keys = off')
    try {
        await sql.exec(createHistorySql)
        const applied: string[] = []
        for (const migration of migrations) {
            const maintenance = migrationMaintenanceSql(migration, sql.dialect)
            if (
                maintenance.length > 0 &&
                (await runMaintenanceSections(sql, migration, maintenance))
            ) {
                continue
            }
            const done = await sql.transaction(async () => {
                if (sql.dialect === 'postgres') {
                    await sql.exec(`set local lock_timeout = '${postgresMigrationLockTimeout}'`)
                    // Instances racing at startup apply each migration exactly once.
                    await sql
                        .statement<never, [number]>('select pg_advisory_xact_lock(?1)')
                        .get(postgresMigrationLock)
                }
                const recorded = await recordedChecksum(sql, migration.id)
                if (recorded !== null) {
                    assertMigrationChecksum(migration, recorded)
                    return false
                }
                await sql.exec(migrationSql(migration, sql.dialect))
                if (sql.dialect === 'sqlite') {
                    const violations = await sql.statement('pragma foreign_key_check').all()
                    if (violations.length > 0) {
                        throw new Error(
                            `Migration ${migration.id}_${migration.name} would leave foreign-key violations: ${JSON.stringify(violations)}`
                        )
                    }
                }
                await recordAppliedMigration(database, migration)
                return true
            }, 'immediate')
            if (done) applied.push(`${String(migration.id).padStart(4, '0')}_${migration.name}`)
        }
        const known = new Set(migrations.map(migration => migration.id))
        const newer = (
            await sql
                .statement<{ id: number; name: string }>(
                    'select id, name from postdot_migrations order by id'
                )
                .all()
        )
            .filter(row => !known.has(Number(row.id)))
            .map(row => `${String(row.id).padStart(4, '0')}_${row.name}`)
        return { applied, newer }
    } finally {
        if (sql.dialect === 'sqlite') {
            await sql.exec(`pragma foreign_keys = ${foreignKeysWereEnabled ? 'on' : 'off'}`)
        }
    }
}

async function recordedChecksum(sql: SqlDatabase, id: number): Promise<string | null> {
    const row = await sql
        .statement<{ checksum: string }, [number]>(
            'select checksum from postdot_migrations where id = ?1'
        )
        .get(id)
    return row?.checksum ?? null
}

function assertMigrationChecksum(migration: PortableMigration, recorded: string): void {
    if (recorded !== migration.checksum) {
        throw new Error(
            `Applied migration ${migration.id}_${migration.name} was modified; refusing to continue`
        )
    }
}

/**
 * Runs a migration's maintenance sections outside its transaction. Returns
 * true when the migration is already recorded. Maintenance statements must
 * be idempotent: a crash after they run but before the transaction records
 * the migration re-runs them on the next start.
 */
async function runMaintenanceSections(
    sql: SqlDatabase,
    migration: PortableMigration,
    maintenanceSql: string
): Promise<boolean> {
    const recorded = await recordedChecksum(sql, migration.id)
    if (recorded !== null) {
        assertMigrationChecksum(migration, recorded)
        return true
    }
    if (sql.dialect === 'postgres') {
        await runPostgresMaintenance(sql, maintenanceSql)
    } else {
        await sql.exec(maintenanceSql)
    }
    return false
}

/**
 * Runs PostgreSQL maintenance statements without holding any lock across
 * statements: two instances starting together may race their concurrent
 * builds (the loser gets a deadlock or duplicate-table error), so a lost
 * race retries and every pass ends by verifying the named indexes are
 * valid before the migration is recorded. No connection is reserved, so
 * single-connection pools (the transfer quiescence handle) cannot starve.
 */
async function runPostgresMaintenance(sql: SqlDatabase, maintenanceSql: string): Promise<void> {
    const names = concurrentlyIndexNames(maintenanceSql)
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            await execPostgresMaintenance(sql, maintenanceSql, names)
            lastError = undefined
        } catch (error) {
            if (!isConcurrentIndexRace(error)) throw error
            lastError = error
        }
        if (await concurrentIndexesValid(sql, names)) return
    }
    throw lastError instanceof Error
        ? lastError
        : new Error(
              `Maintenance index builds did not converge: ${names.join(', ') || 'unknown indexes'}`
          )
}

async function execPostgresMaintenance(
    sql: SqlDatabase,
    maintenanceSql: string,
    indexNames: readonly string[]
): Promise<void> {
    const drops: string[] = []
    for (const name of indexNames) {
        if ((await concurrentIndexValidity(sql, name)) === false) {
            // An interrupted concurrent build leaves an invalid index
            // behind; IF NOT EXISTS would keep it, so drop and rebuild.
            drops.push(`drop index concurrently if exists "${name}"`)
        }
    }
    // One statement per call: a multi-statement simple query runs in an
    // implicit transaction block, which CREATE INDEX CONCURRENTLY rejects.
    // Sequential calls usually reuse the idle pooled connection, so the
    // lock_timeout bound normally applies to the builds; the reset keeps
    // that connection clean for application work afterwards.
    const statements = [
        `set lock_timeout = '${postgresMigrationLockTimeout}'`,
        ...drops,
        ...splitSqlStatements(maintenanceSql),
        `set lock_timeout = '0'`,
    ]
    for (const statement of statements) await sql.exec(statement)
}

/** True when every named index exists and is valid; null when it is absent. */
async function concurrentIndexValidity(sql: SqlDatabase, name: string): Promise<boolean | null> {
    const row = await sql
        .statement<{ readonly valid: number }, [string]>(
            `select x.indisvalid::int as valid
             from pg_index x
             join pg_class i on i.oid = x.indexrelid
             join pg_namespace n on n.oid = i.relnamespace and n.nspname = current_schema()
             where i.relname = ?1`
        )
        .get(name)
    return row === null ? null : row.valid === 1
}

async function concurrentIndexesValid(
    sql: SqlDatabase,
    names: readonly string[]
): Promise<boolean> {
    for (const name of names) {
        if ((await concurrentIndexValidity(sql, name)) !== true) return false
    }
    return true
}

function isConcurrentIndexRace(error: unknown): boolean {
    if (typeof error !== 'object' || error === null) return false
    const errno = (error as { readonly errno?: unknown }).errno
    // 40P01 deadlock detected, 42P07 duplicate table: another builder won.
    return errno === '40P01' || errno === '42P07'
}

/** Splits maintenance SQL on top-level semicolons (strings and comments kept intact). */
function splitSqlStatements(sqlText: string): string[] {
    const statements: string[] = []
    let current = ''
    let index = 0
    const push = () => {
        const withoutComments = current
            .replace(/--[^\n]*/g, '')
            .replace(/\/\*[\s\S]*?\*\//g, '')
            .trim()
        if (withoutComments.length > 0) statements.push(current.trim())
        current = ''
    }
    while (index < sqlText.length) {
        const ch = sqlText[index]!
        const next = sqlText[index + 1] ?? ''
        if (ch === '-' && next === '-') {
            const end = sqlText.indexOf('\n', index)
            const stop = end === -1 ? sqlText.length : end
            current += sqlText.slice(index, stop)
            index = stop
        } else if (ch === '/' && next === '*') {
            const end = sqlText.indexOf('*/', index + 2)
            const stop = end === -1 ? sqlText.length : end + 2
            current += sqlText.slice(index, stop)
            index = stop
        } else if (ch === "'" || ch === '"') {
            const end = sqlText.indexOf(ch, index + 1)
            let stop = end === -1 ? sqlText.length : end + 1
            // A doubled quote is an escaped quote inside the literal.
            while (sqlText[stop] === ch && sqlText[stop + 1] === ch) {
                const again = sqlText.indexOf(ch, stop + 2)
                stop = again === -1 ? sqlText.length : again + 1
            }
            current += sqlText.slice(index, stop)
            index = stop
        } else if (ch === '$') {
            const tag = /^\$[A-Za-z_][A-Za-z_0-9]*\$|^\$\$/.exec(sqlText.slice(index))?.[0]
            if (tag === undefined) {
                current += ch
                index += 1
            } else {
                const end = sqlText.indexOf(tag, index + tag.length)
                const stop = end === -1 ? sqlText.length : end + tag.length
                current += sqlText.slice(index, stop)
                index = stop
            }
        } else if (ch === ';') {
            push()
            index += 1
        } else {
            current += ch
            index += 1
        }
    }
    push()
    return statements
}

function concurrentlyIndexNames(maintenanceSql: string): string[] {
    const names = new Set<string>()
    for (const match of maintenanceSql.matchAll(
        /create\s+(?:unique\s+)?index\s+concurrently\s+(?:if\s+not\s+exists\s+)?(?:"([^"]+)"|([\w]+))/gi
    )) {
        const name = match[1] ?? match[2]!
        if (/^\w+$/.test(name)) names.add(name)
    }
    return [...names]
}
