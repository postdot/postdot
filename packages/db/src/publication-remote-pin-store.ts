import { createDomainEvent, type RemotePinOutcome } from '@postdot/core'

import {
    readChannelDestination,
    sameDestination,
    verifyPublishedDestination,
    type ChannelDestinationIdentity,
} from './channel-destination'
import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'

interface PinRow {
    projectId: string
    publicationId: string
    requestId: string
    claimToken: string
    actorId: string
    pinned: number
    outcome: string | null
    started: number | null
    leaseExpiresAt: number
}

export function createPublicationRemotePinStore(database: DatabaseHandle) {
    const { sql } = database
    const journal = createEventJournalStore(database)
    const columns = `project_id as "projectId", publication_id as "publicationId",
        request_id as "requestId", claim_token as "claimToken", actor_id as "actorId",
        desired_pin as pinned, outcome_json as outcome, effect_started_at as started, lease_expires_at as "leaseExpiresAt"`

    const byRequest = sql.statement<PinRow, [string, string, string]>(`
        select ${columns} from publication_remote_pins
        where project_id = ?1 and publication_id = ?2 and request_id = ?3
    `)
    const expired = sql.statement<PinRow, [number]>(`
        select ${columns} from publication_remote_pins
        where finished_at is null and lease_expires_at <= ?1
    `)

    async function finish(
        pin: PinRow,
        now: number,
        outcome: RemotePinOutcome,
        recovery: boolean,
        exclusive = false
    ) {
        // Acquire the publication row before the operation row, as in claim().
        const publication = await sql
            .statement<{ postId: string; channelId: string }, [string, string, string]>(`
            update publications set remote_pin_claim_token = ?3
            where project_id = ?1 and id = ?2 and remote_pin_claim_token = ?3
            returning post_id as "postId", channel_id as "channelId"
        `)
            .get(pin.projectId, pin.publicationId, pin.claimToken)
        if (!publication) return null

        if (recovery) {
            const expired = await sql
                .statement<never, [string, number]>(`
                update publication_remote_pins set lease_expires_at = lease_expires_at
                where claim_token = ?1 and finished_at is null and lease_expires_at <= ?2
            `)
                .run(pin.claimToken, now)
            if (expired.changes !== 1) return null
        }

        const current = await byRequest.get(pin.projectId, pin.publicationId, pin.requestId)
        if (!current) throw new Error('Remote pin claim has no operation')
        // Recovery re-reads the marker under the publication fence.
        const result: RemotePinOutcome =
            recovery || current.leaseExpiresAt <= now
                ? {
                      state: current.started === null ? 'failed' : 'uncertain',
                      code: 'lease_expired',
                      message:
                          current.started === null
                              ? 'The pin expired before contacting the platform'
                              : 'Check the platform to see whether it changed the pin',
                  }
                : outcome
        await sql
            .statement<never, [number, string, string]>(`
            update publication_remote_pins set finished_at = ?1, outcome_json = ?2
            where claim_token = ?3
        `)
            .run(now, JSON.stringify(result), pin.claimToken)
        await sql
            .statement<never, [number, string, string]>(`
            update publications set remote_pin_claim_token = null, updated_at = ?1
            where project_id = ?2 and id = ?3
        `)
            .run(now, pin.projectId, pin.publicationId)
        if (result.pinned !== undefined) {
            await sql
                .statement<never, [string, number, string, string]>(`
                update publications set remote_pin_revision = ?1, remote_pinned = ?2
                where project_id = ?3 and id = ?4
            `)
                .run(crypto.randomUUID(), Number(result.pinned), pin.projectId, pin.publicationId)
        }
        // A platform that keeps one pin per account unpins the previous post itself.
        if (exclusive && result.state === 'updated' && result.pinned) {
            await sql
                .statement<never, [string, string, string, string]>(`
                update publications set remote_pinned = 0, remote_pin_revision = ?4
                where project_id = ?1 and channel_id = ?2 and id <> ?3 and remote_pinned = 1
                  and remote_pin_claim_token is null
            `)
                .run(pin.projectId, publication.channelId, pin.publicationId, crypto.randomUUID())
        }
        await journal.append(
            createDomainEvent({
                id: crypto.randomUUID(),
                projectId: pin.projectId,
                actorId: pin.actorId,
                name: `publication.pin_${result.state}`,
                version: 1,
                subject: { type: 'publication', id: pin.publicationId },
                payload: {
                    ...publication,
                    ...result,
                    requestedPin: pin.pinned === 1,
                    requestId: pin.requestId,
                },
                occurredAt: now,
            })
        )
        recordDatabaseCommitProject(database, pin.projectId)
        return result
    }

    const claim = defineTransaction(
        database,
        async (input: {
            projectId: string
            publicationId: string
            subjectId: string
            requestId: string
            expectedExternalId: string
            expectedRevision: string | null
            pinned: boolean
            now: number
            leaseExpiresAt: number
        }) => {
            const { projectId, publicationId, requestId } = input
            const pinned = Number(input.pinned)
            const actor = await sql
                .statement<{ id: string }, [string, string]>(`
            select id from actors where project_id = ?1 and subject_id = ?2
        `)
                .get(projectId, input.subjectId)
            if (!actor) return { kind: 'not_found' } as const
            const existing = await byRequest.get(projectId, publicationId, requestId)
            if (existing) {
                if (existing.pinned !== pinned) return { kind: 'write_conflict' } as const
                return existing.outcome
                    ? ({
                          kind: 'completed',
                          outcome: JSON.parse(existing.outcome) as RemotePinOutcome,
                      } as const)
                    : ({ kind: 'in_progress' } as const)
            }
            const token = crypto.randomUUID()
            const row = await sql
                .statement<{ channelId: string }, [string, string, string, string]>(`
            update publications set remote_pin_claim_token = ?1
            where project_id = ?2 and id = ?3 and external_id = ?4
              and state = 'published' and delivery_mode = 'automatic'
              and remote_pin_claim_token is null and remote_edit_claim_token is null
              and (remote_removal_state is null or remote_removal_state = 'failed')
              and exists (select 1 from posts where posts.project_id = publications.project_id
                and posts.id = publications.post_id and deleted_at is null)
              and not exists (select 1 from resource_lifecycles where kind = 'project'
                and resource_id = ?2 and state <> 'active')
            returning channel_id as "channelId"
        `)
                .get(token, projectId, publicationId, input.expectedExternalId)
            if (!row) return { kind: 'write_conflict' } as const
            const latest = await readLatest(projectId, publicationId)
            const verified = await verifyPublishedDestination(
                database,
                projectId,
                publicationId,
                row.channelId
            )
            if (
                (latest?.revision ?? null) !== input.expectedRevision ||
                !verified.destination ||
                !verified.ok
            ) {
                await sql
                    .statement<never, [string, string, string]>(`
                update publications set remote_pin_claim_token = null
                where project_id = ?1 and id = ?2 and remote_pin_claim_token = ?3
            `)
                    .run(projectId, publicationId, token)
                return {
                    kind: !verified.ok
                        ? 'destination_changed'
                        : !verified.destination
                          ? 'reconnect_required'
                          : 'write_conflict',
                } as const
            }

            await sql
                .statement<never, [string, string, string, string, string, number, number]>(`
            insert into publication_remote_pins
                (project_id, publication_id, request_id, claim_token, actor_id, desired_pin, lease_expires_at)
            values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        `)
                .run(
                    projectId,
                    publicationId,
                    requestId,
                    token,
                    actor.id,
                    pinned,
                    input.leaseExpiresAt
                )
            return {
                kind: 'claimed',
                destination: verified.destination,
                pin: {
                    projectId,
                    publicationId,
                    requestId,
                    claimToken: token,
                    actorId: actor.id,
                    pinned,
                    outcome: null,
                    started: null,
                    leaseExpiresAt: input.leaseExpiresAt,
                } satisfies PinRow,
            } as const
        }
    )

    async function readLatest(projectId: string, publicationId: string) {
        const row = await sql
            .statement<{ revision: string | null; pinned: number | null }, [string, string]>(`
            select remote_pin_revision as revision, remote_pinned as pinned
            from publications where project_id = ?1 and id = ?2
        `)
            .get(projectId, publicationId)
        return { revision: row?.revision ?? null, pinned: row?.pinned === 1 }
    }

    const reconcile = defineTransaction(
        database,
        async (input: {
            projectId: string
            publicationId: string
            channelId: string
            subjectId: string
            revision: string | null
            pinned: boolean
            destination: ChannelDestinationIdentity
            now: number
        }) => {
            const actor = await sql
                .statement<{ id: string }, [string, string]>(`
            select id from actors where project_id = ?1 and subject_id = ?2
        `)
                .get(input.projectId, input.subjectId)
            if (!actor) return
            const row = await sql
                .statement<{ postId: string }, [string, string, string | null]>(`
            update publications set remote_pin_revision = remote_pin_revision
            where project_id = ?1 and id = ?2
              and remote_pin_revision is not distinct from ?3
              and remote_pin_claim_token is null and remote_edit_claim_token is null
              and (remote_removal_state is null or remote_removal_state = 'failed')
              and exists (select 1 from posts where posts.project_id = publications.project_id
                and posts.id = publications.post_id and deleted_at is null)
            returning post_id as "postId"
        `)
                .get(input.projectId, input.publicationId, input.revision)
            if (!row) return
            const current = await readChannelDestination(database, input.projectId, input.channelId)
            if (!current || !sameDestination(input.destination, current)) return
            await sql
                .statement<never, [number, string, string, string]>(`
            update publications set remote_pinned = ?1, remote_pin_revision = ?2
            where project_id = ?3 and id = ?4
        `)
                .run(
                    Number(input.pinned),
                    crypto.randomUUID(),
                    input.projectId,
                    input.publicationId
                )
            await journal.append(
                createDomainEvent({
                    id: crypto.randomUUID(),
                    projectId: input.projectId,
                    actorId: actor.id,
                    name: 'publication.pin_reconciled',
                    version: 1,
                    subject: { type: 'publication', id: input.publicationId },
                    payload: { ...row, channelId: input.channelId, pinned: input.pinned },
                    occurredAt: input.now,
                })
            )
            recordDatabaseCommitProject(database, input.projectId)
        }
    )

    const finalize = defineTransaction(
        database,
        (pin: PinRow, now: number, outcome: RemotePinOutcome, exclusive?: boolean) =>
            finish(pin, now, outcome, false, exclusive === true)
    )
    const recover = defineTransaction(database, async (now: number) => {
        for (const pin of await expired.all(now)) {
            await finish(pin, now, { state: 'uncertain', code: 'lease_expired', message: '' }, true)
        }
    })
    const start = defineTransaction(database, async (pin: PinRow, now: number) => {
        const row = await sql
            .statement<{ id: string }, [string, string, string]>(`
            update publications set remote_pin_claim_token = ?3
            where project_id = ?1 and id = ?2 and remote_pin_claim_token = ?3
              and exists (select 1 from posts where posts.project_id = publications.project_id
                and posts.id = publications.post_id and deleted_at is null)
              and not exists (select 1 from resource_lifecycles where kind = 'project'
                and resource_id = ?1 and state <> 'active')
            returning id
        `)
            .get(pin.projectId, pin.publicationId, pin.claimToken)
        if (!row) return false
        const marked = await sql
            .statement<never, [number, string]>(`
            update publication_remote_pins set effect_started_at = ?1
            where claim_token = ?2 and effect_started_at is null
              and finished_at is null and lease_expires_at > ?1
        `)
            .run(now, pin.claimToken)
        return marked.changes === 1
    })

    const renewLease = sql.statement<never, [number, string, number]>(`
        update publication_remote_pins set lease_expires_at = ?1
        where claim_token = ?2 and finished_at is null
          and lease_expires_at > ?3 and lease_expires_at < ?1
    `)
    const nextExpiry = sql.statement<{ at: number | null }>(`
        select min(lease_expires_at) as at from publication_remote_pins where finished_at is null
    `)

    return {
        readLatest,
        reconcile: reconcile.immediate,
        nextExpiry: async () => (await nextExpiry.get())?.at ?? null,
        async renew(pin: PinRow, now: number, leaseExpiresAt: number) {
            return (await renewLease.run(leaseExpiresAt, pin.claimToken, now)).changes === 1
        },
        claim: claim.immediate,
        finalize: finalize.immediate,
        recover: recover.immediate,
        start: start.immediate,
    }
}
