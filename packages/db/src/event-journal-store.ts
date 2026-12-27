import {
    createDomainEvent,
    createWorkspaceDomainEvent,
    type WorkspaceDomainEvent,
    type CreateWorkspaceDomainEventInput,
    DomainInvariantError,
    requireNonBlank,
    requireTimestamp,
    type CreateDomainEventInput,
    type DomainEvent,
    readActedThrough,
    type ActedThrough,
} from '@postdot/core'

import { performerParameters, performerValues } from './acting-through'
import { recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { auditEventSequenceHighWaterSql } from './sql/dialect'

const cursorPrefix = 'event-sequence:'
const defaultReadLimit = 100
const maximumReadLimit = 500

export type EventJournalCursor = string & { readonly __eventJournalCursor: unique symbol }

export interface EventJournalEntry extends DomainEvent {
    readonly cursor: EventJournalCursor
    /** The agent, key or client that acted for the actor; null for their own hand. */
    readonly via: ActedThrough | null
}

export interface WorkspaceEventJournalEntry extends WorkspaceDomainEvent {
    readonly cursor: EventJournalCursor
    readonly via: ActedThrough | null
}

export type JournalEntry = EventJournalEntry | WorkspaceEventJournalEntry
export type AppendWorkspaceDomainEventInput = Omit<CreateWorkspaceDomainEventInput, 'id'> & {
    readonly id?: string
}
export type ReadWorkspaceEventJournalInput = Omit<ReadEventJournalInput, 'projectId'> & {
    readonly workspaceId: string
}

export type AppendDomainEventInput = Omit<CreateDomainEventInput, 'id'> & {
    readonly id?: string
}

export interface ReadEventJournalInput {
    readonly projectId: string
    readonly after?: EventJournalCursor | null
    readonly limit?: number
}

export interface ReadAllEventJournalInput {
    readonly after?: EventJournalCursor | null
    readonly limit?: number
}

export interface RecentReplayCursorInput {
    /** Read-order scope: one project (the project stream) or every event (the user stream). */
    readonly projectId?: string
    /** Inclusive created_at lower bound of the replay window, in ms epoch. */
    readonly since: number
    /** Most entries a fresh stream replays; pass the stream batch size. */
    readonly limit: number
}

export interface EventJournalStoreOptions {
    readonly createId?: () => string
}

export type EventJournalStore = ReturnType<typeof createEventJournalStore>

export function parseEventJournalCursor(value: string): EventJournalCursor {
    return encodeCursor(decodeCursor(value as EventJournalCursor))
}

export function eventJournalCursorSequence(cursor: EventJournalCursor): number {
    return decodeCursor(cursor)
}

interface EventJournalRow {
    readonly cursorSequence: number
    readonly id: string
    readonly projectId: string | null
    readonly workspaceId: string | null
    readonly actorId: string
    readonly name: string
    readonly version: number
    readonly subjectType: string
    readonly subjectId: string
    readonly payloadJson: string | null
    readonly occurredAt: number
    readonly correlationId: string | null
    readonly causationId: string | null
    readonly viaKind: string | null
    readonly viaName: string | null
}

export function createEventJournalStore(
    database: DatabaseHandle,
    options: EventJournalStoreOptions = {}
) {
    const sql = database.sql
    const createId = options.createId ?? (() => crypto.randomUUID())
    const appendStatement = sql.statement<
        {
            readonly sequence: number
            readonly viaKind: string | null
            readonly viaName: string | null
        },
        [
            id: string,
            projectId: string | null,
            actorId: string,
            name: string,
            subjectType: string,
            subjectId: string,
            payloadJson: string,
            version: number,
            correlationId: string | null,
            causationId: string | null,
            occurredAt: number,
            workspaceId: string | null,
            viaKind: string | null,
            viaName: string | null,
            viaSubjectId: string | null,
        ]
    >(`
        insert into audit_events (
            id,
            project_id,
            actor_id,
            action,
            entity_type,
            entity_id,
            metadata_json,
            event_version,
            correlation_id,
            causation_id,
            created_at,
            workspace_id,
            via_kind,
            via_name
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ${performerValues('?3', '?13', '?14', '?15')})
        returning sequence, via_kind as viaKind, via_name as viaName
    `)
    const readStatement = sql.statement<
        EventJournalRow,
        [projectId: string, afterSequence: number, limit: number]
    >(`
        select sequence as cursorSequence,
               id,
               project_id as projectId,
               workspace_id as workspaceId,
               actor_id as actorId,
               action as name,
               event_version as version,
               entity_type as subjectType,
               entity_id as subjectId,
               metadata_json as payloadJson,
               created_at as occurredAt,
               correlation_id as correlationId,
               causation_id as causationId,
               via_kind as viaKind,
               via_name as viaName
        from audit_events
        where project_id = ?1
          and sequence > ?2
        order by sequence
        limit ?3
    `)
    const readWorkspaceStatement = sql.statement<
        EventJournalRow,
        [workspaceId: string, afterSequence: number, limit: number]
    >(`
        select sequence as cursorSequence,
               id,
               project_id as projectId,
               workspace_id as workspaceId,
               actor_id as actorId,
               action as name,
               event_version as version,
               entity_type as subjectType,
               entity_id as subjectId,
               metadata_json as payloadJson,
               created_at as occurredAt,
               correlation_id as correlationId,
               causation_id as causationId,
               via_kind as viaKind,
               via_name as viaName
        from audit_events
        where workspace_id = ?1
          and sequence > ?2
        order by sequence
        limit ?3
    `)
    const readAllStatement = sql.statement<
        EventJournalRow,
        [afterSequence: number, limit: number]
    >(`
        select sequence as cursorSequence,
               id,
               project_id as projectId,
               workspace_id as workspaceId,
               actor_id as actorId,
               action as name,
               event_version as version,
               entity_type as subjectType,
               entity_id as subjectId,
               metadata_json as payloadJson,
               created_at as occurredAt,
               correlation_id as correlationId,
               causation_id as causationId,
               via_kind as viaKind,
               via_name as viaName
        from audit_events
        where sequence > ?1
        order by sequence
        limit ?2
    `)
    const latestSequenceStatement = sql.statement<{ readonly sequence: number | null }, []>(
        auditEventSequenceHighWaterSql(sql.dialect)
    )
    const recentProjectRowsStatement = sql.statement<
        { readonly cursorSequence: number; readonly occurredAt: number },
        [projectId: string, limit: number]
    >(`
        select sequence as cursorSequence, created_at as occurredAt
        from audit_events
        where project_id = ?1
        order by sequence desc
        limit ?2
    `)
    const recentAllRowsStatement = sql.statement<
        { readonly cursorSequence: number; readonly occurredAt: number },
        [limit: number]
    >(`
        select sequence as cursorSequence, created_at as occurredAt
        from audit_events
        order by sequence desc
        limit ?1
    `)

    return {
        async append(input: AppendDomainEventInput): Promise<EventJournalEntry> {
            const event = createDomainEvent({ ...input, id: input.id ?? createId() })
            const appendCommitted = async () => {
                recordDatabaseCommitProject(database, event.projectId)
                const result = await appendStatement.get(
                    event.id,
                    event.projectId,
                    event.actorId,
                    event.name,
                    event.subject.type,
                    event.subject.id,
                    JSON.stringify(event.payload),
                    event.version,
                    event.correlationId,
                    event.causationId,
                    event.occurredAt,
                    null,
                    ...performerParameters()
                )

                return appended(event, requireAppended(result))
            }

            return database.sql.inTransaction()
                ? await appendCommitted()
                : await database.sql.transaction(appendCommitted)
        },

        async appendWorkspace(
            input: AppendWorkspaceDomainEventInput
        ): Promise<WorkspaceEventJournalEntry> {
            const event = createWorkspaceDomainEvent({ ...input, id: input.id ?? createId() })
            const append = async () => {
                const result = await appendStatement.get(
                    event.id,
                    null,
                    event.actorId,
                    event.name,
                    event.subject.type,
                    event.subject.id,
                    JSON.stringify(event.payload),
                    event.version,
                    event.correlationId,
                    event.causationId,
                    event.occurredAt,
                    event.workspaceId,
                    ...performerParameters()
                )
                return appended(event, requireAppended(result))
            }
            return database.sql.inTransaction()
                ? await append()
                : await database.sql.transaction(append)
        },

        async readWorkspaceAfter(
            input: ReadWorkspaceEventJournalInput
        ): Promise<readonly WorkspaceEventJournalEntry[]> {
            const workspaceId = requireNonBlank(input.workspaceId, 'workspaceId')
            const limit = requireReadLimit(input.limit)
            return (
                await readWorkspaceStatement.all(workspaceId, decodeCursor(input.after), limit)
            ).map(row => {
                const event = toEventJournalEntry(row)
                if (event.projectId !== null) throw new Error('Expected a workspace event')
                return event
            })
        },

        async readAfter(input: ReadEventJournalInput): Promise<readonly EventJournalEntry[]> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const afterSequence = decodeCursor(input.after)
            const limit = requireReadLimit(input.limit)

            return (await readStatement.all(projectId, afterSequence, limit)).map(row => {
                const event = toEventJournalEntry(row)
                if (event.projectId === null) throw new Error('Expected a project event')
                return event
            })
        },

        async readAllAfter(input: ReadAllEventJournalInput = {}): Promise<readonly JournalEntry[]> {
            const afterSequence = decodeCursor(input.after)
            const limit = requireReadLimit(input.limit)

            return (await readAllStatement.all(afterSequence, limit)).map(toEventJournalEntry)
        },

        async latestCursor(): Promise<EventJournalCursor | null> {
            const sequence = (await latestSequenceStatement.get())?.sequence ?? null
            return sequence === null || sequence < 1 ? null : encodeCursor(sequence)
        },

        /**
         * The cursor a connection without a resume cursor starts from: just
         * before the contiguous run of in-window entries at the head of the
         * scope's newest batch, so an event written between a client's REST
         * read and its stream connect is still delivered while the catch-up
         * stays bounded by `limit` entries (the stream batch size). Entries
         * older than the window are not replayed, and neither is an in-window
         * entry separated from the head by an out-of-window one; when the
         * newest entry is outside the window the stream starts at the scope
         * head. Returns null when the scope has no entries yet, which reads
         * from the beginning and still picks up future appends.
         */
        async recentReplayCursor(
            input: RecentReplayCursorInput
        ): Promise<EventJournalCursor | null> {
            const limit = requireReadLimit(input.limit)
            const since = requireTimestamp(input.since, 'recent replay since')
            const rows =
                input.projectId === undefined
                    ? await recentAllRowsStatement.all(limit)
                    : await recentProjectRowsStatement.all(
                          requireNonBlank(input.projectId, 'projectId'),
                          limit
                      )
            if (rows.length === 0) return null

            // Rows are newest-first; walk from the head while entries stay
            // inside the window. The replay is that contiguous suffix.
            let oldestInWindow: number | null = null
            for (const row of rows) {
                if (row.occurredAt < since) break
                oldestInWindow = row.cursorSequence
            }
            if (oldestInWindow === null) return encodeCursor(rows[0]!.cursorSequence)

            const start = oldestInWindow - 1
            return start < 1 ? null : encodeCursor(start)
        },
    }
}

function toEventJournalEntry(row: EventJournalRow): JournalEntry {
    const parsedPayload: unknown = row.payloadJson === null ? {} : JSON.parse(row.payloadJson)
    if (
        parsedPayload === null ||
        typeof parsedPayload !== 'object' ||
        Array.isArray(parsedPayload)
    ) {
        throw new DomainInvariantError(
            'invalid_content',
            `Stored domain event ${row.id} payload must be a JSON object`
        )
    }

    const input = {
        id: row.id,
        actorId: row.actorId,
        name: row.name,
        version: row.version,
        subject: { type: row.subjectType, id: row.subjectId },
        payload: parsedPayload as Record<string, unknown>,
        occurredAt: row.occurredAt,
        correlationId: row.correlationId,
        causationId: row.causationId,
    }
    const read = {
        cursor: encodeCursor(row.cursorSequence),
        via: readActedThrough(row.viaKind, row.viaName),
    }
    if (row.projectId !== null)
        return { ...createDomainEvent({ ...input, projectId: row.projectId }), ...read }
    if (row.workspaceId === null) throw new Error('Journal event has no scope')
    return { ...createWorkspaceDomainEvent({ ...input, workspaceId: row.workspaceId }), ...read }
}

function requireReadLimit(value: number | undefined): number {
    const limit = value ?? defaultReadLimit
    if (!Number.isSafeInteger(limit) || limit < 1 || limit > maximumReadLimit) {
        throw new DomainInvariantError(
            'invalid_input',
            `event journal limit must be between 1 and ${maximumReadLimit}`
        )
    }
    return limit
}

function appended<Event>(
    event: Event,
    row: {
        readonly sequence: number
        readonly viaKind: string | null
        readonly viaName: string | null
    }
) {
    return {
        ...event,
        cursor: encodeCursor(row.sequence),
        via: readActedThrough(row.viaKind, row.viaName),
    }
}

function requireAppended<T>(row: T | null): T {
    if (row === null) throw new Error('The appended event returned no sequence')
    return row
}

function encodeCursor(sequence: number | bigint): EventJournalCursor {
    const numericSequence = Number(sequence)
    if (!Number.isSafeInteger(numericSequence) || numericSequence < 1) {
        throw new DomainInvariantError(
            'invalid_input',
            'event journal cursor is outside safe range'
        )
    }
    return `${cursorPrefix}${numericSequence}` as EventJournalCursor
}

function decodeCursor(cursor: EventJournalCursor | null | undefined): number {
    if (cursor === null || cursor === undefined) return 0
    if (!cursor.startsWith(cursorPrefix)) {
        throw new DomainInvariantError('invalid_input', 'event journal cursor is invalid')
    }

    const sequence = Number(cursor.slice(cursorPrefix.length))
    if (!Number.isSafeInteger(sequence) || sequence < 1) {
        throw new DomainInvariantError('invalid_input', 'event journal cursor is invalid')
    }
    return sequence
}
