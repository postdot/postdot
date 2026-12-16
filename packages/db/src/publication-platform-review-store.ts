import { createDomainEvent, parseQuoteUrl } from '@postdot/core'

import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'
import { createPublicationThreadStore } from './publication-thread-store'
import { jsonExtractTextSql } from './sql/dialect'

type Action = 'edit' | 'pin' | 'like' | 'repost' | 'remove' | 'comment' | 'reply' | 'quote'
export const commentNotSentAfterReview =
    'Checked on the platform and found the comment was not sent'
type Toggle = 'pin' | 'like' | 'repost'
type Address = [projectId: string, publicationId: string]

const toggles = {
    pin: ['remote_pin_revision', 'remote_pinned'],
    like: ['remote_like_revision', 'remote_liked'],
    repost: ['remote_repost_revision', 'remote_reposted'],
} as const

const comments = {
    comment: 'publication_first_comments',
    reply: 'publication_comment_replies',
} as const

interface Attempt {
    action: Action
    id: string
    desired: number | null
    text: string | null
}

type ReviewInput = {
    projectId: string
    publicationId: string
    subjectId: string
    action: Exclude<Action, 'quote'>
    attemptId: string
    observed: 'done' | 'not_done'
    externalId?: string
    now: number
    role: 'owner' | 'editor'
    replacesPreviousPin?: boolean
}

export function createPublicationPlatformReviewStore(database: DatabaseHandle) {
    const { sql } = database
    const journal = createEventJournalStore(database)
    const threads = createPublicationThreadStore(database)

    // The latest completed effect of each kind represents the state awaiting review.
    // Older releases allowed a later attempt to supersede an uncertain edit or toggle.
    const writes = sql.statement<Attempt, Address>(`
        select action, id, desired, null as text
        from (
            select 'edit' as action, request_id as id, outcome_json,
              cast(null as bigint) as desired, finished_at, row_number() over (
                order by finished_at desc, request_id desc
              ) as position
            from publication_remote_edits
            where project_id = ?1 and publication_id = ?2 and effect_started_at is not null
              and finished_at is not null
            union all
            select action, request_id as id, outcome_json, desired_pin as desired, finished_at,
              row_number() over (partition by action order by finished_at desc, request_id desc)
            from publication_remote_pins
            where project_id = ?1 and publication_id = ?2 and effect_started_at is not null
              and finished_at is not null
        ) attempts
        where position = 1
          and ${jsonExtractTextSql(sql.dialect, 'outcome_json', ['state'])} = 'uncertain'
    `)

    const lock = sql.statement<
        {
            postId: string
            channelId: string
            channelName: string | null
            actorName: string | null
            scheduledAt: number | null
            externalId: string | null
            externalUrl: string | null
            actorId: string
            canRemove: number
        },
        [string, string, string]
    >(`
        update publications set updated_at = updated_at
        where project_id = ?1 and id = ?2 and delivery_mode = 'automatic'
          and state = 'published'
          and exists (select 1 from channels where channels.id = publications.channel_id
            and channels.execution_mode = 'automatic')
          and remote_edit_claim_token is null and remote_pin_claim_token is null
          and (remote_removal_state is null or remote_removal_state in ('failed', 'ambiguous'))
          and exists (select 1 from posts where posts.project_id = publications.project_id
            and posts.id = publications.post_id and deleted_at is null)
          and not exists (select 1 from resource_lifecycles where kind = 'project'
            and resource_id = ?1 and state <> 'active')
          and exists (select 1 from actors where project_id = ?1 and subject_id = ?3)
        returning post_id as "postId", channel_id as "channelId",
          (select name from project_channel_contexts c
            where c.project_id = publications.project_id and c.id = publications.channel_id) as "channelName",
          (select display_name from actors
            where project_id = publications.project_id and subject_id = ?3) as "actorName",
          scheduled_at as "scheduledAt",
          external_id as "externalId", external_url as "externalUrl",
          (select id from actors where project_id = ?1 and subject_id = ?3) as "actorId",
          (select editors_remove_published_posts from projects where id = ?1) as "canRemove"
    `)

    async function readQuoteAttempt(...address: Address): Promise<Attempt | null> {
        const row = await sql
            .statement<{ id: string; content: string }, Address>(`
            select execution.id, execution.content_json as content
            from publications p
            join posts on posts.project_id = p.project_id and posts.id = p.post_id
            join jobs on jobs.project_id = p.project_id and jobs.publication_id = p.id
            join publication_execution_revisions execution
                on execution.project_id = jobs.project_id and execution.job_id = jobs.id
            where p.project_id = ?1 and p.id = ?2 and p.delivery_mode = 'automatic'
              and p.state = 'ambiguous' and posts.deleted_at is null
              and exists (select 1 from channels where channels.id = p.channel_id
                and channels.execution_mode = 'automatic')
              and jobs.state = 'failed' and jobs.effect_started_at is not null
              and not exists (select 1 from publication_thread_messages
                where project_id = p.project_id and execution_revision_id = execution.id
                    and state in ('sending', 'ambiguous'))
            order by jobs.completed_at desc, jobs.id desc limit 1
        `)
            .get(...address)
        if (!row) return null
        const content = JSON.parse(row.content)
        if (!parseQuoteUrl(content.quoteUrl)) return null
        return {
            action: 'quote',
            id: row.id,
            desired: null,
            text: typeof content.text === 'string' ? content.text : null,
        }
    }

    const resolveQuote = defineTransaction(
        database,
        async (address: Address, attemptId: string, reconcile: () => Promise<boolean>) => {
            const locked = await sql
                .statement<{ id: string }, Address>(`
            update publications set updated_at = updated_at
            where project_id = ?1 and id = ?2 and state = 'ambiguous' and delivery_mode = 'automatic'
              and exists (select 1 from channels where channels.id = publications.channel_id
                and channels.execution_mode = 'automatic')
              and not exists (select 1 from resource_lifecycles where kind = 'project'
                and resource_id = ?1 and state <> 'active')
            returning id
        `)
                .get(...address)
            if (!locked || (await readQuoteAttempt(...address))?.id !== attemptId) return false
            return reconcile()
        }
    )

    async function listAttempts(...address: Address): Promise<Attempt[]> {
        return [
            ...(await writes.all(...address)),
            ...(await sql
                .statement<Attempt, Address>(`
                select 'remove' as action, cast(remote_removal_requested_at as text) as id,
                    null as desired, null as text
                from publications where project_id = ?1 and id = ?2
                    and remote_removal_state = 'ambiguous' and remote_removal_requested_at is not null
                union all
                select 'comment', id || ':' || cast(revision as text), null, text from publication_first_comments
                    where project_id = ?1 and publication_id = ?2 and state = 'ambiguous'
                union all
                select 'reply', id, null, text from publication_comment_replies
                    where project_id = ?1 and publication_id = ?2 and state = 'ambiguous'
            `)
                .all(...address)),
        ]
    }

    async function resolveWrite(
        attempt: Attempt,
        input: ReviewInput,
        done: boolean,
        channelId: string
    ) {
        const { projectId, publicationId, action, attemptId, now } = input
        const edit = action === 'edit'
        const table = edit ? 'publication_remote_edits' : 'publication_remote_pins'
        const active = attempt.desired === 1
        const outcome = done
            ? {
                  state: 'updated',
                  ...(edit
                      ? {}
                      : {
                            pinned: active,
                            ...(active && input.externalId ? { reference: input.externalId } : {}),
                        }),
              }
            : {
                  state: 'failed',
                  code: 'reviewed_not_done',
                  message: 'Checked on the platform and found the action did not take effect',
              }
        await sql
            .statement(`
            update ${table} set outcome_json = ?1
            where project_id = ?2 and publication_id = ?3 and request_id = ?4
        `)
            .run(JSON.stringify(outcome), projectId, publicationId, attemptId)
        if (!done) return

        if (edit) {
            const row = await sql
                .statement<{ content: string; previous: string | null }, [string, string, string]>(`
                select operation.content_json as content, publication.remote_edit_content_json as previous
                from publication_remote_edits operation join publications publication
                    on publication.project_id = operation.project_id and publication.id = operation.publication_id
                where operation.project_id = ?1 and operation.publication_id = ?2 and operation.request_id = ?3
            `)
                .get(projectId, publicationId, attemptId)
            if (!row) throw new Error('Missing reviewed edit')
            const merged = { ...JSON.parse(row.previous ?? '{}'), ...JSON.parse(row.content) }
            await sql
                .statement(`
                update publications set remote_edit_revision = ?1, remote_edit_content_json = ?2, updated_at = ?3
                where project_id = ?4 and id = ?5
            `)
                .run(attemptId, JSON.stringify(merged), now, projectId, publicationId)
            return
        }

        const [revision, value] = toggles[action as Toggle]
        await sql
            .statement(`
            update publications set ${revision} = ?1, ${value} = ?2, updated_at = ?3
            where project_id = ?4 and id = ?5
        `)
            .run(crypto.randomUUID(), Number(active), now, projectId, publicationId)
        if (action === 'pin' && active && input.replacesPreviousPin) {
            await sql
                .statement(`
                update publications set remote_pinned = 0, remote_pin_revision = ?1
                where project_id = ?2 and channel_id = ?3 and id <> ?4
                    and remote_pinned = 1 and remote_pin_claim_token is null
            `)
                .run(crypto.randomUUID(), projectId, channelId, publicationId)
        }
        if (action === 'repost') {
            await sql
                .statement(`
                update publications set remote_repost_reference = ?1 where project_id = ?2 and id = ?3
            `)
                .run(active ? (input.externalId ?? null) : null, projectId, publicationId)
        }
    }

    const resolve = defineTransaction(database, async (input: ReviewInput) => {
        const { projectId, publicationId, subjectId, action, attemptId, observed, now } = input
        const publication = await lock.get(projectId, publicationId, subjectId)
        if (!publication) return 'conflict'
        const { actorId, canRemove, ...context } = publication
        const { role } = input
        if (role !== 'owner' && (role !== 'editor' || (action === 'remove' && !canRemove)))
            return 'forbidden'
        const attempt = (await listAttempts(projectId, publicationId)).find(
            item => item.action === action && item.id === attemptId
        )
        if (!attempt) return 'conflict'
        const done = observed === 'done'

        if (action === 'remove') {
            await sql
                .statement(`
                update publications
                set remote_removal_state = ?1, remote_removed_at = ?2, remote_removed_by_actor_id = ?3,
                    remote_removal_error = null, remote_removal_error_code = null,
                    remote_removal_requires_reconnect = 0, updated_at = ?4
                where project_id = ?5 and id = ?6
            `)
                .run(
                    done ? 'removed' : 'failed',
                    done ? now : null,
                    done ? actorId : null,
                    now,
                    projectId,
                    publicationId
                )
            if (done) {
                const [message] = await threads.listPublication(projectId, publicationId)
                if (message) {
                    await sql
                        .statement(`
                        update publication_thread_messages
                        set remote_removed_at = coalesce(remote_removed_at, ?1)
                        where project_id = ?2 and execution_revision_id = ?3 and state = 'confirmed'
                    `)
                        .run(now, projectId, message.executionRevisionId)
                }
            }
        } else if (action === 'comment' || action === 'reply') {
            const changed = await sql
                .statement(`
                update ${comments[action]}
                set state = ?1, external_id = ?2, last_error = ?3,
                    updated_at = case when created_at > ?4 then created_at else ?4 end
                    ${action === 'comment' ? ', revision = revision + 1' : ''}
                where project_id = ?5 and publication_id = ?6 and ${action === 'comment' ? "id || ':' || cast(revision as text)" : 'id'} = ?7 and state = 'ambiguous'
            `)
                .run(
                    done ? 'sent' : 'failed',
                    done ? (input.externalId ?? null) : null,
                    done ? null : commentNotSentAfterReview,
                    now,
                    projectId,
                    publicationId,
                    attemptId
                )
            if (changed.changes !== 1) return 'conflict'
        } else {
            await resolveWrite(attempt, input, done, context.channelId)
        }

        await journal.append(
            createDomainEvent({
                id: crypto.randomUUID(),
                projectId,
                actorId,
                name:
                    action === 'remove' && done
                        ? 'publication.removed'
                        : 'publication.platform_action_reviewed',
                version: 1,
                subject: { type: 'publication', id: publicationId },
                payload: {
                    ...context,
                    deliveryMode: 'automatic',
                    ...(action === 'remove' && done ? { alreadyGone: false } : {}),
                    action,
                    attemptId,
                    observed,
                    requestedActive: attempt.desired === null ? null : attempt.desired === 1,
                },
                occurredAt: now,
            })
        )
        recordDatabaseCommitProject(database, projectId)
        return 'resolved'
    })

    const list = defineTransaction(database, async (...address: Address) => {
        const publication = await sql
            .statement<{ id: string }, Address>(`
            select p.id from publications p join posts on posts.id = p.post_id and posts.project_id = p.project_id
            where p.project_id = ?1 and p.id = ?2 and posts.deleted_at is null
              and p.delivery_mode = 'automatic' and p.state = 'published'
              and (p.remote_removal_state is null or p.remote_removal_state <> 'removed')
              and exists (select 1 from channels where channels.id = p.channel_id
                and channels.execution_mode = 'automatic')
        `)
            .get(...address)
        const quote = publication ? null : await readQuoteAttempt(...address)
        const attempts = publication ? await listAttempts(...address) : quote ? [quote] : []
        return attempts.map(({ desired, ...attempt }) => ({
            ...attempt,
            requestedActive: desired === null ? null : desired === 1,
        }))
    })

    return {
        list: list.deferred,
        resolve: resolve.immediate,
        resolveQuote: resolveQuote.immediate,
        hasUncertainWrite: async (...address: Address) => (await writes.all(...address)).length > 0,
    }
}
