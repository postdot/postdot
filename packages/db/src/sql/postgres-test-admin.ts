import { createHash } from 'node:crypto'

import { SQL } from 'bun'

import { closePostgresDatabase, createPostgresDatabase } from '../client'
import { loadPortableMigrations, runPortableMigrations } from './migrator'

/** Arbitrary constant identifying Postdot's PostgreSQL test template build lock. */
const postgresTestTemplateLock = 7_310_201_613

export type PostgresCloneStrategy = 'file_copy' | 'wal_log'

export interface PostgresAdminContext {
    readonly admin: SQL
    readonly cloneStrategy: PostgresCloneStrategy
}

export interface PostgresTemplateContext extends PostgresAdminContext {
    readonly templateName: string
}

const adminContexts = new Map<string, Promise<PostgresAdminContext>>()
const templateContexts = new Map<string, Promise<PostgresTemplateContext>>()

export function postgresDatabaseUrl(serverUrl: string, databaseName: string): string {
    const target = new URL(serverUrl)
    target.pathname = `/${databaseName}`
    return target.toString()
}

export function getPostgresAdminContext(serverUrl: string): Promise<PostgresAdminContext> {
    let pending = adminContexts.get(serverUrl)
    if (pending === undefined) {
        pending = createPostgresAdminContext(serverUrl).catch(error => {
            adminContexts.delete(serverUrl)
            throw error
        })
        adminContexts.set(serverUrl, pending)
    }
    return pending
}

async function createPostgresAdminContext(serverUrl: string): Promise<PostgresAdminContext> {
    const admin = new SQL(serverUrl, { max: 4, idleTimeout: 10 })
    try {
        const [row] = (await admin.unsafe('show fsync')) as { fsync?: string }[]
        // Ephemeral test servers with fsync=off copy template directories much faster
        // with file_copy; durable servers with fsync=on avoid file_copy's forced checkpoints.
        const cloneStrategy: PostgresCloneStrategy = row?.fsync === 'off' ? 'file_copy' : 'wal_log'
        return { admin, cloneStrategy }
    } catch (error) {
        await admin.close().catch(() => {})
        throw error
    }
}

function migrationFingerprint(): string {
    const hash = createHash('sha256')
    for (const migration of loadPortableMigrations()) {
        hash.update(`${migration.id}:${migration.name}:${migration.checksum}\n`)
    }
    return hash.digest('hex').slice(0, 16)
}

/**
 * Ensures one migrated template database exists on the target PostgreSQL server
 * for the current portable migration set. Concurrent processes coordinate via
 * an advisory lock and publish the template atomically via `ALTER DATABASE RENAME`.
 */
export function ensureMigratedPostgresTemplate(
    serverUrl: string
): Promise<PostgresTemplateContext> {
    const templateName = `postdot_tpl_${migrationFingerprint()}`
    const cacheKey = `${serverUrl}\0${templateName}`
    let pending = templateContexts.get(cacheKey)
    if (pending === undefined) {
        pending = buildOrReuseTemplate(serverUrl, templateName).catch(error => {
            templateContexts.delete(cacheKey)
            throw error
        })
        templateContexts.set(cacheKey, pending)
    }
    return pending
}

async function buildOrReuseTemplate(
    serverUrl: string,
    templateName: string
): Promise<PostgresTemplateContext> {
    const context = await getPostgresAdminContext(serverUrl)
    const connection = await context.admin.reserve()
    try {
        await connection.unsafe('select pg_advisory_lock($1)', [postgresTestTemplateLock])
        try {
            const existing = (await connection.unsafe(
                'select 1 from pg_database where datname = $1',
                [templateName]
            )) as unknown[]
            if (existing.length === 0) {
                const staging = `postdot_tpl_build_${crypto.randomUUID().replaceAll('-', '')}`
                await connection.unsafe(
                    `create database ${staging} strategy ${context.cloneStrategy}`
                )
                try {
                    // max > 1: migration maintenance holds one pooled
                    // connection for its advisory lock while it executes.
                    const stagingDb = createPostgresDatabase(
                        postgresDatabaseUrl(serverUrl, staging),
                        { max: 4 }
                    )
                    try {
                        await runPortableMigrations(stagingDb)
                    } finally {
                        await closePostgresDatabase(stagingDb)
                    }
                    const idle = await waitForDatabaseIdle(connection, staging, 5_000)
                    if (!idle) {
                        await connection.unsafe(
                            'select pg_terminate_backend(pid) from pg_stat_activity where datname = $1',
                            [staging]
                        )
                        await waitForDatabaseIdle(connection, staging, 5_000)
                    }
                    await connection.unsafe(`alter database ${staging} rename to ${templateName}`)
                } catch (error) {
                    await connection
                        .unsafe(`drop database if exists ${staging} with (force)`)
                        .catch(() => {})
                    throw error
                }
            }
        } finally {
            await connection
                .unsafe('select pg_advisory_unlock($1)', [postgresTestTemplateLock])
                .catch(() => {})
        }
    } finally {
        await connection.release()
    }
    return { ...context, templateName }
}

type QueryExecutor = Pick<SQL, 'unsafe'>

export async function waitForDatabaseIdle(
    executor: QueryExecutor,
    databaseName: string,
    timeoutMs = 500
): Promise<boolean> {
    const deadline = Date.now() + timeoutMs
    for (;;) {
        const [row] = (await executor.unsafe(
            'select count(*)::int as count from pg_stat_activity where datname = $1',
            [databaseName]
        )) as { count: number }[]
        if ((row?.count ?? 0) === 0) return true
        if (Date.now() >= deadline) return false
        await Bun.sleep(2)
    }
}

function isDatabaseInUseError(error: unknown): boolean {
    if (error === null || typeof error !== 'object') return false
    const record = error as { readonly errno?: unknown; readonly code?: unknown }
    return record.errno === '55006' || record.code === '55006'
}

/**
 * Drops a disposable test database, waiting briefly for closed client backends
 * to disappear so PostgreSQL does not pay `WITH (FORCE)`'s backend termination
 * wait loop when the caller already closed its pool.
 */
export async function dropPostgresTestDatabase(admin: SQL, databaseName: string): Promise<void> {
    if (await waitForDatabaseIdle(admin, databaseName)) {
        try {
            await admin.unsafe(`drop database if exists ${databaseName}`)
            return
        } catch (error) {
            if (!isDatabaseInUseError(error)) throw error
        }
    }
    await admin.unsafe(`drop database if exists ${databaseName} with (force)`)
}
