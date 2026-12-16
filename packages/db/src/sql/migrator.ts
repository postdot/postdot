import { createHash } from 'node:crypto'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import type { DatabaseHandle } from '../client'
import type { SqlDatabase, SqlDialect } from './port'
import { firstParenthesized, splitTopLevel } from './schema-introspection'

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

/**
 * How long a maintenance index build waits for a lock phase before failing.
 * Transactional migrations deliberately carry no lock timeout: they wait,
 * and log the blocking session instead (see logMigrationBlockers).
 */
const postgresMaintenanceLockTimeout = '30s'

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
            if (
                sql.dialect === 'postgres' &&
                (await recordedChecksum(sql, migration.id)) === null
            ) {
                await logMigrationBlockers(sql, migration)
            }
            const done = await sql.transaction(async () => {
                if (sql.dialect === 'postgres') {
                    // LOCK TABLE first: a utility statement takes no
                    // snapshot, so the checksum read below sees every
                    // previously recorded migration once a racing migrator
                    // commits and releases the lock. Any SELECT before it
                    // would pin a stale SERIALIZABLE snapshot and re-apply.
                    await sql.exec('lock table postdot_migrations in exclusive mode')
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
        const label = migrationLabel(migration)
        // Parse before executing anything: a malformed maintenance
        // statement fails with the migration named, not mid-batch.
        const statements = parseMaintenanceStatements(maintenanceSql, label)
        await runPostgresMaintenance(sql, statements, label)
    } else {
        await sql.exec(maintenanceSql)
    }
    return false
}

function migrationLabel(migration: PortableMigration): string {
    return `${String(migration.id).padStart(4, '0')}_${migration.name}`
}

/**
 * Logs the sessions whose locks on the migration history table conflict
 * with the exclusive lock the next migration transaction will take, so a
 * long wait at startup names its blocker instead of timing out silently.
 */
async function logMigrationBlockers(sql: SqlDatabase, migration: PortableMigration): Promise<void> {
    const rows = await sql
        .statement<{ readonly pid: number; readonly state: string; readonly query: string | null }>(
            `select a.pid as pid, a.state as state, a.query as query
             from pg_locks l
             join pg_stat_activity a on a.pid = l.pid
             where l.locktype = 'relation'
               and l.relation = 'postdot_migrations'::regclass
               and l.granted
               and a.pid <> pg_backend_pid()
               and l.mode in ('ShareLock', 'ShareRowExclusiveLock', 'ExclusiveLock', 'AccessExclusiveLock')`
        )
        .all()
    for (const row of rows) {
        console.warn(
            `[postdot-migrations] migration ${migrationLabel(migration)} waits behind backend ${row.pid} (${row.state}): ${row.query?.trim().slice(0, 120) ?? ''}`
        )
    }
}

/**
 * Runs PostgreSQL maintenance statements without holding any lock across
 * statements: two instances starting together may race their concurrent
 * builds (the loser gets a deadlock or duplicate-table error), so a lost
 * race retries and every pass ends by verifying the named indexes are
 * valid before the migration is recorded. No connection is reserved, so
 * single-connection pools (the transfer quiescence handle) cannot starve.
 */
async function runPostgresMaintenance(
    sql: SqlDatabase,
    statements: readonly MaintenanceStatement[],
    label: string
): Promise<void> {
    const names = statements.flatMap(statement =>
        statement.kind === 'create-index' ? [statement.name] : []
    )
    let lastError: unknown
    for (let attempt = 0; attempt < 3; attempt++) {
        try {
            await execPostgresMaintenance(sql, statements, label)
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
    statements: readonly MaintenanceStatement[],
    label: string
): Promise<void> {
    const drops: string[] = []
    for (const statement of statements) {
        if (statement.kind !== 'create-index') continue
        const validity = await concurrentIndexValidity(sql, statement.name)
        if (validity === false) {
            // An interrupted concurrent build leaves an invalid index
            // behind; IF NOT EXISTS would keep it, so drop and rebuild.
            drops.push(`drop index concurrently if exists "${statement.name}"`)
        } else if (validity === true) {
            await assertIndexDefinitionMatches(sql, statement, label)
        }
    }
    // One statement per call: a multi-statement simple query runs in an
    // implicit transaction block, which CREATE INDEX CONCURRENTLY rejects.
    // Sequential calls usually reuse the idle pooled connection, so the
    // lock_timeout bound normally applies to the builds; the reset keeps
    // that connection clean for application work afterwards.
    const execStatements = [
        `set lock_timeout = '${postgresMaintenanceLockTimeout}'`,
        ...drops,
        ...statements.map(statement => statement.sql),
        `set lock_timeout = '0'`,
    ]
    for (const statement of execStatements) await sql.exec(statement)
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

type MaintenanceStatement =
    | {
          readonly kind: 'create-index'
          readonly unique: boolean
          readonly name: string
          readonly table: string
          readonly columns: readonly string[]
          readonly predicate: string | null
          readonly sql: string
      }
    | { readonly kind: 'drop-index'; readonly name: string; readonly sql: string }
    | { readonly kind: 'other'; readonly sql: string }

function parseMaintenanceStatements(maintenanceSql: string, label: string): MaintenanceStatement[] {
    return splitSqlStatements(maintenanceSql).map(sqlText =>
        parseMaintenanceStatement(sqlText, label)
    )
}

function parseMaintenanceStatement(sqlText: string, label: string): MaintenanceStatement {
    const stripped = stripLeadingComments(sqlText)
    const snippet = sqlText.trim().replace(/\s+/g, ' ').slice(0, 120)
    const unsupported = () =>
        new Error(
            `Migration ${label} maintenance statement is not a supported index build: ${snippet}. ` +
                'Expected CREATE [UNIQUE] INDEX CONCURRENTLY [IF NOT EXISTS] <name> ON <table> (<columns>) ' +
                'or DROP INDEX CONCURRENTLY [IF EXISTS] <name> in a postgres-maintenance section.'
        )
    const createHead =
        /^create\s+(unique\s+)?index\s+(concurrently\s+)?(if\s+not\s+exists\s+)?("[^"]+"|[\w]+)/i.exec(
            stripped
        )
    if (/^create\s+(unique\s+)?index\b/i.test(stripped)) {
        if (createHead === null) throw unsupported()
        if (createHead[2] === undefined) {
            throw new Error(
                `Migration ${label} maintenance statement must build its index CONCURRENTLY on PostgreSQL so writes are not blocked: ${snippet}`
            )
        }
        const name = unquoteIdentifier(createHead[4]!)
        if (!/^\w+$/.test(name)) throw unsupported()
        const rest = stripped.slice(createHead[0].length)
        const onMatch = /^\s*on\s+("[^"]+"|[\w]+)(\s*\.\s*("[^"]+"|[\w]+))?/i.exec(rest)
        if (onMatch === null) throw unsupported()
        const table = unquoteIdentifier(onMatch[3] ?? onMatch[1]!).toLowerCase()
        const afterTable = rest.slice(onMatch[0].length)
        const openIndex = afterTable.indexOf('(')
        if (openIndex === -1) throw unsupported()
        const [columnList, afterColumns] = parenthesizedSpan(afterTable, openIndex)
        const columns =
            columnList.trim() === '' ? [] : splitTopLevel(columnList).map(normalizeIndexKey)
        const tail = afterTable.slice(afterColumns)
        const whereMatch = /^\s*where\s+([\s\S]+?)\s*$/i.exec(tail)
        if (whereMatch === null && tail.trim() !== '') throw unsupported()
        return {
            kind: 'create-index',
            unique: createHead[1] !== undefined,
            name,
            table,
            columns,
            predicate: whereMatch === null ? null : normalizePredicate(whereMatch[1]!),
            sql: sqlText,
        }
    }
    const dropHead = /^drop\s+index\s+(concurrently\s+)?(if\s+exists\s+)?("[^"]+"|[\w]+)/i.exec(
        stripped
    )
    if (/^drop\s+index\b/i.test(stripped)) {
        if (dropHead === null) throw unsupported()
        if (dropHead[1] === undefined) {
            throw new Error(
                `Migration ${label} maintenance statement must drop its index CONCURRENTLY on PostgreSQL so writes are not blocked: ${snippet}`
            )
        }
        const name = unquoteIdentifier(dropHead[3]!)
        if (!/^\w+$/.test(name)) throw unsupported()
        return { kind: 'drop-index', name, sql: sqlText }
    }
    return { kind: 'other', sql: sqlText }
}

function stripLeadingComments(sqlText: string): string {
    let rest = sqlText
    for (;;) {
        rest = rest.replace(/^\s+/, '')
        const lineComment = /^--[^\n]*(?:\n|$)/.exec(rest)
        if (lineComment !== null) {
            rest = rest.slice(lineComment[0].length)
            continue
        }
        const blockComment = /^\/\*[\s\S]*?\*\//.exec(rest)
        if (blockComment !== null) {
            rest = rest.slice(blockComment[0].length)
            continue
        }
        return rest
    }
}

function unquoteIdentifier(token: string): string {
    return token.startsWith('"') ? token.slice(1, -1) : token
}

/** [contents, index after the closing paren] for the group opening at `start`. */
function parenthesizedSpan(text: string, start: number): readonly [string, number] {
    let depth = 0
    for (let index = start; index < text.length; index++) {
        if (text[index] === '(') depth++
        if (text[index] === ')' && --depth === 0) {
            return [text.slice(start + 1, index), index + 1] as const
        }
    }
    return [text.slice(start + 1), text.length] as const
}

function normalizeIndexKey(part: string): string {
    const trimmed = part.trim()
    const descending = /\bdesc(\s+nulls\s+(first|last))?$/i.test(trimmed)
    const bare = trimmed
        .replace(/\s+(asc|desc)(\s+nulls\s+(first|last))?$/i, '')
        .replace(/\s+nulls\s+(first|last)$/i, '')
    const column = /^"?\w+"?$/.test(bare)
        ? bare.replaceAll('"', '').toLowerCase()
        : bare.replaceAll('"', '').replace(/\s+/g, ' ').toLowerCase()
    return descending ? `${column} desc` : column
}

function normalizePredicate(predicate: string): string {
    let normalized = predicate.trim().replace(/::[\w[\]]+/g, '')
    for (;;) {
        const trimmed = normalized.trim()
        if (!trimmed.startsWith('(')) break
        const [, after] = parenthesizedSpan(trimmed, 0)
        if (after !== trimmed.length) break
        normalized = trimmed.slice(1, -1)
    }
    return normalized.replace(/\s+/g, ' ').trim().toLowerCase()
}

/**
 * IF NOT EXISTS keeps whatever index already has the name, including a
 * divergent one from another migration or a hand-built index. A valid
 * existing index whose definition differs from this build's is refused
 * loudly instead of being silently recorded over.
 */
async function assertIndexDefinitionMatches(
    sql: SqlDatabase,
    statement: Extract<MaintenanceStatement, { kind: 'create-index' }>,
    label: string
): Promise<void> {
    const row = await sql
        .statement<
            {
                readonly definition: string
                readonly unique: number
                readonly partial: number
                readonly tableName: string
            },
            [string]
        >(
            `select pg_get_indexdef(x.indexrelid) as definition,
                    x.indisunique::int as unique,
                    (x.indpred is not null)::int as partial,
                    t.relname as tableName
             from pg_index x
             join pg_class i on i.oid = x.indexrelid
             join pg_class t on t.oid = x.indrelid
             join pg_namespace n on n.oid = i.relnamespace and n.nspname = current_schema()
             where i.relname = ?1`
        )
        .get(statement.name)
    if (row === null) return
    const actualColumns = splitTopLevel(firstParenthesized(row.definition)).map(normalizeIndexKey)
    const actualPredicate =
        row.partial === 1
            ? normalizePredicate(/where\s+([\s\S]+)$/i.exec(row.definition)?.[1] ?? '')
            : null
    const matches =
        row.tableName.toLowerCase() === statement.table &&
        (row.unique === 1) === statement.unique &&
        actualColumns.join(',') === statement.columns.join(',') &&
        actualPredicate === statement.predicate
    if (!matches) {
        const summarize = (
            unique: boolean,
            table: string,
            columns: readonly string[],
            predicate: string | null
        ) =>
            `${unique ? 'unique ' : ''}${table}(${columns.join(', ')})${predicate === null ? '' : ` where ${predicate}`}`
        throw new Error(
            `Index "${statement.name}" already exists with a different definition than migration ${label} requires ` +
                `(existing: ${summarize(row.unique === 1, row.tableName, actualColumns, actualPredicate)}; ` +
                `required: ${summarize(statement.unique, statement.table, statement.columns, statement.predicate)}). ` +
                `Drop or fix "${statement.name}" and retry; refusing to record over a divergent index.`
        )
    }
}
