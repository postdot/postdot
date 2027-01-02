import type { DatabaseHandle } from './client'

export type DriveImportFileStatus = 'waiting' | 'copying' | 'ready' | 'failed'

export interface DriveImportFileRecord {
    readonly id: string
    title: string | null
    status: DriveImportFileStatus
    problem: 'unsupported' | 'too_large' | 'gone' | 'access' | 'quota' | 'unavailable' | null
    assetId: string | null
}

export interface DriveImportRecord {
    readonly id: string
    readonly projectId: string
    readonly userId: string
    readonly owner: string | null
    readonly state: 'waiting' | 'copying' | 'done'
    readonly expiresAt: number
    readonly finishedAt: number | null
    readonly heartbeatAt: number | null
    files: DriveImportFileRecord[]
}

interface Row {
    id: string
    project_id: string
    user_id: string
    owner: string | null
    state: DriveImportRecord['state']
    expires_at: number
    finished_at: number | null
    heartbeat_at: number | null
    files_json: string
}

function filesOf(row: Row): DriveImportFileRecord[] {
    try {
        const parsed: unknown = JSON.parse(row.files_json)
        if (!Array.isArray(parsed)) return []
        return parsed.filter(
            (file): file is DriveImportFileRecord =>
                typeof file === 'object' && file !== null && typeof file.id === 'string'
        )
    } catch {
        return []
    }
}

function toRecord(row: Row): DriveImportRecord {
    return {
        id: row.id,
        projectId: row.project_id,
        userId: row.user_id,
        owner: row.owner,
        state: row.state,
        expiresAt: Number(row.expires_at),
        finishedAt: row.finished_at === null ? null : Number(row.finished_at),
        heartbeatAt: row.heartbeat_at === null ? null : Number(row.heartbeat_at),
        files: filesOf(row),
    }
}

/**
 * Short-lived Google Drive media import jobs, shared between servers over
 * one database. Every transition is a single conditional update, so the
 * server that claims a job, the polls that read it and the poll that
 * settles a dead copier's files never need to agree beforehand. The Drive
 * grant itself is never stored here (see migration 0128).
 */
export function createMediaDriveImportStore({ sql }: DatabaseHandle) {
    const find = sql.statement<Row>('select * from media_drive_imports where id=?1')
    return {
        async create(input: {
            readonly id: string
            readonly projectId: string
            readonly userId: string
            readonly expiresAt: number
        }) {
            await sql.transaction(async () => {
                if (sql.dialect === 'postgres')
                    await sql
                        .statement('select id from projects where id=?1 for update')
                        .get(input.projectId)
                if (
                    await sql
                        .statement(
                            "select 1 from resource_lifecycles where kind='project' and resource_id=?1 and state<>'active'"
                        )
                        .get(input.projectId)
                )
                    throw new Error('Project unavailable')
                await sql
                    .statement(
                        `insert into media_drive_imports(id,project_id,user_id,owner,state,expires_at,finished_at,heartbeat_at,files_json)
                         values(?1,?2,?3,null,'waiting',?4,null,null,'[]')`
                    )
                    .run(input.id, input.projectId, input.userId, input.expiresAt)
            }, 'immediate')
        },
        async read(id: string) {
            const row = await find.get(id)
            return row === null ? null : toRecord(row)
        },
        /** Takes a waiting job for this copying server. False when it is gone or another server took it. */
        async claim(
            id: string,
            owner: string,
            files: readonly DriveImportFileRecord[],
            at: number
        ) {
            const updated = await sql
                .statement(
                    `update media_drive_imports set state='copying',owner=?2,heartbeat_at=?3,files_json=?4
                     where id=?1 and state='waiting'`
                )
                .run(id, owner, at, JSON.stringify(files))
            return updated.changes === 1
        },
        async update(
            id: string,
            owner: string,
            files: readonly DriveImportFileRecord[],
            at: number
        ) {
            await sql
                .statement(
                    `update media_drive_imports set heartbeat_at=?3,files_json=?4
                     where id=?1 and state='copying' and owner=?2`
                )
                .run(id, owner, at, JSON.stringify(files))
        },
        async touch(id: string, owner: string, at: number) {
            await sql
                .statement(
                    `update media_drive_imports set heartbeat_at=?3
                     where id=?1 and state='copying' and owner=?2`
                )
                .run(id, owner, at)
        },
        async complete(
            id: string,
            owner: string,
            files: readonly DriveImportFileRecord[],
            at: number
        ) {
            await sql
                .statement(
                    `update media_drive_imports set state='done',owner=null,finished_at=?3,heartbeat_at=?3,files_json=?4
                     where id=?1 and state='copying' and owner=?2`
                )
                .run(id, owner, at, JSON.stringify(files))
        },
        /**
         * Settles a copying job whose server stopped answering: files that
         * never landed fail as unavailable, so the person is told to try
         * again instead of watching a copy that will never move. The
         * heartbeat check and the write share one lock, so a copier that
         * touched a moment ago is never settled from under itself.
         */
        async failStale(id: string, staleBefore: number, at: number) {
            return sql.exclusive('media-drive-import:' + id, async () => {
                const row = await find.get(id)
                if (
                    row === null ||
                    row.state !== 'copying' ||
                    (row.heartbeat_at !== null && Number(row.heartbeat_at) > staleBefore)
                )
                    return false
                const files = filesOf(row).map(file =>
                    file.status === 'ready' || file.status === 'failed'
                        ? file
                        : { ...file, status: 'failed' as const, problem: 'unavailable' as const }
                )
                const updated = await sql
                    .statement(
                        `update media_drive_imports set state='done',owner=null,finished_at=?2,files_json=?3
                         where id=?1 and state='copying'`
                    )
                    .run(id, at, JSON.stringify(files))
                return updated.changes === 1
            })
        },
        async dropWaiting(id: string, userId: string) {
            await sql
                .statement(
                    `delete from media_drive_imports where id=?1 and user_id=?2 and state='waiting'`
                )
                .run(id, userId)
        },
        async prune(at: number, retainedMs: number) {
            await sql
                .statement(
                    `delete from media_drive_imports
                     where (state='waiting' and expires_at<=?1)
                        or (state='done' and finished_at is not null and finished_at<?2)`
                )
                .run(at, at - retainedMs)
        },
    }
}

export type MediaDriveImportStore = ReturnType<typeof createMediaDriveImportStore>
