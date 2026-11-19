import { Database } from 'bun:sqlite'
import { randomUUID } from 'node:crypto'
import { chmodSync, mkdirSync, statSync } from 'node:fs'
import { join, resolve } from 'node:path'

import { backupDatabase } from './backup'
import type { DatabaseHandle } from './client'
import { acquireRuntimeQuiescenceLock } from './runtime-quiescence'

const SQLITE_BUSY_TIMEOUT_MILLISECONDS = 5_000

export interface LocalAccountPasswordRecoveryOptions {
    readonly databaseFilename: string
    readonly email: string
    readonly passwordHash: string
    readonly now?: () => number
}

export interface LocalAccountPasswordRecoveryResult {
    readonly databaseFilename: string
    readonly backupFilename: string
    readonly email: string
    readonly revokedSessionCount: number
    readonly invalidatedResetTokenCount: number
}

interface RecoverableCredential {
    readonly userId: string
    readonly accountId: string
}

/** Resets one existing email/password account while the Postdot runtime is stopped. */
export function recoverLocalAccountPassword(
    options: LocalAccountPasswordRecoveryOptions
): LocalAccountPasswordRecoveryResult {
    const databaseFilename = resolve(options.databaseFilename)
    const email = options.email.trim()
    const now = options.now ?? Date.now

    if (email.length === 0) throw new Error('An account email is required')
    if (options.passwordHash.length === 0) throw new Error('A password hash is required')
    if (!statSync(databaseFilename).isFile()) {
        throw new Error(`The target database is not a regular file: ${databaseFilename}`)
    }

    const runtimeLock = acquireRuntimeQuiescenceLock(databaseFilename, 'recovery')
    try {
        const preflight = openReadOnlyDatabase(databaseFilename)
        let credential: RecoverableCredential
        try {
            assertPostdotSchema(preflight, databaseFilename)
            credential = findRecoverableCredential(preflight, email)
        } finally {
            preflight.close()
        }

        const backupDirectory = createRecoveryBackupDirectory(databaseFilename, now())
        mkdirSync(backupDirectory, { mode: 0o700 })
        const backupFilename = join(backupDirectory, 'database.sqlite')
        try {
            backupDatabase(databaseFilename, backupFilename)
            chmodSync(backupFilename, 0o600)
        } catch (error) {
            throw new Error(
                `Could not safely create the recovery backup in ${backupDirectory}; the account was not changed`,
                { cause: error }
            )
        }

        const database = new Database(databaseFilename)
        database.run('PRAGMA foreign_keys = ON')
        database.run(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MILLISECONDS}`)
        try {
            const recover = database.transaction(() => {
                const currentCredential = findRecoverableCredential(database, email)
                if (
                    currentCredential.userId !== credential.userId ||
                    currentCredential.accountId !== credential.accountId
                ) {
                    throw new Error('The selected account changed during recovery')
                }

                const updated = database
                    .query(
                        `UPDATE account
                         SET password = ?1, updated_at = ?2
                         WHERE id = ?3 AND user_id = ?4 AND provider_id = 'credential'`
                    )
                    .run(options.passwordHash, now(), credential.accountId, credential.userId)
                if (updated.changes !== 1) {
                    throw new Error('The selected email/password credential could not be updated')
                }

                const revokedSessionCount = database
                    .query('DELETE FROM session WHERE user_id = ?1')
                    .run(credential.userId).changes
                const invalidatedResetTokenCount = database
                    .query(
                        `DELETE FROM verification
                         WHERE identifier LIKE 'reset-password:%' AND value = ?1`
                    )
                    .run(credential.userId).changes

                return { revokedSessionCount, invalidatedResetTokenCount }
            })

            const counts = recover.immediate()
            return {
                databaseFilename,
                backupFilename,
                email,
                ...counts,
            }
        } finally {
            database.close()
        }
    } finally {
        runtimeLock.release()
    }
}

function findRecoverableCredential(database: Database, email: string): RecoverableCredential {
    const users = database
        .query<{ readonly id: string }, [email: string]>(
            'SELECT id FROM "user" WHERE lower(email) = lower(?1)'
        )
        .all(email)

    if (users.length === 0) throw new Error('No Postdot account exists for that email address')
    if (users.length > 1) {
        throw new Error(
            'More than one account matches that email address; recovery was not applied'
        )
    }

    const user = users[0]
    if (user === undefined) throw new Error('The selected Postdot account could not be read')

    const credentials = database
        .query<{ readonly id: string }, [userId: string]>(
            `SELECT id FROM account
             WHERE user_id = ?1 AND provider_id = 'credential'`
        )
        .all(user.id)

    if (credentials.length === 0) {
        throw new Error('The selected account has no email/password credential to recover')
    }
    if (credentials.length > 1) {
        throw new Error('The selected account has ambiguous email/password credentials')
    }

    const credential = credentials[0]
    if (credential === undefined) {
        throw new Error('The selected email/password credential could not be read')
    }

    return { userId: user.id, accountId: credential.id }
}

function openReadOnlyDatabase(filename: string): Database {
    const database = new Database(filename, { readonly: true })
    database.run(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MILLISECONDS}`)
    return database
}

function assertPostdotSchema(database: Database, filename: string): void {
    const migrationsTable = database
        .query<{ readonly name: string }, []>(
            `SELECT name FROM sqlite_master
             WHERE type = 'table' AND name IN ('postdot_migrations', '__drizzle_migrations')`
        )
        .get()
    if (migrationsTable === null || migrationsTable === undefined) {
        throw new Error(`The target file is not a Postdot database: ${filename}`)
    }
}

function createRecoveryBackupDirectory(
    databaseFilename: string,
    timestamp: number,
    label = 'before-password-recovery'
): string {
    const timestampLabel = new Date(timestamp).toISOString().replaceAll(':', '-').replace('.', '-')
    return `${databaseFilename}.${label}-${timestampLabel}-${randomUUID()}`
}

export interface DatabaseAccountPasswordRecoveryResult {
    readonly email: string
    readonly revokedSessionCount: number
    readonly invalidatedResetTokenCount: number
}

/**
 * Resets one existing email/password account through the persistence port,
 * for the PostgreSQL profile. One transaction changes the hash, revokes the
 * account's sessions and invalidates its reset links; nothing else changes.
 * The operator takes a database backup with the PostgreSQL tooling first.
 */
export async function recoverAccountPasswordInDatabase(
    database: DatabaseHandle,
    options: { readonly email: string; readonly passwordHash: string; readonly now?: () => number }
): Promise<DatabaseAccountPasswordRecoveryResult> {
    const email = options.email.trim()
    const now = options.now ?? Date.now
    if (email.length === 0) throw new Error('An account email is required')
    if (options.passwordHash.length === 0) throw new Error('A password hash is required')
    const { sql } = database
    return sql.transaction(async () => {
        const users = await sql
            .statement<{ readonly id: string }, [string]>(
                'SELECT id FROM "user" WHERE lower(email) = lower(?1)'
            )
            .all(email)
        if (users.length === 0) throw new Error('No Postdot account exists for that email address')
        if (users.length > 1)
            throw new Error(
                'More than one account matches that email address; recovery was not applied'
            )
        const userId = users[0]!.id
        const credentials = await sql
            .statement<{ readonly id: string }, [string]>(
                "SELECT id FROM account WHERE user_id = ?1 AND provider_id = 'credential'"
            )
            .all(userId)
        if (credentials.length === 0)
            throw new Error('The selected account has no email/password credential to recover')
        if (credentials.length > 1)
            throw new Error('The selected account has ambiguous email/password credentials')
        const updated = await sql
            .statement(
                `UPDATE account SET password = ?1, updated_at = ?2
                 WHERE id = ?3 AND user_id = ?4 AND provider_id = 'credential'`
            )
            .run(options.passwordHash, now(), credentials[0]!.id, userId)
        if (updated.changes !== 1)
            throw new Error('The selected email/password credential could not be updated')
        const revokedSessionCount = (
            await sql.statement('DELETE FROM session WHERE user_id = ?1').run(userId)
        ).changes
        const invalidatedResetTokenCount = (
            await sql
                .statement(
                    "DELETE FROM verification WHERE identifier LIKE 'reset-password:%' AND value = ?1"
                )
                .run(userId)
        ).changes
        return { email, revokedSessionCount, invalidatedResetTokenCount }
    }, 'immediate')
}

const OFFLINE_RECOVERY_ACTOR_SUBJECT = 'postdot:offline-recovery'
const OFFLINE_RECOVERY_ACTOR_NAME = 'Postdot offline recovery'
const TWO_FACTOR_RESET_AUDIT_ACTION = 'account.two_factor_reset'

export interface LocalAccountTwoFactorResetOptions {
    readonly databaseFilename: string
    readonly email: string
    readonly now?: () => number
}

export interface DatabaseAccountTwoFactorResetResult {
    readonly email: string
    readonly clearedTwoFactorCount: number
    readonly clearedTrustedDeviceCount: number
    readonly clearedPendingChallengeCount: number
    readonly auditEventId: string | null
}

export interface LocalAccountTwoFactorResetResult extends DatabaseAccountTwoFactorResetResult {
    readonly databaseFilename: string
    readonly backupFilename: string
}

/** Disables two-factor authentication for one account while the SQLite runtime is stopped. */
export function resetLocalAccountTwoFactor(
    options: LocalAccountTwoFactorResetOptions
): LocalAccountTwoFactorResetResult {
    const databaseFilename = resolve(options.databaseFilename)
    const email = options.email.trim()
    const now = options.now ?? Date.now

    if (email.length === 0) throw new Error('An account email is required')
    if (!statSync(databaseFilename).isFile()) {
        throw new Error(`The target database is not a regular file: ${databaseFilename}`)
    }

    const runtimeLock = acquireRuntimeQuiescenceLock(databaseFilename, 'recovery')
    try {
        const preflight = openReadOnlyDatabase(databaseFilename)
        let userId: string
        try {
            assertPostdotSchema(preflight, databaseFilename)
            userId = findAccountUserId(preflight, email)
        } finally {
            preflight.close()
        }

        const backupDirectory = createRecoveryBackupDirectory(
            databaseFilename,
            now(),
            'before-two-factor-reset'
        )
        mkdirSync(backupDirectory, { mode: 0o700 })
        const backupFilename = join(backupDirectory, 'database.sqlite')
        try {
            backupDatabase(databaseFilename, backupFilename)
            chmodSync(backupFilename, 0o600)
        } catch (error) {
            throw new Error(
                `Could not safely create the recovery backup in ${backupDirectory}; the account was not changed`,
                { cause: error }
            )
        }

        const database = new Database(databaseFilename)
        database.run('PRAGMA foreign_keys = ON')
        database.run(`PRAGMA busy_timeout = ${SQLITE_BUSY_TIMEOUT_MILLISECONDS}`)
        try {
            const reset = database.transaction(() => {
                const currentUserId = findAccountUserId(database, email)
                if (currentUserId !== userId) {
                    throw new Error('The selected account changed during recovery')
                }

                const timestamp = now()
                database
                    .query('UPDATE "user" SET two_factor_enabled = 0, updated_at = ?1 WHERE id = ?2')
                    .run(timestamp, userId)

                const clearedTwoFactorCount = database
                    .query('DELETE FROM two_factor WHERE user_id = ?1')
                    .run(userId).changes
                const clearedTrustedDeviceCount = database
                    .query(
                        `DELETE FROM verification
                         WHERE identifier LIKE 'trust-device-%' AND value = ?1`
                    )
                    .run(userId).changes
                const clearedPendingChallengeCount = database
                    .query(
                        `DELETE FROM verification
                         WHERE identifier LIKE '2fa-%' AND value = ?1`
                    )
                    .run(userId).changes

                const auditEventId = appendSqliteTwoFactorResetAuditEvent(database, {
                    userId,
                    email,
                    clearedTwoFactorCount,
                    clearedTrustedDeviceCount,
                    clearedPendingChallengeCount,
                    timestamp,
                })

                return {
                    clearedTwoFactorCount,
                    clearedTrustedDeviceCount,
                    clearedPendingChallengeCount,
                    auditEventId,
                }
            })

            const counts = reset.immediate()
            return {
                databaseFilename,
                backupFilename,
                email,
                ...counts,
            }
        } finally {
            database.close()
        }
    } finally {
        runtimeLock.release()
    }
}

/**
 * Disables two-factor authentication for one account through the persistence port,
 * for the PostgreSQL profile. One transaction disables two-factor, removes stored
 * secrets, backup codes and trusted devices, and appends an audit journal entry.
 */
export async function resetAccountTwoFactorInDatabase(
    database: DatabaseHandle,
    options: { readonly email: string; readonly now?: () => number }
): Promise<DatabaseAccountTwoFactorResetResult> {
    const email = options.email.trim()
    const now = options.now ?? Date.now
    if (email.length === 0) throw new Error('An account email is required')
    const { sql } = database
    return sql.transaction(async () => {
        const users = await sql
            .statement<{ readonly id: string }, [string]>(
                'SELECT id FROM "user" WHERE lower(email) = lower(?1)'
            )
            .all(email)
        if (users.length === 0) throw new Error('No Postdot account exists for that email address')
        if (users.length > 1)
            throw new Error(
                'More than one account matches that email address; recovery was not applied'
            )
        const userId = users[0]!.id
        const timestamp = now()

        await sql
            .statement('UPDATE "user" SET two_factor_enabled = 0, updated_at = ?1 WHERE id = ?2')
            .run(timestamp, userId)

        const clearedTwoFactorCount = (
            await sql.statement('DELETE FROM two_factor WHERE user_id = ?1').run(userId)
        ).changes
        const clearedTrustedDeviceCount = (
            await sql
                .statement(
                    "DELETE FROM verification WHERE identifier LIKE 'trust-device-%' AND value = ?1"
                )
                .run(userId)
        ).changes
        const clearedPendingChallengeCount = (
            await sql
                .statement("DELETE FROM verification WHERE identifier LIKE '2fa-%' AND value = ?1")
                .run(userId)
        ).changes

        const workspace =
            (await sql
                .statement<{ readonly id: string }, [string]>(
                    `SELECT w.id
                     FROM workspaces w
                     INNER JOIN member m ON m.organization_id = w.organization_id
                     WHERE m.user_id = ?1
                     ORDER BY w.created_at, w.id
                     LIMIT 1`
                )
                .get(userId)) ??
            (await sql
                .statement<{ readonly id: string }, []>(
                    'SELECT id FROM workspaces ORDER BY created_at, id LIMIT 1'
                )
                .get())

        let auditEventId: string | null = null
        if (workspace !== null) {
            const existingActor = await sql
                .statement<{ readonly id: string }, [string, string]>(
                    `SELECT id FROM actors
                     WHERE workspace_id = ?1 AND kind = 'system' AND subject_id = ?2
                     LIMIT 1`
                )
                .get(workspace.id, OFFLINE_RECOVERY_ACTOR_SUBJECT)
            let actorId = existingActor?.id ?? null
            if (actorId === null) {
                actorId = randomUUID()
                await sql
                    .statement<
                        void,
                        [string, string, string, string, number, number]
                    >(
                        `INSERT INTO actors (
                             id, project_id, workspace_id, origin_actor_id, kind, subject_id, display_name, created_at, updated_at
                         ) VALUES (?1, NULL, ?2, NULL, 'system', ?3, ?4, ?5, ?6)`
                    )
                    .run(
                        actorId,
                        workspace.id,
                        OFFLINE_RECOVERY_ACTOR_SUBJECT,
                        OFFLINE_RECOVERY_ACTOR_NAME,
                        timestamp,
                        timestamp
                    )
            }
            auditEventId = randomUUID()
            const metadataJson = JSON.stringify({
                email,
                clearedTwoFactorCount,
                clearedTrustedDeviceCount,
                clearedPendingChallengeCount,
                source: 'offline_cli',
            })
            await sql
                .statement<
                    void,
                    [string, string, string, string, string, string, string, number]
                >(
                    `INSERT INTO audit_events (
                         id, project_id, workspace_id, actor_id, action, entity_type, entity_id,
                         metadata_json, event_version, correlation_id, causation_id, created_at
                     ) VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7, 1, NULL, NULL, ?8)`
                )
                .run(
                    auditEventId,
                    workspace.id,
                    actorId,
                    TWO_FACTOR_RESET_AUDIT_ACTION,
                    'user',
                    userId,
                    metadataJson,
                    timestamp
                )
        }

        return {
            email,
            clearedTwoFactorCount,
            clearedTrustedDeviceCount,
            clearedPendingChallengeCount,
            auditEventId,
        }
    }, 'immediate')
}

function findAccountUserId(database: Database, email: string): string {
    const users = database
        .query<{ readonly id: string }, [email: string]>(
            'SELECT id FROM "user" WHERE lower(email) = lower(?1)'
        )
        .all(email)

    if (users.length === 0) throw new Error('No Postdot account exists for that email address')
    if (users.length > 1) {
        throw new Error(
            'More than one account matches that email address; recovery was not applied'
        )
    }

    const user = users[0]
    if (user === undefined) throw new Error('The selected Postdot account could not be read')
    return user.id
}

function appendSqliteTwoFactorResetAuditEvent(
    database: Database,
    input: {
        readonly userId: string
        readonly email: string
        readonly clearedTwoFactorCount: number
        readonly clearedTrustedDeviceCount: number
        readonly clearedPendingChallengeCount: number
        readonly timestamp: number
    }
): string | null {
    const workspace =
        database
            .query<{ readonly id: string }, [string]>(
                `SELECT w.id
                 FROM workspaces w
                 INNER JOIN member m ON m.organization_id = w.organization_id
                 WHERE m.user_id = ?1
                 ORDER BY w.created_at, w.id
                 LIMIT 1`
            )
            .get(input.userId) ??
        database
            .query<{ readonly id: string }, []>(
                'SELECT id FROM workspaces ORDER BY created_at, id LIMIT 1'
            )
            .get()

    if (workspace === null || workspace === undefined) return null

    const existingActor = database
        .query<{ readonly id: string }, [string, string]>(
            `SELECT id FROM actors
             WHERE workspace_id = ?1 AND kind = 'system' AND subject_id = ?2
             LIMIT 1`
        )
        .get(workspace.id, OFFLINE_RECOVERY_ACTOR_SUBJECT)
    let actorId = existingActor?.id ?? null
    if (actorId === null) {
        actorId = randomUUID()
        database
            .query(
                `INSERT INTO actors (
                     id, project_id, workspace_id, origin_actor_id, kind, subject_id, display_name, created_at, updated_at
                 ) VALUES (?1, NULL, ?2, NULL, 'system', ?3, ?4, ?5, ?6)`
            )
            .run(
                actorId,
                workspace.id,
                OFFLINE_RECOVERY_ACTOR_SUBJECT,
                OFFLINE_RECOVERY_ACTOR_NAME,
                input.timestamp,
                input.timestamp
            )
    }

    const auditEventId = randomUUID()
    const metadataJson = JSON.stringify({
        email: input.email,
        clearedTwoFactorCount: input.clearedTwoFactorCount,
        clearedTrustedDeviceCount: input.clearedTrustedDeviceCount,
        clearedPendingChallengeCount: input.clearedPendingChallengeCount,
        source: 'offline_cli',
    })
    database
        .query(
            `INSERT INTO audit_events (
                 id, project_id, workspace_id, actor_id, action, entity_type, entity_id,
                 metadata_json, event_version, correlation_id, causation_id, created_at
             ) VALUES (?1, NULL, ?2, ?3, ?4, ?5, ?6, ?7, 1, NULL, NULL, ?8)`
        )
        .run(
            auditEventId,
            workspace.id,
            actorId,
            TWO_FACTOR_RESET_AUDIT_ACTION,
            'user',
            input.userId,
            metadataJson,
            input.timestamp
        )
    return auditEventId
}
