import { createDomainEvent, type RemoteEditContent, type RemoteEditOutcome } from '@postdot/core'

import { verifyPublishedDestination } from './channel-destination'
import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'
import { createPublicationPlatformReviewStore } from './publication-platform-review-store'

interface EditRow {
    projectId: string
    publicationId: string
    requestId: string
    claimToken: string
    actorId: string
    content: string
    outcome: string | null
    started: number | null
    leaseExpiresAt: number
}

export function createPublicationRemoteEditStore(database: DatabaseHandle) {
    const { sql } = database
    const journal = createEventJournalStore(database)
    const review = createPublicationPlatformReviewStore(database)
    const columns = `project_id as "projectId", publication_id as "publicationId",
        request_id as "requestId", claim_token as "claimToken", actor_id as "actorId",
        content_json as content, outcome_json as outcome, effect_started_at as started, lease_expires_at as "leaseExpiresAt"`

    const byRequest = sql.statement<EditRow, [string, string, string]>(`
        select ${columns} from publication_remote_edits
        where project_id = ?1 and publication_id = ?2 and request_id = ?3
    `)
    const expired = sql.statement<EditRow, [number]>(`
        select ${columns} from publication_remote_edits
        where finished_at is null and lease_expires_at <= ?1
    `)

    async function finish(
        edit: EditRow,
        now: number,
        outcome: RemoteEditOutcome,
        recovery: boolean
    ) {
        // Acquire the publication row before the operation row, as in claim().
        const publication = await sql
            .statement<{ postId: string; channelId: string }, [string, string, string]>(`
            update publications set remote_edit_claim_token = ?3
            where project_id = ?1 and id = ?2 and remote_edit_claim_token = ?3
            returning post_id as "postId", channel_id as "channelId"
        `)
            .get(edit.projectId, edit.publicationId, edit.claimToken)
        if (!publication) return null

        if (recovery) {
            const expired = await sql
                .statement<never, [string, number]>(`
                update publication_remote_edits set lease_expires_at = lease_expires_at
                where claim_token = ?1 and finished_at is null and lease_expires_at <= ?2
            `)
                .run(edit.claimToken, now)
            if (expired.changes !== 1) return null
        }

        const current = await byRequest.get(edit.projectId, edit.publicationId, edit.requestId)
        if (!current) throw new Error('Remote edit claim has no operation')
        // Recovery re-reads the marker under the publication fence.
        const result: RemoteEditOutcome =
            recovery || current.leaseExpiresAt <= now
                ? {
                      state: current.started === null ? 'failed' : 'uncertain',
                      code: 'lease_expired',
                      message:
                          current.started === null
                              ? 'The edit expired before contacting the platform'
                              : 'Check the platform to see whether it applied the edit',
                  }
                : outcome
        await sql
            .statement<never, [number, string, string]>(`
            update publication_remote_edits set finished_at = ?1, outcome_json = ?2
            where claim_token = ?3
        `)
            .run(now, JSON.stringify(result), edit.claimToken)
        await sql
            .statement<never, [number, string, string]>(`
            update publications set remote_edit_claim_token = null, updated_at = ?1
            where project_id = ?2 and id = ?3
        `)
            .run(now, edit.projectId, edit.publicationId)
        if (result.state === 'updated') {
            const previous = await readLatest(edit.projectId, edit.publicationId)
            const content = { ...previous?.content, ...JSON.parse(current.content) }
            await sql
                .statement<never, [string, string, string, string]>(`
                update publications set remote_edit_revision = ?1, remote_edit_content_json = ?2
                where project_id = ?3 and id = ?4
            `)
                .run(edit.requestId, JSON.stringify(content), edit.projectId, edit.publicationId)
        }
        await journal.append(
            createDomainEvent({
                id: crypto.randomUUID(),
                projectId: edit.projectId,
                actorId: edit.actorId,
                name: `publication.edit_${result.state}`,
                version: 1,
                subject: { type: 'publication', id: edit.publicationId },
                payload: { ...publication, ...result, requestId: edit.requestId },
                occurredAt: now,
            })
        )
        recordDatabaseCommitProject(database, edit.projectId)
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
            content: RemoteEditContent
            now: number
            leaseExpiresAt: number
        }) => {
            const { projectId, publicationId, requestId } = input
            const content = JSON.stringify(input.content)
            const actor = await sql
                .statement<{ id: string }, [string, string]>(`
            select id from actors where project_id = ?1 and subject_id = ?2
        `)
                .get(projectId, input.subjectId)
            if (!actor) return { kind: 'not_found' } as const
            const existing = await byRequest.get(projectId, publicationId, requestId)
            if (existing) {
                if (existing.content !== content) return { kind: 'write_conflict' } as const
                return existing.outcome
                    ? ({
                          kind: 'completed',
                          outcome: JSON.parse(existing.outcome) as RemoteEditOutcome,
                      } as const)
                    : ({ kind: 'in_progress' } as const)
            }
            const token = crypto.randomUUID()
            const row = await sql
                .statement<{ channelId: string }, [string, string, string, string]>(`
            update publications set remote_edit_claim_token = ?1
            where project_id = ?2 and id = ?3 and external_id = ?4
              and state = 'published' and delivery_mode = 'automatic'
              and remote_edit_claim_token is null and remote_pin_claim_token is null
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
                update publications set remote_edit_claim_token = null
                where project_id = ?1 and id = ?2 and remote_edit_claim_token = ?3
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
                .statement<never, [string, string, string, string, string, string, number]>(`
            insert into publication_remote_edits
                (project_id, publication_id, request_id, claim_token, actor_id, content_json, lease_expires_at)
            values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        `)
                .run(
                    projectId,
                    publicationId,
                    requestId,
                    token,
                    actor.id,
                    content,
                    input.leaseExpiresAt
                )
            return {
                kind: 'claimed',
                destination: verified.destination,
                edit: {
                    projectId,
                    publicationId,
                    requestId,
                    claimToken: token,
                    actorId: actor.id,
                    content,
                    outcome: null,
                    started: null,
                    leaseExpiresAt: input.leaseExpiresAt,
                } satisfies EditRow,
            } as const
        }
    )

    async function readLatest(projectId: string, publicationId: string) {
        const row = await sql
            .statement<{ revision: string; content: string }, [string, string]>(`
            select remote_edit_revision as revision, remote_edit_content_json as content
            from publications where project_id = ?1 and id = ?2 and remote_edit_revision is not null
        `)
            .get(projectId, publicationId)
        return row
            ? { revision: row.revision, content: JSON.parse(row.content) as RemoteEditContent }
            : null
    }

    const finalize = defineTransaction(
        database,
        (edit: EditRow, now: number, outcome: RemoteEditOutcome) =>
            finish(edit, now, outcome, false)
    )
    const recover = defineTransaction(database, async (now: number) => {
        for (const edit of await expired.all(now)) {
            await finish(
                edit,
                now,
                { state: 'uncertain', code: 'lease_expired', message: '' },
                true
            )
        }
    })
    const start = defineTransaction(database, async (edit: EditRow, now: number) => {
        const row = await sql
            .statement<{ id: string }, [string, string, string]>(`
            update publications set remote_edit_claim_token = ?3
            where project_id = ?1 and id = ?2 and remote_edit_claim_token = ?3
              and exists (select 1 from posts where posts.project_id = publications.project_id
                and posts.id = publications.post_id and deleted_at is null)
              and not exists (select 1 from resource_lifecycles where kind = 'project'
                and resource_id = ?1 and state <> 'active')
            returning id
        `)
            .get(edit.projectId, edit.publicationId, edit.claimToken)
        if (!row) return false
        const marked = await sql
            .statement<never, [number, string]>(`
            update publication_remote_edits set effect_started_at = ?1
            where claim_token = ?2 and effect_started_at is null
              and finished_at is null and lease_expires_at > ?1
        `)
            .run(now, edit.claimToken)
        return marked.changes === 1
    })

    const renewLease = sql.statement<never, [number, string, number]>(`
        update publication_remote_edits set lease_expires_at = ?1
        where claim_token = ?2 and finished_at is null
          and lease_expires_at > ?3 and lease_expires_at < ?1
    `)
    const nextExpiry = sql.statement<{ at: number | null }>(`
        select min(lease_expires_at) as at from publication_remote_edits where finished_at is null
    `)

    return {
        readLatest,
        nextExpiry: async () => (await nextExpiry.get())?.at ?? null,
        async renew(edit: EditRow, now: number, leaseExpiresAt: number) {
            return (await renewLease.run(leaseExpiresAt, edit.claimToken, now)).changes === 1
        },
        claim: claim.immediate,
        finalize: finalize.immediate,
        recover: recover.immediate,
        start: start.immediate,
    }
}
