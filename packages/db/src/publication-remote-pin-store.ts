import { createDomainEvent, type RemotePinOutcome } from '@postdot/core'

import {
    readChannelDestination,
    sameDestination,
    verifyPublishedDestination,
    type ChannelDestinationIdentity,
} from './channel-destination'
import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'
import { createPublicationPlatformReviewStore } from './publication-platform-review-store'

type PublicationToggle = 'pin' | 'like' | 'repost'

const toggleColumns = {
    pin: { revision: 'remote_pin_revision', value: 'remote_pinned' },
    like: { revision: 'remote_like_revision', value: 'remote_liked' },
    repost: { revision: 'remote_repost_revision', value: 'remote_reposted' },
} as const

interface PinRow {
    action: PublicationToggle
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

export function createPublicationRemotePinStore(
    database: DatabaseHandle,
    action: PublicationToggle = 'pin'
) {
    const { sql } = database
    const { revision, value } = toggleColumns[action]
    const journal = createEventJournalStore(database)
    const review = createPublicationPlatformReviewStore(database)
    const columns = `project_id as "projectId", publication_id as "publicationId",
        request_id as "requestId", claim_token as "claimToken", actor_id as "actorId",
        action, desired_pin as pinned, outcome_json as outcome, effect_started_at as started, lease_expires_at as "leaseExpiresAt"`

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
        const { revision: resultRevision, value: resultValue } = toggleColumns[current.action]
        const result: RemotePinOutcome =
            recovery || current.leaseExpiresAt <= now
                ? {
                      state: current.started === null ? 'failed' : 'uncertain',
                      code: 'lease_expired',
                      message:
                          current.started === null
                              ? 'The request expired before contacting the platform'
                              : 'Check the platform to see whether the action took effect',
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
                update publications set ${resultRevision} = ?1, ${resultValue} = ?2
                where project_id = ?3 and id = ?4
            `)
                .run(crypto.randomUUID(), Number(result.pinned), pin.projectId, pin.publicationId)
        }
        if (
            current.action === 'repost' &&
            result.state === 'updated' &&
            result.reference !== undefined
        ) {
            await sql
                .statement<never, [string | null, string, string]>(`
                update publications set remote_repost_reference = ?1
                where project_id = ?2 and id = ?3
            `)
                .run(result.reference, pin.projectId, pin.publicationId)
        }
        // A platform that keeps one pin per account unpins the previous post itself.
        if (current.action === 'pin' && exclusive && result.state === 'updated' && result.pinned) {
            await sql
                .statement<never, [string, string, string, string]>(`
                update publications set remote_pinned = 0, remote_pin_revision = ?4
                where project_id = ?1 and channel_id = ?2 and id <> ?3 and remote_pinned = 1
                  and remote_pin_claim_token is null
            `)
                .run(pin.projectId, publication.channelId, pin.publicationId, crypto.randomUUID())
        }
        const { pinned: active, ...details } = result
        const payload =
            current.action === 'pin'
                ? { ...result, requestedPin: pin.pinned === 1 }
                : {
                      ...details,
                      ...(active === undefined ? {} : { active }),
                      requestedActive: pin.pinned === 1,
                  }
        await journal.append(
            createDomainEvent({
                id: crypto.randomUUID(),
                projectId: pin.projectId,
                actorId: pin.actorId,
                name: `publication.${current.action}_${result.state}`,
                version: 1,
                subject: { type: 'publication', id: pin.publicationId },
                payload: {
                    ...publication,
                    ...payload,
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
                if (existing.action !== action || existing.pinned !== pinned)
                    return { kind: 'write_conflict' } as const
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
                (await review.hasUncertainWrite(projectId, publicationId)) ||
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
                .statement<
                    never,
                    [string, string, string, string, string, number, number, PublicationToggle]
                >(`
            insert into publication_remote_pins
                (project_id, publication_id, request_id, claim_token, actor_id, desired_pin, lease_expires_at, action)
            values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)
        `)
                .run(
                    projectId,
                    publicationId,
                    requestId,
                    token,
                    actor.id,
                    pinned,
                    input.leaseExpiresAt,
                    action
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
                    action,
                } satisfies PinRow,
            } as const
        }
    )

    async function readLatest(projectId: string, publicationId: string) {
        const row = await sql
            .statement<{ revision: string | null; pinned: number | null }, [string, string]>(`
            select ${revision} as revision, ${value} as pinned
            from publications where project_id = ?1 and id = ?2
        `)
            .get(projectId, publicationId)
        return { revision: row?.revision ?? null, pinned: row?.pinned === 1 }
    }

    async function readActionReceipt(projectId: string, publicationId: string) {
        const row = await sql
            .statement<
                { reference: string | null; outcome: string | null },
                [string, string, PublicationToggle]
            >(`
            select case when ?3 = 'repost' then remote_repost_reference else null end as reference,
                (select outcome_json from publication_remote_pins as operations
                    where operations.project_id = publications.project_id
                      and operations.publication_id = publications.id
                      and operations.action = ?3 and finished_at is not null
                      and outcome_json is not null and effect_started_at is not null
                    order by finished_at desc, request_id desc limit 1) as outcome
            from publications where project_id = ?1 and id = ?2
        `)
            .get(projectId, publicationId, action)
        const outcome = row?.outcome ? (JSON.parse(row.outcome) as RemotePinOutcome) : null
        return {
            reference:
                row?.reference ??
                (outcome?.state === 'updated' ? (outcome.reference ?? null) : null),
            uncertain: outcome?.state === 'uncertain',
        }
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
            update publications set ${revision} = ${revision}
            where project_id = ?1 and id = ?2
              and ${revision} is not distinct from ?3
              and remote_pin_claim_token is null and remote_edit_claim_token is null
              and (remote_removal_state is null or remote_removal_state = 'failed')
              and exists (select 1 from posts where posts.project_id = publications.project_id
                and posts.id = publications.post_id and deleted_at is null)
            returning post_id as "postId"
        `)
                .get(input.projectId, input.publicationId, input.revision)
            if (!row || (await review.hasUncertainWrite(input.projectId, input.publicationId)))
                return
            const current = await readChannelDestination(database, input.projectId, input.channelId)
            if (!current || !sameDestination(input.destination, current)) return
            await sql
                .statement<never, [number, string, string, string]>(`
            update publications set ${value} = ?1, ${revision} = ?2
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
                    name: `publication.${action}_reconciled`,
                    version: 1,
                    subject: { type: 'publication', id: input.publicationId },
                    payload: {
                        ...row,
                        channelId: input.channelId,
                        ...(action === 'pin' ? { pinned: input.pinned } : { active: input.pinned }),
                    },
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
        readActionReceipt,
        hasUncertainWrite: review.hasUncertainWrite,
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
