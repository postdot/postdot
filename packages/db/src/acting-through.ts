import { AsyncLocalStorage } from 'node:async_hooks'

import { readActedThrough, type ActedThrough } from '@postdot/core'

import type { SqlDatabase } from './sql/port'

/**
 * Names, for one request, the agent acting for a person, so that every history entry written while
 * it runs says so without each store having to carry it.
 *
 * It only labels history. Rights are decided from what a route passes explicitly, never from here:
 * a context that got lost must not turn an agent into its person.
 */

interface Performer extends ActedThrough {
    /** Whose account is acted for. Entries of anybody else, or of the system, are not labelled. */
    readonly subjectId: string
}

const context = new AsyncLocalStorage<{ performer: Performer | null }>()

/** Opens the context of one request. Nested requests, such as MCP dispatches, get their own. */
export function withRequestAttribution<T>(operation: () => T): T {
    return context.run({ performer: null }, operation)
}

/** Says who acts in the current request, once its credential was verified. */
export function setActingThrough(performer: Performer): void {
    const current = context.getStore()
    if (current !== undefined) current.performer = performer
}

/** Runs work that belongs to an agent without going through a request. */
export function runActingThrough<T>(performer: Performer, operation: () => T): T {
    return context.run({ performer }, operation)
}

/** What acts for this person right now, or null when it is their own hand. */
export function actingThrough(subjectId: string): ActedThrough | null {
    const performer = context.getStore()?.performer ?? null
    return performer === null || performer.subjectId !== subjectId
        ? null
        : readActedThrough(performer.kind, performer.name)
}

type AuditEventValues = [
    id: string,
    projectId: string | null,
    actorId: string,
    action: string,
    entityType: string,
    entityId: string,
    metadataJson: string | null,
    createdAt: number,
]

/** The label columns of `audit_events`, filled only when the actor is the person acted for. */
export function performerValues(
    actor: string,
    kind: string,
    name: string,
    subject: string
): string {
    const labelled = (value: string) =>
        `(select cast(${value} as text) from actors where id = ${actor} and subject_id = ${subject})`
    return `${labelled(kind)}, ${labelled(name)}`
}

export function performerParameters(): [string | null, string | null, string | null] {
    const performer = context.getStore()?.performer ?? null
    return performer === null
        ? [null, null, null]
        : [performer.kind, performer.name, performer.subjectId]
}

/** The one way a store writes a project fact that a person can be behind. */
export function createAuditEventWriter(sql: SqlDatabase) {
    const insert = sql.statement<
        { changes: number },
        [...AuditEventValues, string | null, string | null, string | null]
    >(`
        insert into audit_events (
            id, project_id, actor_id, action, entity_type, entity_id, metadata_json, created_at,
            via_kind, via_name
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ${performerValues('?3', '?9', '?10', '?11')})
    `)
    return {
        run: (...values: AuditEventValues) => insert.run(...values, ...performerParameters()),
    }
}
