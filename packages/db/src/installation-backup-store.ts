import { BACKUP_FAILED_NOTIFICATION_TITLE } from '@postdot/core'

import type { DatabaseHandle } from './client'
import { jsonExtractTextSql } from './sql/dialect'

export const backupKeepCounts = [7, 14, 30] as const
export type BackupKeepCount = (typeof backupKeepCounts)[number]

export interface InstallationBackupSettings {
    readonly automatic: boolean
    /** The hour of the day, from 0 to 23, in `timeZone`. */
    readonly hour: number
    /** Null until somebody saves the settings: the time zone of the server then. */
    readonly timeZone: string | null
    readonly keepCount: BackupKeepCount
}

/** What a new installation does before anybody opens the page. */
export const defaultBackupSettings: InstallationBackupSettings = {
    automatic: true,
    hour: 4,
    timeZone: null,
    keepCount: 7,
}

export type InstallationEventAction =
    | 'backup.created'
    | 'backup.failed'
    | 'backup.deleted'
    | 'backup.downloaded'
    | 'backup.uploaded'
    | 'backup.settings_changed'
    | 'backup.bucket_changed'
    | 'backup.bucket_removed'
    | 'restore.requested'
    | 'restore.completed'
    | 'restore.failed'

export interface InstallationEventActor {
    readonly userId: string | null
    readonly name: string | null
}

export interface InstallationEvent {
    readonly id: string
    readonly action: InstallationEventAction
    readonly actor: InstallationEventActor
    readonly subject: string | null
    readonly payload: Readonly<Record<string, unknown>>
    readonly occurredAt: number
}

export interface RecordInstallationEventInput {
    /** Given when the same fact can be written twice, as after an interrupted restore. */
    readonly id?: string
    readonly action: InstallationEventAction
    readonly actor?: InstallationEventActor
    readonly subject?: string | null
    readonly payload?: Readonly<Record<string, unknown>>
    readonly occurredAt?: number
}

interface EventRow {
    readonly id: string
    readonly action: InstallationEventAction
    readonly actorUserId: string | null
    readonly actorName: string | null
    readonly subject: string | null
    readonly payloadJson: string
    readonly occurredAt: number
}

/** Backup settings, and the journal of what was done to the installation (SPEC-029). */
export function createInstallationBackupStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number; readonly createId?: () => string } = {}
) {
    const now = options.now ?? Date.now
    // Ordered by time, so two facts of the same millisecond keep their order.
    const createId = options.createId ?? (() => Bun.randomUUIDv7())
    const sql = database.sql
    const readSettings = sql.statement<{
        readonly automatic: number
        readonly hour: number
        readonly timeZone: string | null
        readonly keepCount: BackupKeepCount
    }>(`
        select automatic, hour, time_zone as "timeZone", keep_count as "keepCount"
        from installation_backup_settings where id = 'default'
    `)
    const writeSettings = sql.statement<void>(`
        insert into installation_backup_settings
            (id, automatic, hour, time_zone, keep_count, updated_at)
        values ('default', ?1, ?2, ?3, ?4, ?5)
        on conflict (id) do update set
            automatic = excluded.automatic, hour = excluded.hour,
            time_zone = excluded.time_zone, keep_count = excluded.keep_count,
            updated_at = excluded.updated_at
    `)
    const insertEvent = sql.statement<void>(`
        insert into installation_events
            (id, action, actor_user_id, actor_name, subject, payload_json, occurred_at)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        on conflict (id) do nothing
    `)
    const eventColumns = `id, action, actor_user_id as "actorUserId", actor_name as "actorName",
        subject, payload_json as "payloadJson", occurred_at as "occurredAt"`
    const listEvents = sql.statement<EventRow>(`
        select ${eventColumns} from installation_events
        order by occurred_at desc, id desc limit ?1
    `)
    const automaticAttempt = sql.statement<{ readonly at: number }>(`
        select occurred_at as "at" from installation_events
        where action in ('backup.created', 'backup.failed')
          and ${jsonExtractTextSql(sql.dialect, 'payload_json', ['origin'])} = 'automatic'
        order by occurred_at desc, id desc limit 1
    `)
    const lastEvent = sql.statement<EventRow>(`
        select ${eventColumns} from installation_events
        where action = ?1 or action = ?2
        order by occurred_at desc, id desc limit 1
    `)
    const listAdministrators = sql.statement<{ readonly userId: string }>(`
        select memberships.user_id as "userId"
        from instance_memberships as memberships
        inner join "user" as users on users.id = memberships.user_id
        where memberships.state = 'enabled'
          and (users.banned is null or users.banned = 0)
          and (',' || coalesce(users.role, memberships.role) || ',') like '%,admin,%'
        order by memberships.user_id
    `)
    const insertNotification = sql.statement<void>(`
        insert into notifications (
            id, project_id, recipient_user_id, recipient_actor_id, source_event_id,
            kind, severity, subject_type, subject_id, title, body, created_at
        ) values (?1, null, ?2, null, ?3, 'backup_failed', 'error', 'installation', 'backups', ?4, ?5, ?6)
    `)

    const changes = sql.statement<{
        readonly postsCreated: number
        readonly postsChanged: number
        readonly postsPublished: number
    }>(`
        select
            (select count(*) from posts where created_at > ?1 and deleted_at is null) as "postsCreated",
            (select count(*) from posts where updated_at > ?1 and created_at <= ?1) as "postsChanged",
            (select count(distinct post_id) from publications where published_at > ?1) as "postsPublished"
    `)
    const releaseFence = sql.statement<void>('delete from media_backup_fences where owner_id = ?1')

    async function record(input: RecordInstallationEventInput): Promise<InstallationEvent> {
        const event: InstallationEvent = {
            id: input.id ?? createId(),
            action: input.action,
            actor: input.actor ?? { userId: null, name: null },
            subject: input.subject ?? null,
            payload: input.payload ?? {},
            occurredAt: input.occurredAt ?? now(),
        }
        await insertEvent.run(
            event.id,
            event.action,
            event.actor.userId,
            event.actor.name,
            event.subject,
            JSON.stringify(event.payload),
            event.occurredAt
        )
        return event
    }

    return {
        async readSettings(): Promise<InstallationBackupSettings> {
            const row = await readSettings.get()
            return row === null
                ? defaultBackupSettings
                : { ...row, automatic: Number(row.automatic) === 1 }
        },

        async writeSettings(settings: InstallationBackupSettings): Promise<void> {
            await writeSettings.run(
                settings.automatic ? 1 : 0,
                settings.hour,
                settings.timeZone,
                settings.keepCount,
                now()
            )
        },

        record,

        async listEvents(limit: number): Promise<readonly InstallationEvent[]> {
            return (await listEvents.all(limit)).map(toEvent)
        },

        async lastAutomaticAttempt(): Promise<number | null> {
            return (await automaticAttempt.get())?.at ?? null
        },

        async lastEvent(
            action: InstallationEventAction,
            or: InstallationEventAction = action
        ): Promise<InstallationEvent | null> {
            const row = await lastEvent.get(action, or)
            return row === null ? null : toEvent(row)
        },

        /** What a restore of a backup made at `since` would lose. */
        async changesSince(since: number) {
            const row = await changes.get(since)
            return {
                postsCreated: Number(row?.postsCreated ?? 0),
                postsChanged: Number(row?.postsChanged ?? 0),
                postsPublished: Number(row?.postsPublished ?? 0),
            }
        },

        /** Lifts the fence of a backup whose process was stopped before it could. */
        async releaseFence(ownerId: string): Promise<void> {
            await releaseFence.run(ownerId)
        },

        /**
         * Keeps the failure and tells the administrators, once: a disk that is full every night
         * is one problem, and the page and the overview say it as long as it lasts.
         */
        async recordFailure(
            input: Omit<RecordInstallationEventInput, 'action'> & { readonly reason: string }
        ): Promise<{ readonly notified: readonly string[] }> {
            return sql.transaction(async () => {
                const previous = await lastEvent.get('backup.failed', 'backup.created')
                const event = await record({ ...input, action: 'backup.failed' })
                if (previous?.action === 'backup.failed') return { notified: [] }
                const administrators = await listAdministrators.all()
                for (const { userId } of administrators) {
                    await insertNotification.run(
                        createId(),
                        userId,
                        event.id,
                        BACKUP_FAILED_NOTIFICATION_TITLE,
                        input.reason,
                        event.occurredAt
                    )
                }
                return { notified: administrators.map(row => row.userId) }
            }, 'immediate')
        },
    }
}

export type InstallationBackupStore = ReturnType<typeof createInstallationBackupStore>

function toEvent(row: EventRow): InstallationEvent {
    return {
        id: row.id,
        action: row.action,
        actor: { userId: row.actorUserId, name: row.actorName },
        subject: row.subject,
        payload: JSON.parse(row.payloadJson) as Record<string, unknown>,
        occurredAt: row.occurredAt,
    }
}
