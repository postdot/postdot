import { writeFile } from 'node:fs/promises'

import type { ChannelProfileDefinition } from '@postdot/core'

import {
    closeDatabase,
    closePostgresDatabase,
    createDatabase,
    createDatabaseFromSnapshot,
    createPostgresDatabase,
    type DatabaseHandle,
} from './client'
import { runMigrations } from './migrations'
import {
    dropPostgresTestDatabase,
    ensureMigratedPostgresTemplate,
    postgresDatabaseUrl,
} from './sql/postgres-test-admin'
import { createWorkspaceActorStore } from './workspace-actor-store'

/** Test fixture: an idempotent workspace row so projects can be created under the required ownership boundary. */
export async function seedTestWorkspace(
    database: DatabaseHandle,
    id = 'test-workspace'
): Promise<string> {
    await database.sql
        .statement(
            'insert into organization(id,name,slug,created_at) values (?1,?1,?1,1) on conflict do nothing'
        )
        .run(id)
    await database.sql
        .statement(
            'insert into workspaces(id,organization_id,name,slug,created_at,updated_at) values (?1,?1,?1,?1,1,1) on conflict do nothing'
        )
        .run(id)
    return id
}

/**
 * Test fixture: a project and the person who made it, written without the stores, which only know
 * the current schema. For databases stopped at an earlier migration.
 */
export async function seedTestProject(
    database: DatabaseHandle,
    input: { readonly name: string; readonly subjectId: string; readonly displayName: string }
): Promise<{ readonly project: { readonly id: string }; readonly actor: { readonly id: string } }> {
    const project = { id: `project-${input.subjectId}` }
    const actor = { id: `actor-${input.subjectId}` }
    await insertRow(database, 'projects', {
        ...project,
        name: input.name,
        workspaceId: await seedTestWorkspace(database),
    })
    await insertRow(database, 'actors', {
        ...actor,
        projectId: project.id,
        kind: 'human',
        subjectId: input.subjectId,
        displayName: input.displayName,
    })
    return { project, actor }
}

/** Test fixture: the workspace that owns a project, for rows that are workspace-scoped. */
export async function workspaceOf(database: DatabaseHandle, projectId: string): Promise<string> {
    const row = await database.sql
        .statement<{ workspaceId: string | null }, [string]>(
            'select workspace_id as workspaceId from projects where id = ?'
        )
        .get(projectId)
    if (!row?.workspaceId) throw new Error(`Project ${projectId} has no workspace`)
    return row.workspaceId
}

/** Test fixture: a workspace-owned channel with its first attachment and managing project. */
export async function seedWorkspaceChannel(
    database: DatabaseHandle,
    input: {
        readonly projectId: string
        readonly channelId: string
        readonly name: string
        readonly profileVersionId: string
        readonly profile: ChannelProfileDefinition
        /** Project actor recorded as the creator. */
        readonly createdByActorId: string
        readonly state?: 'active' | 'archived'
    }
): Promise<{ readonly workspaceId: string; readonly workspaceActorId: string }> {
    const sql = database.sql
    const current = await sql
        .statement<{ workspaceId: string | null }, [string]>(
            'select workspace_id as workspaceId from projects where id = ?'
        )
        .get(input.projectId)
    if (!current) throw new Error(`Project ${input.projectId} does not exist`)
    const workspaceId = current.workspaceId ?? (await seedTestWorkspace(database))
    if (current.workspaceId === null)
        await sql
            .statement('update projects set workspace_id = ? where id = ?')
            .run(workspaceId, input.projectId)
    const actor = await createWorkspaceActorStore(database).ensureFromProjectActor({
        workspaceId,
        projectActorId: input.createdByActorId,
    })
    if (!actor) throw new Error('The creator is not an actor of the project')
    const at = Date.now()
    const archived = input.state === 'archived'
    await sql
        .statement(
            `insert into channels (id,workspace_id,name,profile_version_id,state,archived_at,created_at,updated_at) values (?,?,?,?,?,?,?,?)`
        )
        .run(
            input.channelId,
            workspaceId,
            input.name,
            input.profileVersionId,
            archived ? 'archived' : 'active',
            archived ? at : null,
            at,
            at
        )
    await sql
        .statement(
            `insert into channel_profile_versions (id,workspace_id,channel_id,profile_id,version,origin,state,profile_json,profile_hash,schema_hash,created_by_actor_id,created_at,updated_at) values (?,?,?,?,?,?,'active',?,?,?,?,?,?)`
        )
        .run(
            input.profileVersionId,
            workspaceId,
            input.channelId,
            input.profile.id,
            input.profile.version,
            input.profile.origin,
            JSON.stringify(input.profile),
            input.profile.profileHash,
            input.profile.schemaHash,
            actor.id,
            at,
            at
        )
    await sql
        .statement(
            `insert into project_channel_attachments (project_id,channel_id,workspace_id,origin,attached_by_actor_id,attached_at) values (?,?,?,'explicit',?,?)`
        )
        .run(input.projectId, input.channelId, workspaceId, actor.id, at)
    await sql
        .statement(
            `insert into channel_managers (channel_id,project_id,workspace_id) values (?,?,?)`
        )
        .run(input.channelId, input.projectId, workspaceId)
    return { workspaceId, workspaceActorId: actor.id }
}

/** Test fixture: workspace membership, required before project grants take effect for a workspace project. */
export async function seedWorkspaceMember(
    database: DatabaseHandle,
    workspaceId: string,
    userId: string
): Promise<void> {
    await database.sql
        .statement(
            `insert into member (id, organization_id, user_id, role, created_at)
             select ?1, organization_id, ?2, 'member', 1 from workspaces where id = ?3 on conflict do nothing`
        )
        .run(`member:${workspaceId}:${userId}`, userId, workspaceId)
}

/** Engine selected for the test run: `POSTDOT_TEST_ENGINE=postgres` with `POSTDOT_TEST_POSTGRES_URL`. */
export const testEngine: 'sqlite' | 'postgres' =
    process.env.POSTDOT_TEST_ENGINE === 'postgres' ? 'postgres' : 'sqlite'

export interface TestDatabase {
    readonly database: DatabaseHandle
    close(): Promise<void>
}

/**
 * Test fixture: a migrated, empty database on the selected engine (ADR-097).
 * SQLite clones a process-local snapshot of one migrated in-memory database,
 * so each call is an isolated fresh database without re-running the migration
 * chain; PostgreSQL creates and later drops a disposable database cloned
 * from a migrated template.
 */
export async function openTestDatabase(): Promise<TestDatabase> {
    const opened = await openEngineDatabase()
    openedTestDatabases.set(opened.database, opened)
    return opened
}

/**
 * Test fixture: a handle that counts the statements a store executes, so a
 * test can assert how a read scales with its rows instead of only which rows it
 * returned. Statements are counted when they run, because a store prepares its
 * SQL once and executes it many times. Everything else is delegated, so the
 * store behaves as it does in production. Close the original handle, never the
 * wrapper.
 */
export function countingDatabaseHandle(database: DatabaseHandle): {
    readonly counter: { statements: number }
    readonly handle: DatabaseHandle
} {
    const counter = { statements: 0 }
    const sql = database.sql
    return {
        counter,
        handle: {
            sql: new Proxy(sql, {
                get(target, property) {
                    if (property === 'statement') {
                        return (text: string) =>
                            new Proxy(target.statement(text), {
                                get(statement, method) {
                                    const value = Reflect.get(statement, method, statement)
                                    if (typeof value !== 'function') return value
                                    return (...args: unknown[]) => {
                                        counter.statements += 1
                                        return value.apply(statement, args)
                                    }
                                },
                            })
                    }
                    const value = Reflect.get(target, property, target)
                    return typeof value === 'function' ? value.bind(target) : value
                },
            }),
        },
    }
}

const openedTestDatabases = new WeakMap<DatabaseHandle, TestDatabase>()

/** Closes a database returned by `openTestDatabase` (drops it on PostgreSQL). */
export async function closeTestDatabase(database: DatabaseHandle): Promise<void> {
    const opened = openedTestDatabases.get(database)
    if (opened === undefined) throw new Error('Not a database opened by openTestDatabase')
    openedTestDatabases.delete(database)
    await opened.close()
}

let sqliteTemplateSnapshot: Promise<Uint8Array> | undefined

/**
 * The process-local migrated SQLite template: one in-memory database is
 * migrated once and serialized; every test database then deserializes a copy
 * of those bytes. Concurrent first calls share the single build, and a failed
 * build is forgotten so the next call can retry.
 */
function sqliteTemplate(): Promise<Uint8Array> {
    sqliteTemplateSnapshot ??= buildSqliteTemplate().catch(error => {
        sqliteTemplateSnapshot = undefined
        throw error
    })
    return sqliteTemplateSnapshot
}

async function buildSqliteTemplate(): Promise<Uint8Array> {
    const database = createDatabase(':memory:')
    try {
        await runMigrations(database)
        return database.$client.serialize()
    } finally {
        closeDatabase(database)
    }
}

/**
 * Test fixture: writes a migrated SQLite database to `filename` from the same
 * process-local template `openTestDatabase` deserializes. A command that takes
 * a database path (recovery, bootstrap) opens a fresh file and would otherwise
 * pay the whole migration chain: about a third of a second here, and enough on
 * a loaded CI runner to put a one second test over its budget. The bytes are a
 * complete database image, so opening the file needs no migration step.
 */
export async function writeMigratedSqliteDatabase(filename: string): Promise<void> {
    await writeFile(filename, await sqliteTemplate())
}

async function openEngineDatabase(): Promise<TestDatabase> {
    if (testEngine === 'sqlite') {
        const database = createDatabaseFromSnapshot(await sqliteTemplate())
        return {
            database,
            async close() {
                closeDatabase(database)
            },
        }
    }
    const url = process.env.POSTDOT_TEST_POSTGRES_URL
    if (url === undefined) {
        throw new Error('POSTDOT_TEST_ENGINE=postgres requires POSTDOT_TEST_POSTGRES_URL')
    }
    const template = await ensureMigratedPostgresTemplate(url)
    const name = `postdot_test_${crypto.randomUUID().replaceAll('-', '')}`
    await template.admin.unsafe(
        `create database ${name} template ${template.templateName} strategy ${template.cloneStrategy}`
    )
    const database = createPostgresDatabase(postgresDatabaseUrl(url, name), { max: 4 })
    return {
        database,
        async close() {
            await closePostgresDatabase(database)
            await dropPostgresTestDatabase(template.admin, name)
        },
    }
}

/** Test fixture: foreign-key violations left in the database (always none on PostgreSQL). */
export async function foreignKeyViolations(database: DatabaseHandle): Promise<unknown[]> {
    if (database.sql.dialect === 'postgres') return []
    return database.sql.statement('pragma foreign_key_check').all()
}

export interface RejectingTrigger {
    readonly name: string
    readonly table: string
    readonly timing: 'before' | 'after'
    readonly event: 'insert' | 'update' | 'delete'
    /** Row condition using `new.` / `old.` references, valid on both engines. */
    readonly when?: string
    readonly message: string
}

const rejectingTriggers = new WeakMap<DatabaseHandle, Map<string, string>>()

/** Test fixture: a trigger that aborts matching writes with `message`, on either engine. */
export async function installRejectingTrigger(
    database: DatabaseHandle,
    trigger: RejectingTrigger
): Promise<void> {
    const { name, table, timing, event, when, message } = trigger
    const quoted = message.replaceAll("'", "''")
    if (database.sql.dialect === 'postgres') {
        await database.sql.exec(`
            create function ${name}_fn() returns trigger language plpgsql as $$
            begin
                ${when === undefined ? '' : `if not (${when}) then return ${event === 'delete' ? 'old' : 'new'}; end if;`}
                raise exception '${quoted}';
            end
            $$;
            create trigger ${name} ${timing} ${event} on "${table}" for each row execute function ${name}_fn();
        `)
    } else {
        await database.sql.exec(`
            create temp trigger ${name} ${timing} ${event} on ${table}
            ${when === undefined ? '' : `when ${when}`}
            begin select raise(abort, '${quoted}'); end
        `)
    }
    const installed = rejectingTriggers.get(database) ?? new Map<string, string>()
    installed.set(name, table)
    rejectingTriggers.set(database, installed)
}

export async function dropRejectingTrigger(database: DatabaseHandle, name: string): Promise<void> {
    const table = rejectingTriggers.get(database)?.get(name)
    if (table === undefined) throw new Error(`Unknown rejecting trigger ${name}`)
    if (database.sql.dialect === 'postgres') {
        await database.sql.exec(`drop trigger ${name} on "${table}"; drop function ${name}_fn();`)
    } else {
        await database.sql.exec(`drop trigger ${name}`)
    }
    rejectingTriggers.get(database)!.delete(name)
}

/** Test fixture: column encodings Drizzle used to apply (JSON text, 0/1 flags, epoch milliseconds). */
export type ColumnMode = 'json' | 'boolean' | 'timestamp'

export function toDbValue(mode: ColumnMode, value: unknown): string | number | null {
    if (value === null || value === undefined) return null
    if (mode === 'json') return JSON.stringify(value)
    if (mode === 'boolean') return value ? 1 : 0
    return value instanceof Date ? value.getTime() : (value as number)
}

export function fromDbRow<Row = Record<string, unknown>>(
    row: Record<string, unknown>,
    modes: Readonly<Record<string, ColumnMode>>
): Row {
    const decoded: Record<string, unknown> = { ...row }
    for (const [field, mode] of Object.entries(modes)) {
        const value = decoded[field]
        if (value === null || value === undefined) continue
        decoded[field] =
            mode === 'json'
                ? JSON.parse(value as string)
                : mode === 'boolean'
                  ? value === 1 || value === true
                  : new Date(value as number)
    }
    return decoded as Row
}

/** Test fixture: a row read by raw SQL in assertions, typed loosely like Drizzle's inferred rows. */
// oxlint-disable-next-line typescript/no-explicit-any
export type TestRow = Record<string, any>

/**
 * Test fixture: inserts one row from camelCase fields (columns are their
 * snake_case form), skipping undefined values like Drizzle did and encoding
 * dates, booleans and JSON objects as stored.
 */
export async function insertRow(
    database: DatabaseHandle,
    table: string,
    values: object | readonly object[]
): Promise<void> {
    if (Array.isArray(values)) {
        for (const row of values as readonly object[]) await insertRow(database, table, row)
        return
    }
    const entries = Object.entries(values).filter(([, value]) => value !== undefined)
    const columns = entries.map(
        ([field]) => `"${field.replace(/[A-Z]/g, c => `_${c.toLowerCase()}`)}"`
    )
    const params = entries.map(([, value]) =>
        value instanceof Date
            ? value.getTime()
            : typeof value === 'boolean'
              ? value
                  ? 1
                  : 0
              : value !== null && typeof value === 'object' && !(value instanceof Uint8Array)
                ? JSON.stringify(value)
                : value
    ) as (string | number | bigint | Uint8Array | null)[]
    await database.sql
        .statement(
            `insert into "${table}" (${columns.join(', ')}) values (${params.map((_, i) => `?${i + 1}`).join(', ')})`
        )
        .run(...params)
}
