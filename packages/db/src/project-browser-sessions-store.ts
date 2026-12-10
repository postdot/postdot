import { randomBytes, randomUUID } from 'node:crypto'

import type { DatabaseHandle } from './client'
import type { SecretCipher } from './encrypted-secret-crypto'

export interface ProjectBrowserSessionKey {
    readonly projectId: string
    readonly name: string
    /** 64-char hex identifier used as the archive filename and AES-GCM AAD. */
    readonly archiveId: string
    /** 64-char hex 256-bit DEK used by the sidecar to encrypt the session archive. */
    readonly profileKey: string
    readonly createdAt: number
    readonly updatedAt: number
}

export interface ProjectBrowserSessionSummary {
    readonly name: string
    readonly createdAt: number
    readonly updatedAt: number
}

export type BrowserArchivePurgeCause = 'sign_out' | 'project_deleted' | 'profile_migration'

export interface PendingBrowserArchivePurge {
    readonly archiveId: string
    readonly projectId: string | null
    /** Who asked for the sign-out or deletion; the purge audit attributes to them. */
    readonly actorUserId: string | null
    readonly name: string
    /** Decrypted data key when the queue row uses the project scheme; null for legacy rows. */
    readonly profileKey: string | null
    readonly cause: string
    readonly attempts: number
    readonly createdAt: number
    readonly updatedAt: number
}

interface SessionRow {
    readonly archiveId: string
    readonly encryptionVersion: number
    readonly encryptionKeyId: string
    readonly nonce: Uint8Array
    readonly ciphertext: Uint8Array
    readonly createdAt: number
    readonly updatedAt: number
}

interface PurgeRow {
    readonly archiveId: string
    readonly projectId: string | null
    readonly actorUserId: string | null
    readonly name: string
    readonly scheme: string
    readonly encryptionVersion: number
    readonly encryptionKeyId: string
    readonly nonce: Uint8Array
    readonly ciphertext: Uint8Array
    readonly cause: string
    readonly attempts: number
    readonly createdAt: number
    readonly updatedAt: number
}

/**
 * Per-project browser session archives and their data-encryption keys, wrapped
 * with Postdot's rotatable secret cipher. Rotating the installation secret key
 * rewraps these rows without changing the archive ID or DEK, so saved `.aes`
 * archives stay readable. A session is a shared project credential: anyone the
 * access rules admit may use it, and the audit trail records who acted.
 */
export function createProjectBrowserSessionsStore(
    database: DatabaseHandle,
    cipher: SecretCipher,
    now = Date.now
) {
    const sql = database.sql
    const context = (archiveId: string, projectId: string, name: string) =>
        ({ recordId: archiveId, purpose: [projectId, name, 'browser-project-key'] }) as const

    const readStatement = sql.statement<SessionRow, [projectId: string, name: string]>(`
        select archive_id as "archiveId",
               encryption_version as "encryptionVersion",
               encryption_key_id as "encryptionKeyId",
               nonce,
               ciphertext,
               created_at as "createdAt",
               updated_at as "updatedAt"
        from project_browser_sessions
        where project_id = ?1 and name = ?2
    `)

    const insertStatement = sql.statement<
        void,
        [
            projectId: string,
            name: string,
            archiveId: string,
            encryptionVersion: number,
            encryptionKeyId: string,
            nonce: Uint8Array,
            ciphertext: Uint8Array,
            timestamp: number,
        ]
    >(`
        insert into project_browser_sessions (
            project_id, name, archive_id, encryption_version, encryption_key_id,
            nonce, ciphertext, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)
        on conflict (project_id, name) do nothing
    `)

    const deleteStatement = sql.statement<void, [projectId: string, name: string]>(`
        delete from project_browser_sessions
        where project_id = ?1 and name = ?2
    `)

    const listStatement = sql.statement<ProjectBrowserSessionSummary, [projectId: string]>(`
        select name, created_at as "createdAt", updated_at as "updatedAt"
        from project_browser_sessions
        where project_id = ?1
        order by name
    `)

    const enqueuePurgeStatement = sql.statement<
        void,
        [
            archiveId: string,
            projectId: string | null,
            actorUserId: string | null,
            name: string,
            scheme: string,
            encryptionVersion: number,
            encryptionKeyId: string,
            nonce: Uint8Array,
            ciphertext: Uint8Array,
            cause: string,
            timestamp: number,
        ]
    >(`
        insert into browser_archive_purges (
            archive_id, project_id, actor_user_id, name, scheme, encryption_version, encryption_key_id,
            nonce, ciphertext, cause, attempts, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, 0, ?11, ?11)
        on conflict (archive_id) do nothing
    `)

    const pendingPurgesStatement = sql.statement<PurgeRow, []>(`
        select archive_id as "archiveId",
               project_id as "projectId",
               actor_user_id as "actorUserId",
               name,
               scheme,
               encryption_version as "encryptionVersion",
               encryption_key_id as "encryptionKeyId",
               nonce,
               ciphertext,
               cause,
               attempts,
               created_at as "createdAt",
               updated_at as "updatedAt"
        from browser_archive_purges
        order by created_at, archive_id
    `)

    const removePurgeStatement = sql.statement<void, [archiveId: string]>(`
        delete from browser_archive_purges where archive_id = ?1
    `)

    const bumpPurgeStatement = sql.statement<void, [archiveId: string, timestamp: number]>(`
        update browser_archive_purges
        set attempts = attempts + 1, updated_at = ?2
        where archive_id = ?1
    `)

    const pendingForProjectStatement = sql.statement<{ readonly n: number }, [projectId: string]>(`
        select count(*) as n from browser_archive_purges where project_id = ?1
    `)

    const findActor = sql.statement<{ readonly id: string }, [string, string]>(`
        select id from actors
        where project_id = ?1 and subject_id = ?2 and kind in ('human', 'agent', 'api_token')
        order by created_at, id
        limit 1
    `)
    const readUserName = sql.statement<{ readonly name: string | null }, [string]>(`
        select name from "user" where id = ?1 limit 1
    `)
    const lifecycleActor = sql.statement<{ readonly actorId: string }, [string]>(`
        select actor_id as "actorId" from resource_lifecycles
        where kind = 'project' and resource_id = ?1 limit 1
    `)
    const projectExists = sql.statement<{ readonly id: string }, [string]>(`
        select id from projects where id = ?1 limit 1
    `)
    const insertActor = sql.statement<void, [string, string, string, string, number, number]>(`
        insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
        values (?1, ?2, 'human', ?3, ?4, ?5, ?6)
    `)
    const insertAuditEvent = sql.statement<
        void,
        [string, string, string, string, string, string, string, number]
    >(`
        insert into audit_events
            (id, project_id, actor_id, action, entity_type, entity_id, metadata_json, created_at)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
    `)

    async function read(projectId: string, name: string): Promise<ProjectBrowserSessionKey | null> {
        const row = await readStatement.get(projectId, name)
        if (row === null) return null
        const profileKey = await cipher.decrypt(context(row.archiveId, projectId, name), {
            version: row.encryptionVersion as 1,
            keyId: row.encryptionKeyId,
            nonce: row.nonce,
            ciphertext: row.ciphertext,
        })
        return {
            projectId,
            name,
            archiveId: row.archiveId,
            profileKey,
            createdAt: Number(row.createdAt),
            updatedAt: Number(row.updatedAt),
        }
    }

    async function resolveActorId(projectId: string, actorUserId: string): Promise<string> {
        const existing = await findActor.get(projectId, actorUserId)
        if (existing) return existing.id
        const timestamp = now()
        const userRow = await readUserName.get(actorUserId)
        const displayName = userRow?.name?.trim() || 'Member'
        const actorId = randomUUID()
        await insertActor.run(actorId, projectId, actorUserId, displayName, timestamp, timestamp)
        return actorId
    }

    async function appendAudit(
        projectId: string,
        actorUserId: string | null,
        action: string,
        metadata: Record<string, unknown>
    ): Promise<boolean> {
        if ((await projectExists.get(projectId)) === null) return false
        let subjectId = actorUserId
        if (subjectId === null) {
            const lifecycle = await lifecycleActor.get(projectId)
            subjectId = lifecycle?.actorId ?? null
        }
        if (subjectId === null) return false
        const actorId = await resolveActorId(projectId, subjectId)
        // Metadata only: never include archive bytes, page text, or typed input.
        await insertAuditEvent.run(
            randomUUID(),
            projectId,
            actorId,
            action,
            'project',
            projectId,
            JSON.stringify(metadata),
            now()
        )
        return true
    }

    async function ensure(
        projectId: string,
        name: string
    ): Promise<{ readonly session: ProjectBrowserSessionKey; readonly created: boolean }> {
        const existing = await read(projectId, name)
        if (existing !== null) return { session: existing, created: false }
        const archiveId = randomBytes(32).toString('hex')
        const profileKey = randomBytes(32).toString('hex')
        const encrypted = await cipher.encrypt(context(archiveId, projectId, name), profileKey)
        const timestamp = now()
        await insertStatement.run(
            projectId,
            name,
            archiveId,
            encrypted.version,
            encrypted.keyId,
            Buffer.from(encrypted.nonce),
            Buffer.from(encrypted.ciphertext),
            timestamp
        )
        const createdSession = await read(projectId, name)
        if (createdSession === null) {
            throw new Error('Could not persist browser session encryption key')
        }
        return { session: createdSession, created: createdSession.archiveId === archiveId }
    }

    return {
        read,
        ensure,
        async getOrCreate(projectId: string, name: string): Promise<ProjectBrowserSessionKey> {
            return (await ensure(projectId, name)).session
        },
        /**
         * Signs the session out in the database: copies the wrapped key to the
         * purge queue, then destroys the session row. The sidecar archive is
         * deleted by the purge job (by archive ID, which does not need the
         * data key), so an interrupted purge retries instead of stranding it.
         */
        async deleteAndEnqueuePurge(
            projectId: string,
            name: string,
            cause: BrowserArchivePurgeCause,
            actorUserId: string | null = null
        ): Promise<{ readonly archiveId: string; readonly profileKey: string } | null> {
            return database.sql.transaction(async () => {
                const row = await readStatement.get(projectId, name)
                if (row === null) return null
                const profileKey = await cipher.decrypt(context(row.archiveId, projectId, name), {
                    version: row.encryptionVersion as 1,
                    keyId: row.encryptionKeyId,
                    nonce: row.nonce,
                    ciphertext: row.ciphertext,
                })
                await enqueuePurgeStatement.run(
                    row.archiveId,
                    projectId,
                    actorUserId,
                    name,
                    'project',
                    row.encryptionVersion,
                    row.encryptionKeyId,
                    Buffer.from(row.nonce),
                    Buffer.from(row.ciphertext),
                    cause,
                    now()
                )
                await deleteStatement.run(projectId, name)
                return { archiveId: row.archiveId, profileKey }
            }, 'immediate')
        },
        /** Deletes the session row only; the caller confirms the sidecar archive is gone. */
        async delete(projectId: string, name: string): Promise<string | null> {
            const existing = await readStatement.get(projectId, name)
            if (existing === null) return null
            await deleteStatement.run(projectId, name)
            return existing.archiveId
        },
        list(projectId: string) {
            return listStatement.all(projectId)
        },
        async pendingPurges(): Promise<PendingBrowserArchivePurge[]> {
            const rows = await pendingPurgesStatement.all()
            const purges: PendingBrowserArchivePurge[] = []
            for (const row of rows) {
                let profileKey: string | null = null
                if (row.scheme === 'project' && row.projectId !== null) {
                    profileKey = await cipher.decrypt(
                        context(row.archiveId, row.projectId, row.name),
                        {
                            version: row.encryptionVersion as 1,
                            keyId: row.encryptionKeyId,
                            nonce: row.nonce,
                            ciphertext: row.ciphertext,
                        }
                    )
                }
                purges.push({
                    archiveId: row.archiveId,
                    projectId: row.projectId,
                    actorUserId: row.actorUserId,
                    name: row.name,
                    profileKey,
                    cause: row.cause,
                    attempts: Number(row.attempts),
                    createdAt: Number(row.createdAt),
                    updatedAt: Number(row.updatedAt),
                })
            }
            return purges
        },
        removePurge: (archiveId: string) => removePurgeStatement.run(archiveId),
        bumpPurgeAttempt: (archiveId: string) => bumpPurgeStatement.run(archiveId, now()),
        async pendingPurgesForProject(projectId: string): Promise<number> {
            const row = await pendingForProjectStatement.get(projectId)
            return Number(row?.n ?? 0)
        },
        auditSessionOpened: (input: {
            readonly projectId: string
            readonly actorUserId: string
            readonly name: string
            readonly archiveId: string
        }) =>
            appendAudit(input.projectId, input.actorUserId, 'browser.session.opened', {
                sessionName: input.name,
                archiveId: input.archiveId,
            }),
        auditSessionCleared: (input: {
            readonly projectId: string
            readonly actorUserId: string
            readonly name: string
            readonly archiveId: string
            readonly reason: string
        }) =>
            appendAudit(input.projectId, input.actorUserId, 'browser.session.cleared', {
                sessionName: input.name,
                archiveId: input.archiveId,
                reason: input.reason,
            }),
        auditArchivePurged: (input: {
            readonly projectId: string | null
            readonly actorUserId?: string | null
            readonly archiveId: string
            readonly cause: string
        }) =>
            input.projectId === null
                ? Promise.resolve(false)
                : appendAudit(
                      input.projectId,
                      input.actorUserId ?? null,
                      'browser.archive.purged',
                      {
                          archiveId: input.archiveId,
                          cause: input.cause,
                      }
                  ),
    }
}

export type ProjectBrowserSessionsStore = ReturnType<typeof createProjectBrowserSessionsStore>
