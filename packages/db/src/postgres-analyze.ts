import type { DatabaseHandle } from './client'
import { loadPortableMigrations, type PortableMigration } from './sql/migrator'

/**
 * PostgreSQL planner-statistics refresh, scoped to the tables a change
 * actually touched. A database that just gained tables, columns or rows by
 * migration or bulk load has no statistics worth the name until autovacuum
 * gets to it, and several reads collapse in the meantime (measured in
 * server-performance-2026-12-16). Callers run this after startup
 * migrations (background, server) or after a transfer import (foreground,
 * import process); `runMigrations` itself never analyzes.
 */

const analyzeStatementTimeout = '120s'

const touchedTablePatterns: readonly RegExp[] = [
    /\bcreate\s+table\s+(?:if\s+not\s+exists\s+)?"?([\w]+)"?/gi,
    /\balter\s+table\s+(?:if\s+exists\s+)?"?([\w]+)"?/gi,
    /\bdrop\s+table\s+(?:if\s+exists\s+)?"?([\w]+)"?/gi,
    /\bcreate\s+(?:unique\s+)?index\s+(?:concurrently\s+)?(?:if\s+not\s+exists\s+)?"?[\w]+"?\s+on\s+(?:[\w]+\s*\.\s*)?"?([\w]+)"?/gi,
    /\binsert\s+into\s+"?([\w]+)"?/gi,
    /\bupdate\s+(?:only\s+)?"?([\w]+)"?/gi,
    /\bdelete\s+from\s+"?([\w]+)"?/gi,
    /\btruncate\s+(?:table\s+)?"?([\w]+)"?/gi,
]

/** The table names a set of migrations' SQL reads or writes. */
export function tablesTouchedByMigrations(migrations: readonly PortableMigration[]): string[] {
    const names = new Set<string>()
    for (const migration of migrations) {
        for (const section of migration.sections) {
            for (const pattern of touchedTablePatterns) {
                for (const match of section.sql.matchAll(pattern)) {
                    names.add(match[1]!.toLowerCase())
                }
            }
        }
    }
    return [...names].sort()
}

export interface PostgresAnalyzeResult {
    /** Tables analyzed and verified (last_analyze populated afterwards). */
    readonly analyzed: readonly string[]
    /** Tables not analyzed: not owned by this role, or analyze unverified. */
    readonly skipped: readonly string[]
}

/**
 * Analyzes the given tables this role owns; tables owned by someone else
 * are skipped (ANALYZE requires ownership), and every analyzed table is
 * verified against pg_stat_user_tables afterwards.
 */
export async function analyzePostgresTables(
    database: DatabaseHandle,
    tables: readonly string[]
): Promise<PostgresAnalyzeResult> {
    const sql = database.sql
    if (sql.dialect !== 'postgres') return { analyzed: [], skipped: [] }
    const unique = [...new Set(tables.map(table => table.toLowerCase()))].filter(table =>
        /^\w+$/.test(table)
    )
    if (unique.length === 0) return { analyzed: [], skipped: [] }

    const placeholders = unique.map((_, index) => `?${index + 1}`).join(', ')
    const currentUser =
        (await sql.statement<{ readonly user: string }>('select current_user as "user"').get())
            ?.user ?? ''
    const ownerRows = await sql
        .statement<{ readonly tablename: string; readonly tableowner: string }, string[]>(
            `select tablename, tableowner from pg_tables
             where schemaname = current_schema() and tablename in (${placeholders})`
        )
        .all(...unique)
    const owners = new Map(ownerRows.map(row => [row.tablename, row.tableowner]))
    const skipped: string[] = unique.filter(
        table => owners.has(table) && owners.get(table) !== currentUser
    )
    const owned = unique.filter(table => owners.get(table) === currentUser)

    const attempted: string[] = []
    for (const table of owned) {
        try {
            await sql.transaction(async () => {
                await sql.exec(`set local statement_timeout = '${analyzeStatementTimeout}'`)
                await sql.exec(`analyze "${table}"`)
            })
            attempted.push(table)
        } catch (error) {
            console.warn(
                `[postdot-migrations] ANALYZE of ${table} failed: ${error instanceof Error ? error.message : String(error)}`
            )
        }
    }
    if (attempted.length === 0) return { analyzed: [], skipped: skipped.sort() }

    const analyzePlaceholders = attempted.map((_, index) => `?${index + 1}`).join(', ')
    const statRows = await sql
        .statement<{ readonly relname: string; readonly lastAnalyze: string | null }, string[]>(
            `select relname, last_analyze::text as "lastAnalyze" from pg_stat_user_tables
             where schemaname = current_schema() and relname in (${analyzePlaceholders})`
        )
        .all(...attempted)
    const verified = new Map(statRows.map(row => [row.relname, row.lastAnalyze !== null]))
    const analyzed = attempted.filter(table => verified.get(table) === true)
    const unverified = attempted.filter(table => verified.get(table) !== true)
    return { analyzed, skipped: [...skipped, ...unverified].sort() }
}

/** Analyzes every table the given migrations touched. */
export async function analyzeAppliedMigrations(
    database: DatabaseHandle,
    migrations: readonly PortableMigration[]
): Promise<PostgresAnalyzeResult> {
    if (migrations.length === 0) return { analyzed: [], skipped: [] }
    return analyzePostgresTables(database, tablesTouchedByMigrations(migrations))
}

/** Analyzes the tables touched by migrations applied under the given names. */
export async function analyzeAppliedMigrationNames(
    database: DatabaseHandle,
    appliedNames: readonly string[],
    migrationsFolder: string
): Promise<PostgresAnalyzeResult> {
    if (appliedNames.length === 0 || database.sql.dialect !== 'postgres') {
        return { analyzed: [], skipped: [] }
    }
    const wanted = new Set(appliedNames)
    const migrations = loadPortableMigrations(migrationsFolder).filter(migration =>
        wanted.has(`${String(migration.id).padStart(4, '0')}_${migration.name}`)
    )
    return analyzeAppliedMigrations(database, migrations)
}
