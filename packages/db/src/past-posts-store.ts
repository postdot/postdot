import {
    comparablePastText,
    extractTargetMediaReferences,
    pastPostContent,
    pastPostVisibility,
    readPrimaryTargetText,
    readThreadContinuations,
    samePastPost,
    samePastPostWithinMs,
    type ChannelProfileDefinition,
    type KeptMessage,
    type PastMessage,
    type PastPost,
    type PastPostsProblem,
    type PastPostsRange,
    type PastPostsState,
    type SourceContent,
} from '@postdot/core'

import type { DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'
import { canonicalJson, contentHash } from './manual-store/content-codec'
import { createProviderAnalyticsStore } from './provider-analytics-store'

/** The import of a channel's past posts: what was asked, how far it went, what it brought. */
export interface PastPostImport {
    readonly id: string
    readonly projectId: string
    readonly channelId: string
    readonly state: PastPostsState
    readonly problem: PastPostsProblem | null
    readonly range: PastPostsRange
    readonly since: number | null
    readonly copyPictures: boolean
    /** Messages it may still read before it stops by itself. */
    readonly maxReads: number
    readonly cursor: string | null
    readonly waiting: readonly PastMessage[]
    readonly looseAssetIds: readonly string[]
    /** Posts now in Postdot because of this import, those that joined another included. */
    readonly brought: number
    readonly joined: number
    readonly alreadyHere: number
    readonly leftOut: number
    readonly read: number
    readonly pictures: number
    /** Pictures the network would not give. Their posts came without them. */
    readonly picturesMissed: number
    readonly passStartedAt: number | null
    readonly coveredFrom: number | null
    readonly coveredTo: number | null
    readonly requestedByUserId: string
    /** When it goes on, after the network asked for a pause. */
    readonly resumeAt: number | null
    readonly failures: number
    readonly startedAt: number
    readonly updatedAt: number
    readonly finishedAt: number | null
}

interface ImportRow {
    readonly id: string
    readonly projectId: string
    readonly channelId: string
    readonly state: PastPostsState
    readonly problem: PastPostsProblem | null
    readonly range: PastPostsRange
    readonly since: number | null
    readonly copyPictures: number
    readonly maxReads: number
    readonly destinationRevision: number
    readonly cursor: string | null
    readonly waitingJson: string
    readonly looseJson: string
    readonly brought: number
    readonly joined: number
    readonly alreadyHere: number
    readonly leftOut: number
    readonly read: number
    readonly pictures: number
    readonly picturesMissed: number
    readonly announced: number
    readonly passStartedAt: number | null
    readonly coveredFrom: number | null
    readonly coveredTo: number | null
    readonly requestedByUserId: string
    readonly actorId: string
    readonly claimToken: string | null
    readonly resumeAt: number | null
    readonly failures: number
    readonly startedAt: number
    readonly updatedAt: number
    readonly finishedAt: number | null
}

export interface PastPostsChannel {
    readonly id: string
    readonly name: string
    readonly active: boolean
    readonly manual: boolean
    /** The network behind the channel, or null when none is known. */
    readonly network: string | null
}

export type KeepPastPostResult = 'brought' | 'joined' | 'already_here' | 'channel_changed' | 'lost'

/** The right to write for an import: another server that took it over, or a stop, ends it. */
export interface PastPostsClaim {
    readonly importId: string
    readonly token: string
}

const columns = `id, project_id as "projectId", channel_id as "channelId", state, problem,
    range as "range", since_at as "since", copy_pictures as "copyPictures", max_reads as "maxReads",
    destination_revision as "destinationRevision", cursor as "cursor",
    waiting_json as "waitingJson", loose_assets_json as "looseJson", brought, joined,
    already_here as "alreadyHere", left_out as "leftOut", read_count as "read", pictures,
    pictures_missed as "picturesMissed",
    announced, pass_started_at as "passStartedAt", covered_from as "coveredFrom",
    covered_to as "coveredTo", requested_by_user_id as "requestedByUserId",
    actor_id as "actorId", claim_token as "claimToken", resume_at as "resumeAt", failures,
    started_at as "startedAt", updated_at as "updatedAt", finished_at as "finishedAt"`

const orNull = (value: number | null) => (value === null ? null : Number(value))

const toImport = (row: ImportRow): PastPostImport => ({
    id: row.id,
    projectId: row.projectId,
    channelId: row.channelId,
    state: row.state,
    problem: row.problem,
    range: row.range,
    since: orNull(row.since),
    copyPictures: Number(row.copyPictures) === 1,
    maxReads: Number(row.maxReads),
    cursor: row.cursor,
    waiting: JSON.parse(row.waitingJson) as PastMessage[],
    looseAssetIds: JSON.parse(row.looseJson) as string[],
    brought: Number(row.brought),
    joined: Number(row.joined),
    alreadyHere: Number(row.alreadyHere),
    leftOut: Number(row.leftOut),
    read: Number(row.read),
    pictures: Number(row.pictures),
    picturesMissed: Number(row.picturesMissed),
    passStartedAt: orNull(row.passStartedAt),
    coveredFrom: orNull(row.coveredFrom),
    coveredTo: orNull(row.coveredTo),
    requestedByUserId: row.requestedByUserId,
    resumeAt: orNull(row.resumeAt),
    failures: Number(row.failures),
    startedAt: Number(row.startedAt),
    updatedAt: Number(row.updatedAt),
    finishedAt: orNull(row.finishedAt),
})

const placeholders = (count: number, first: number) =>
    Array.from({ length: count }, (_, at) => `?${first + at}`).join(', ')

/** Somebody worked on this publication in Postdot since it was brought. */
const touchedPublication = `(
    p.updated_at > p.created_at or p.recurrence_active = 1 or p.remote_removal_state is not null
    or p.remote_edit_content_json is not null or p.remote_pin_revision is not null
    or p.remote_like_revision is not null or p.remote_repost_revision is not null
    or exists (select 1 from publication_target_revisions x where x.project_id = p.project_id and x.publication_id = p.id and x.sequence > 1)
    or exists (select 1 from publication_working_drafts x where x.project_id = p.project_id and x.publication_id = p.id and x.revision > 1)
    or exists (select 1 from publication_tags x where x.project_id = p.project_id and x.publication_id = p.id)
    or exists (select 1 from publication_comment_replies x where x.project_id = p.project_id and x.publication_id = p.id)
    or exists (select 1 from publication_first_comments x where x.project_id = p.project_id and x.publication_id = p.id)
    or exists (select 1 from publication_approval_requests x where x.project_id = p.project_id and x.publication_id = p.id)
    or exists (select 1 from post_comments x where x.publication_id = p.id)
)`

/** The post itself would go with its last publication, so what was done to it counts too. */
const touchedPost = `(
    not exists (select 1 from publications x where x.project_id = p.project_id and x.post_id = p.post_id and x.id <> p.id)
    and (
        post.updated_at > post.created_at or post.source_revision > 1
        or post.assignee_user_id is not null or post.campaign_id is not null
        or exists (select 1 from post_tags x where x.project_id = p.project_id and x.post_id = post.id)
        or exists (select 1 from post_comments x where x.project_id = p.project_id and x.post_id = post.id)
        or exists (select 1 from links_pages x where x.project_id = p.project_id and instr(x.content_json, post.id) > 0)
    )
)`

export function createPastPostsStore(
    database: DatabaseHandle,
    options: { readonly createId?: () => string } = {}
) {
    const { sql } = database
    const createId = options.createId ?? (() => crypto.randomUUID())
    const journal = createEventJournalStore(database)
    const analytics = createProviderAnalyticsStore(database)
    // PostgreSQL has no instr; both find a post named by a links page.
    const inText = (text: string) =>
        sql.dialect === 'postgres' ? text.replaceAll('instr(', 'strpos(') : text

    const byChannel = sql.statement<ImportRow, [string, string]>(
        `select ${columns} from past_post_imports where project_id = ?1 and channel_id = ?2`
    )
    const byId = sql.statement<ImportRow, [string]>(
        `select ${columns} from past_post_imports where id = ?1`
    )
    const channelRow = sql.statement<
        {
            readonly id: string
            readonly name: string
            readonly state: string
            readonly attachment: string
            readonly executionMode: string
            readonly destinationRevision: number
            readonly profileVersionId: string
            readonly profileJson: string
        },
        [string, string]
    >(
        `select c.id, c.name, c.state, c.attachment_state as "attachment",
            c.execution_mode as "executionMode", c.destination_revision as "destinationRevision",
            c.profile_version_id as "profileVersionId", v.profile_json as "profileJson"
         from project_channel_contexts c
            join channel_profile_versions v on v.id = c.profile_version_id
         where c.project_id = ?1 and c.id = ?2`
    )
    const actor = sql.statement<{ readonly id: string }, [string, string]>(
        `select id from actors where project_id = ?1 and subject_id = ?2 and kind = 'human'
         order by created_at, id limit 1`
    )
    const addActor = sql.statement<void, [string, string, string, number]>(
        `insert into actors (id, project_id, kind, subject_id, display_name, created_at, updated_at)
         values (?1, ?2, 'human', ?3, coalesce((select name from "user" where id = ?3), ?3), ?4, ?4)`
    )
    const insertPost = sql.statement<void, [string, string, string | null, string, string, number]>(
        `insert into posts (id, project_id, title, source_content, source_revision,
            created_by_actor_id, created_at, updated_at)
         values (?1, ?2, ?3, ?4, 1, ?5, ?6, ?6)`
    )
    const insertPublication = sql.statement<void, (string | number | null)[]>(
        `insert into publications (id, project_id, post_id, channel_id, target_revision_id,
            delivery_mode, review_state, state, published_at, external_id, external_url,
            created_by_actor_id, state_changed_by_actor_id, published_by_actor_id,
            last_assessed_profile_version_id, confirmed_destination_revision, imported_at,
            imported_visibility, imported_messages_json, created_at, updated_at)
         values (?1, ?2, ?3, ?4, ?5, 'automatic', 'compatible', 'published', ?6, ?7, ?8, ?9, ?9,
            ?9, ?10, ?11, ?12, ?13, ?14, ?6, ?6)`
    )
    const insertDraft = sql.statement<void, (string | number)[]>(
        `insert into publication_working_drafts (id, project_id, publication_id,
            profile_version_id, source_revision, base_source_content, content_json, review_state,
            validation_issues_json, last_assessed_profile_version_id, revision,
            updated_by_actor_id, created_at, updated_at)
         values (?1, ?2, ?3, ?4, ?5, ?6, ?7, 'compatible', '[]', ?4, 1, ?8, ?9, ?9)`
    )
    const insertTarget = sql.statement<void, (string | number)[]>(
        `insert into publication_target_revisions (id, project_id, publication_id, sequence,
            profile_version_id, source_revision, delivery_mode, media_reference_count,
            content_json, content_hash, profile_hash, schema_hash, validation_issues_json,
            created_by_actor_id, created_at)
         values (?1, ?2, ?3, 1, ?4, ?5, 'automatic', ?6, ?7, ?8, ?9, ?10, '[]', ?11, ?12)`
    )
    const insertMedia = sql.statement<void, (string | number | null)[]>(
        `insert into publication_revision_media (id, project_id, target_revision_id, asset_id,
            representation_id, position, content_path, role, accessibility_text, thread_position,
            created_at)
         select ?1, ?2, ?3, ?4, r.id, ?5, ?6, null, ?7, ?8, ?9
         from media_representations r
         where r.project_id = ?2 and r.asset_id = ?4 and r.kind = 'original' and r.state = 'ready'`
    )

    async function actorOf(projectId: string, userId: string, at: number): Promise<string> {
        const known = await actor.get(projectId, userId)
        if (known !== null) return known.id
        const id = createId()
        await addActor.run(id, projectId, userId, at)
        return id
    }

    /** The only line an import writes in the activity of the project. */
    async function tell(row: ImportRow, name: string, payload: Record<string, number>, at: number) {
        await journal.append({
            projectId: row.projectId,
            actorId: row.actorId,
            name,
            version: 1,
            subject: { type: 'channel', id: row.channelId },
            payload: { channelId: row.channelId, ...payload },
            occurredAt: at,
        })
    }

    async function end(
        row: ImportRow,
        state: 'stopped' | 'completed' | 'failed',
        problem: PastPostsProblem | null,
        at: number,
        more = false
    ) {
        const count = Number(row.brought) - Number(row.announced)
        const covered = state === 'completed' && !more
        await sql
            .statement(
                `update past_post_imports set state = ?2, problem = ?3, claim_token = null,
                    lease_expires_at = null, resume_at = null, announced = brought,
                    finished_at = ?4, updated_at = ?4,
                    cursor = case when ?5 = 1 then null else cursor end,
                    waiting_json = case when ?5 = 1 then '[]' else waiting_json end,
                    covered_from = case when ?5 = 1 then coalesce(since_at, 0) else covered_from end,
                    covered_to = case when ?5 = 1 then pass_started_at else covered_to end
                 where id = ?1`
            )
            .run(row.id, state, problem, at, covered ? 1 : 0)
        if (count > 0) await tell(row, 'channel.past_posts_imported', { count }, at)
    }

    /** The row while this claim still holds it. */
    async function held(claim: PastPostsClaim): Promise<ImportRow | null> {
        const row = await byId.get(claim.importId)
        return row !== null && row.state === 'running' && row.claimToken === claim.token
            ? row
            : null
    }

    /** The post of another channel that says the same, the nearest in time first. */
    async function samePost(input: {
        readonly projectId: string
        readonly channelId: string
        readonly comparable: string
        readonly publishedAt: number
    }): Promise<string | null> {
        const { channelId, comparable, projectId, publishedAt } = input
        if (comparable === '') return null
        const near = await sql
            .statement<
                {
                    readonly postId: string
                    readonly publishedAt: number
                    readonly sourceJson: string
                    readonly contentJson: string
                    readonly profileJson: string
                },
                [string, string, number, number]
            >(
                `select p.post_id as "postId", p.published_at as "publishedAt",
                    post.source_content as "sourceJson", t.content_json as "contentJson",
                    v.profile_json as "profileJson"
                 from publications p
                    join posts post on post.project_id = p.project_id and post.id = p.post_id
                        and post.deleted_at is null
                    join publication_target_revisions t on t.project_id = p.project_id
                        and t.id = p.target_revision_id
                    join channel_profile_versions v on v.id = t.profile_version_id
                 where p.project_id = ?1 and p.state = 'published' and p.channel_id <> ?2
                    and p.published_at between ?3 and ?4
                    and not exists (select 1 from publications x where x.project_id = p.project_id
                        and x.post_id = p.post_id and x.channel_id = ?2)`
            )
            .all(
                projectId,
                channelId,
                publishedAt - samePastPostWithinMs,
                publishedAt + samePastPostWithinMs
            )
        return (
            near
                .filter(row => {
                    const source = JSON.parse(row.sourceJson) as SourceContent
                    const content = JSON.parse(row.contentJson) as Record<string, unknown>
                    const profile = JSON.parse(row.profileJson) as ChannelProfileDefinition
                    const thread = readThreadContinuations(content) ?? []
                    const at = Number(row.publishedAt)
                    return [
                        comparablePastText(source.headline, source.body?.text),
                        comparablePastText(
                            readPrimaryTargetText(profile, content),
                            ...thread.map(message => message.text)
                        ),
                    ].some(text =>
                        samePastPost(
                            { comparable, publishedAt },
                            { comparable: text, publishedAt: at }
                        )
                    )
                })
                .sort(
                    (one, other) =>
                        Math.abs(Number(one.publishedAt) - publishedAt) -
                        Math.abs(Number(other.publishedAt) - publishedAt)
                )[0]?.postId ?? null
        )
    }

    /** Whether Postdot is sending these words to this channel right now, or lost the answer. */
    async function beingPublished(channelId: string, comparable: string): Promise<boolean> {
        const rows = await sql
            .statement<{ readonly contentJson: string; readonly profileJson: string }, [string]>(
                `select t.content_json as "contentJson", v.profile_json as "profileJson"
                 from publications p
                    join publication_target_revisions t on t.project_id = p.project_id
                        and t.id = p.target_revision_id
                    join channel_profile_versions v on v.id = t.profile_version_id
                 where p.channel_id = ?1 and p.state in ('publishing', 'ambiguous')`
            )
            .all(channelId)
        return rows.some(row => {
            const content = JSON.parse(row.contentJson) as Record<string, unknown>
            const thread = readThreadContinuations(content) ?? []
            const text = readPrimaryTargetText(JSON.parse(row.profileJson) as never, content)
            return comparablePastText(text, ...thread.map(item => item.text)) === comparable
        })
    }

    return {
        async channel(projectId: string, channelId: string): Promise<PastPostsChannel | null> {
            const row = await channelRow.get(projectId, channelId)
            if (row === null) return null
            const { execution } = JSON.parse(row.profileJson) as ChannelProfileDefinition
            return {
                id: row.id,
                name: row.name,
                active: row.state === 'active' && row.attachment === 'active',
                manual: row.executionMode === 'manual',
                network: execution.kind === 'built_in' ? execution.contractId : null,
            }
        },
        async get(projectId: string, channelId: string): Promise<PastPostImport | null> {
            const row = await byChannel.get(projectId, channelId)
            return row === null ? null : toImport(row)
        },
        /** Every channel of a project that has an import, or posts that came from one. */
        async list(projectId: string) {
            const [imports, counts] = await Promise.all([
                sql
                    .statement<ImportRow, [string]>(
                        `select ${columns} from past_post_imports where project_id = ?1`
                    )
                    .all(projectId),
                sql
                    .statement<{ readonly channelId: string; readonly n: number }, [string]>(
                        `select channel_id as "channelId", count(*) as n from publications
                         where project_id = ?1 and imported_at is not null group by channel_id`
                    )
                    .all(projectId),
            ])
            const found = new Map<string, { import: PastPostImport | null; imported: number }>()
            for (const row of imports)
                found.set(row.channelId, { import: toImport(row), imported: 0 })
            for (const { channelId, n } of counts)
                found.set(channelId, {
                    import: found.get(channelId)?.import ?? null,
                    imported: Number(n),
                })
            return [...found].map(([channelId, value]) => ({ channelId, ...value }))
        },
        /** How many posts of this channel came from an import and are still here. */
        async count(projectId: string, channelId: string): Promise<number> {
            const row = await sql
                .statement<{ readonly n: number }, [string, string]>(
                    `select count(*) as n from publications
                     where project_id = ?1 and channel_id = ?2 and imported_at is not null`
                )
                .get(projectId, channelId)
            return Number(row?.n ?? 0)
        },
        /**
         * Asks for an import. One that was interrupted goes on from where it was; one that ended
         * reads again from the newest post and stops at what it already covered.
         */
        async start(input: {
            readonly projectId: string
            readonly channelId: string
            readonly userId: string
            readonly range: PastPostsRange
            readonly since: number | null
            readonly copyPictures: boolean
            readonly maxReads: number
            readonly at: number
        }): Promise<{
            readonly kind: 'started' | 'already_running' | 'elsewhere' | 'not_found'
        }> {
            const { at, channelId, projectId } = input
            return sql.transaction(async () => {
                const channel = await channelRow.get(projectId, channelId)
                if (channel === null) return { kind: 'not_found' }
                const active = await sql
                    .statement<{ readonly projectId: string }, [string]>(
                        `select project_id as "projectId" from past_post_imports
                         where channel_id = ?1 and state in ('queued', 'running')`
                    )
                    .get(channelId)
                if (active !== null)
                    return {
                        kind: active.projectId === projectId ? 'already_running' : 'elsewhere',
                    }
                const actorId = await actorOf(projectId, input.userId, at)
                const before = await byChannel.get(projectId, channelId)
                const revision = Number(channel.destinationRevision)
                const sameAccount =
                    before !== null && Number(before.destinationRevision) === revision
                const goesOn = sameAccount && before.cursor !== null
                // One that reached its end counts again from zero, even when more is left to read.
                const counts = goesOn && before.state !== 'completed'
                const common = [
                    input.range,
                    input.since,
                    input.copyPictures ? 1 : 0,
                    input.maxReads,
                    revision,
                    input.userId,
                    actorId,
                    at,
                ] as const
                if (before === null)
                    await sql
                        .statement(
                            `insert into past_post_imports (id, project_id, channel_id, state,
                                range, since_at, copy_pictures, max_reads, destination_revision,
                                requested_by_user_id, actor_id, started_at, updated_at)
                             values (?9, ?10, ?11, 'queued', ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8)`
                        )
                        .run(...common, createId(), projectId, channelId)
                else
                    await sql
                        .statement(
                            `update past_post_imports set state = 'queued', problem = null,
                                range = ?1, since_at = ?2, copy_pictures = ?3, max_reads = ?4,
                                destination_revision = ?5, requested_by_user_id = ?6,
                                actor_id = ?7, updated_at = ?8, finished_at = null, failures = 0,
                                resume_at = null, claim_token = null, lease_expires_at = null
                                ${
                                    goesOn
                                        ? ''
                                        : `, cursor = null, waiting_json = '[]',
                                pass_started_at = null`
                                }
                                ${
                                    counts
                                        ? ''
                                        : `, brought = 0, joined = 0, already_here = 0,
                                left_out = 0, read_count = 0, pictures = 0, pictures_missed = 0,
                                announced = 0, started_at = ?8`
                                }
                                ${sameAccount ? '' : ', covered_from = null, covered_to = null'}
                             where id = ?9`
                        )
                        .run(...common, before.id)
                return { kind: 'started' }
            }, 'immediate')
        },
        /**
         * Takes an import that has something to do, unless `limit` others are being read. One
         * whose server disappeared is taken again once its lease is over.
         */
        async claim(input: {
            readonly token: string
            readonly at: number
            readonly leaseMs: number
            readonly limit: number
        }): Promise<PastPostImport | null> {
            return sql.transaction(async () => {
                const busy = await sql
                    .statement<{ readonly n: number }, [number]>(
                        `select count(*) as n from past_post_imports
                         where state = 'running' and lease_expires_at > ?1`
                    )
                    .get(input.at)
                if (Number(busy?.n ?? 0) >= input.limit) return null
                const next = await sql
                    .statement<ImportRow, [number]>(
                        `select ${columns} from past_post_imports
                         where state in ('queued', 'running')
                            and (lease_expires_at is null or lease_expires_at <= ?1)
                            and (resume_at is null or resume_at <= ?1)
                         order by updated_at, id limit 1`
                    )
                    .get(input.at)
                if (next === null) return null
                await sql
                    .statement(
                        `update past_post_imports set state = 'running', claim_token = ?2,
                            lease_expires_at = ?3, resume_at = null, updated_at = ?4,
                            pass_started_at = coalesce(pass_started_at, ?4)
                         where id = ?1`
                    )
                    .run(next.id, input.token, input.at + input.leaseMs, input.at)
                return toImport((await byId.get(next.id))!)
            }, 'immediate')
        },
        /** False once the import was stopped or taken over. */
        async renew(claim: PastPostsClaim, leaseExpiresAt: number): Promise<boolean> {
            const done = await sql
                .statement(
                    `update past_post_imports set lease_expires_at = ?3
                     where id = ?1 and claim_token = ?2 and state = 'running'`
                )
                .run(claim.importId, claim.token, leaseExpiresAt)
            return done.changes === 1
        },
        /** The next moment an import that waits has something to do. */
        async nextAt(): Promise<number | null> {
            const row = await sql
                .statement<{ readonly at: number | null }, []>(
                    `select min(coalesce(resume_at, lease_expires_at, updated_at)) as at
                     from past_post_imports where state in ('queued', 'running')`
                )
                .get()
            return row === null ? null : orNull(row.at)
        },
        /** Which of these messages the channel already holds, by identifier or by address. */
        async known(
            channelId: string,
            messages: readonly Pick<PastMessage, 'externalId' | 'externalUrl'>[],
            broughtBefore: number
        ): Promise<ReadonlyMap<string, 'before' | 'now'>> {
            const ids = messages.map(message => message.externalId)
            const urls = messages.flatMap(message => message.externalUrl ?? [])
            const found = new Map<string, 'before' | 'now'>()
            if (ids.length === 0) return found
            const rows = await sql
                .statement<
                    {
                        readonly id: string | null
                        readonly url: string | null
                        readonly importedAt: number | null
                    },
                    string[]
                >(
                    `select external_id as "id", external_url as "url", imported_at as "importedAt"
                     from publications where channel_id = ?1 and (
                        external_id in (${placeholders(ids.length, 2)})
                        ${urls.length === 0 ? '' : `or external_url in (${placeholders(urls.length, 2 + ids.length)})`}
                     )`
                )
                .all(channelId, ...ids, ...urls)
            for (const message of messages) {
                const row = rows.find(
                    item =>
                        item.id === message.externalId ||
                        (item.url !== null && item.url === message.externalUrl)
                )
                if (row === undefined) continue
                const now = row.importedAt !== null && Number(row.importedAt) >= broughtBefore
                found.set(message.externalId, now ? 'now' : 'before')
            }
            return found
        },
        /** Remembers copied pictures until their post is written, so a crash leaves none behind. */
        async holdAssets(claim: PastPostsClaim, assetIds: readonly string[]): Promise<boolean> {
            const done = await sql
                .statement(
                    `update past_post_imports set loose_assets_json = ?3
                     where id = ?1 and claim_token = ?2 and state = 'running'`
                )
                .run(claim.importId, claim.token, JSON.stringify(assetIds))
            return done.changes === 1
        },
        /** Writes one post, and nothing that would tell anybody about it. */
        async keep(
            claim: PastPostsClaim,
            input: {
                readonly post: PastPost
                readonly first: KeptMessage
                readonly replies: readonly KeptMessage[]
                readonly provider: string
                readonly provenance: string
                /** Pictures the network would not give. */
                readonly missed: number
                readonly at: number
            }
        ): Promise<KeepPastPostResult> {
            const { at, first, post, replies } = input
            return sql.transaction(async () => {
                const row = await held(claim)
                if (row === null) return 'lost'
                const { channelId, projectId, actorId } = row
                const channel = await channelRow.get(projectId, channelId)
                if (
                    channel === null ||
                    channel.state !== 'active' ||
                    channel.attachment !== 'active' ||
                    Number(channel.destinationRevision) !== Number(row.destinationRevision)
                )
                    return 'channel_changed'
                const { externalId, externalUrl, publishedAt } = post.first
                const here = await sql
                    .statement<{ readonly id: string }, [string, string]>(
                        `select id from publications where channel_id = ?1 and external_id = ?2`
                    )
                    .get(channelId, externalId)
                const comparable = comparablePastText(
                    post.first.title,
                    post.first.plain ?? first.text,
                    ...replies.map(reply => reply.text)
                )
                if (here !== null || (await beingPublished(channelId, comparable)))
                    return 'already_here'

                const profile = JSON.parse(channel.profileJson) as ChannelProfileDefinition
                const { source, target } = pastPostContent({
                    profile,
                    title: post.first.title,
                    plain: post.first.plain,
                    first,
                    replies,
                    options: post.first.options,
                })
                const joins = await samePost({ projectId, channelId, comparable, publishedAt })
                const postId = joins ?? createId()
                if (joins === null)
                    await insertPost.run(
                        postId,
                        projectId,
                        source.headline ?? null,
                        canonicalJson(source),
                        actorId,
                        publishedAt
                    )
                const written = await sql
                    .statement<
                        { readonly sourceJson: string; readonly revision: number },
                        [string]
                    >(
                        `select source_content as "sourceJson", source_revision as "revision"
                         from posts where id = ?1`
                    )
                    .get(postId)
                const revision = Number(written!.revision)
                const publicationId = createId()
                const targetId = createId()
                const content = canonicalJson(target)
                const media = [first, ...replies].flatMap(message => message.media)
                await insertPublication.run(
                    publicationId,
                    projectId,
                    postId,
                    channelId,
                    targetId,
                    publishedAt,
                    externalId,
                    externalUrl,
                    actorId,
                    channel.profileVersionId,
                    Number(channel.destinationRevision),
                    at,
                    pastPostVisibility(post),
                    post.replies.length === 0
                        ? null
                        : JSON.stringify(
                              post.replies.map(reply => ({
                                  externalId: reply.externalId,
                                  externalUrl: reply.externalUrl,
                              }))
                          )
                )
                await insertDraft.run(
                    createId(),
                    projectId,
                    publicationId,
                    channel.profileVersionId,
                    revision,
                    written!.sourceJson,
                    content,
                    actorId,
                    publishedAt
                )
                await insertTarget.run(
                    targetId,
                    projectId,
                    publicationId,
                    channel.profileVersionId,
                    revision,
                    media.length,
                    content,
                    contentHash(target),
                    profile.profileHash,
                    profile.schemaHash,
                    actorId,
                    publishedAt
                )
                const places = mediaPlaces(target, profile)
                for (const [position, place] of places.entries())
                    await insertMedia.run(
                        createId(),
                        projectId,
                        targetId,
                        place.assetId,
                        position,
                        place.path,
                        place.description,
                        place.threadPosition,
                        at
                    )
                const measured = Object.entries(post.first.metrics)
                if (measured.length > 0)
                    await analytics.recordObservations({
                        projectId,
                        subjectId: row.requestedByUserId,
                        observations: measured.map(([metricName, value]) => ({
                            projectId,
                            provider: input.provider,
                            subjectType: 'content',
                            providerSubjectId: post.first.metricsSubject ?? externalId,
                            providerSubjectLabel: null,
                            providerContentRevisionId: null,
                            postdotEntityType: 'publication',
                            postdotEntityId: publicationId,
                            metricName,
                            value,
                            unit: 'count',
                            aggregation: 'cumulative_snapshot',
                            reportingPeriodStart: null,
                            reportingPeriodEnd: null,
                            observedAt: null,
                            fetchedAt: at,
                            availability: 'measured',
                            freshness: 'unknown',
                            provenance: input.provenance,
                        })),
                    })
                await sql
                    .statement(
                        `update past_post_imports set brought = brought + 1, joined = joined + ?2,
                            pictures = pictures + ?3, pictures_missed = pictures_missed + ?5,
                            loose_assets_json = '[]', updated_at = ?4
                         where id = ?1`
                    )
                    .run(row.id, joins === null ? 0 : 1, media.length, at, input.missed)
                return joins === null ? 'brought' : 'joined'
            }, 'immediate')
        },
        /**
         * Counts messages before they are read, where reading is paid for: a crash can then only
         * read fewer than the maximum, never more. A negative number gives them back.
         */
        async reserveReads(claim: PastPostsClaim, reads: number): Promise<boolean> {
            const done = await sql
                .statement(
                    `update past_post_imports set max_reads = max_reads - ?3
                     where id = ?1 and claim_token = ?2 and state = 'running'`
                )
                .run(claim.importId, claim.token, reads)
            return done.changes === 1
        },
        /** Closes a page: the next one is read from `cursor`. */
        async turnPage(
            claim: PastPostsClaim,
            page: {
                readonly cursor: string | null
                readonly waiting: readonly PastMessage[]
                readonly read: number
                /** What was counted before the page was read. */
                readonly reserved?: number
                readonly leftOut: number
                readonly alreadyHere: number
                readonly at: number
                readonly leaseExpiresAt: number
            }
        ): Promise<boolean> {
            const done = await sql
                .statement(
                    `update past_post_imports set cursor = ?3, waiting_json = ?4,
                        read_count = read_count + ?5, max_reads = max_reads - ?5 + ?10,
                        left_out = left_out + ?6, already_here = already_here + ?7, failures = 0,
                        updated_at = ?8, lease_expires_at = ?9
                     where id = ?1 and claim_token = ?2 and state = 'running'`
                )
                .run(
                    claim.importId,
                    claim.token,
                    page.cursor,
                    JSON.stringify(page.waiting),
                    page.read,
                    page.leftOut,
                    page.alreadyHere,
                    page.at,
                    page.leaseExpiresAt,
                    page.reserved ?? 0
                )
            return done.changes === 1
        },
        /** Starts again from the newest post, for what was published while it was interrupted. */
        async startPass(claim: PastPostsClaim, at: number, covered: boolean): Promise<boolean> {
            const done = await sql
                .statement(
                    `update past_post_imports set cursor = null, waiting_json = '[]',
                        covered_from = case when ?4 = 1 then coalesce(since_at, 0) else covered_from end,
                        covered_to = case when ?4 = 1 then pass_started_at else covered_to end,
                        pass_started_at = ?3, updated_at = ?3
                     where id = ?1 and claim_token = ?2 and state = 'running'`
                )
                .run(claim.importId, claim.token, at, covered ? 1 : 0)
            return done.changes === 1
        },
        /** Lets go until `resumeAt`: the network asked for a pause, or did not answer. */
        async pause(
            claim: PastPostsClaim,
            input: { readonly resumeAt: number; readonly failures: number; readonly at: number }
        ): Promise<boolean> {
            const done = await sql
                .statement(
                    `update past_post_imports set claim_token = null, lease_expires_at = null,
                        resume_at = ?3, failures = ?4, updated_at = ?5
                     where id = ?1 and claim_token = ?2 and state = 'running'`
                )
                .run(claim.importId, claim.token, input.resumeAt, input.failures, input.at)
            return done.changes === 1
        },
        /**
         * Ends an import. With `more`, it brought all it may in one run and the network has older
         * posts: the next run goes on from there.
         */
        async finish(
            claim: PastPostsClaim,
            problem: PastPostsProblem | null,
            at: number,
            more = false
        ): Promise<boolean> {
            return sql.transaction(async () => {
                const row = await held(claim)
                if (row === null) return false
                await end(row, problem === null ? 'completed' : 'failed', problem, at, more)
                return true
            }, 'immediate')
        },
        /** What arrived stays, and the next run goes on from here. */
        async stop(projectId: string, channelId: string, at: number): Promise<boolean> {
            return sql.transaction(async () => {
                const row = await byChannel.get(projectId, channelId)
                if (row === null || (row.state !== 'queued' && row.state !== 'running'))
                    return false
                await end(row, 'stopped', null, at)
                return true
            }, 'immediate')
        },
        /** How many imported posts of a channel would go, and how many somebody worked on. */
        async removable(
            projectId: string,
            channelId: string
        ): Promise<{ readonly removes: number; readonly keeps: number }> {
            const row = await sql
                .statement<{ readonly total: number; readonly keeps: number }, [string, string]>(
                    inText(`select count(*) as total,
                        coalesce(sum(case when ${touchedPublication} or ${touchedPost} then 1 else 0 end), 0) as keeps
                     from publications p
                        join posts post on post.project_id = p.project_id and post.id = p.post_id
                     where p.project_id = ?1 and p.channel_id = ?2 and p.imported_at is not null`)
                )
                .get(projectId, channelId)
            const keeps = Number(row?.keeps ?? 0)
            return { removes: Number(row?.total ?? 0) - keeps, keeps }
        },
        /**
         * Takes away up to `limit` untouched imported posts, in Postdot only, and gives back the
         * pictures nobody uses any more. Nothing left to remove answers zero.
         */
        async undo(input: {
            readonly projectId: string
            readonly channelId: string
            readonly limit: number
        }): Promise<{ readonly removed: number; readonly assetIds: readonly string[] }> {
            const { channelId, projectId } = input
            return sql.transaction(async () => {
                const rows = await sql
                    .statement<
                        { readonly id: string; readonly postId: string },
                        [string, string, number]
                    >(
                        inText(`select p.id, p.post_id as "postId" from publications p
                            join posts post on post.project_id = p.project_id and post.id = p.post_id
                         where p.project_id = ?1 and p.channel_id = ?2 and p.imported_at is not null
                            and not ${touchedPublication} and not ${touchedPost}
                         order by p.published_at desc, p.id limit ?3`)
                    )
                    .all(projectId, channelId, input.limit)
                if (rows.length === 0) return { removed: 0, assetIds: [] }
                const ids = rows.map(row => row.id)
                const list = placeholders(ids.length, 2)
                const assets = await sql
                    .statement<{ readonly id: string }, string[]>(
                        `select distinct m.asset_id as id from publication_revision_media m
                            join publication_target_revisions t on t.project_id = m.project_id
                                and t.id = m.target_revision_id
                         where m.project_id = ?1 and t.publication_id in (${list})`
                    )
                    .all(projectId, ...ids)
                await sql
                    .statement<void, string[]>(
                        `delete from provider_analytics_observations where project_id = ?1
                            and postdot_entity_type = 'publication' and postdot_entity_id in (${list})`
                    )
                    .run(projectId, ...ids)
                await sql
                    .statement<void, string[]>(
                        `delete from publications where project_id = ?1 and id in (${list})`
                    )
                    .run(projectId, ...ids)
                const posts = [...new Set(rows.map(row => row.postId))]
                await sql
                    .statement<void, string[]>(
                        `delete from posts where project_id = ?1
                            and id in (${placeholders(posts.length, 2)})
                            and not exists (select 1 from publications p
                                where p.project_id = posts.project_id and p.post_id = posts.id)`
                    )
                    .run(projectId, ...posts)
                return { removed: rows.length, assetIds: assets.map(asset => asset.id) }
            }, 'immediate')
        },
        /** Forgets how far the import went, and says in the activity what was taken away. */
        async closeUndo(input: {
            readonly projectId: string
            readonly channelId: string
            readonly userId: string
            readonly removed: number
            readonly at: number
        }): Promise<void> {
            await sql.transaction(async () => {
                const { at, channelId, projectId } = input
                await sql
                    .statement(
                        `delete from past_post_imports where project_id = ?1 and channel_id = ?2
                            and state not in ('queued', 'running')`
                    )
                    .run(projectId, channelId)
                if (input.removed === 0) return
                await journal.append({
                    projectId,
                    actorId: await actorOf(projectId, input.userId, at),
                    name: 'channel.past_posts_removed',
                    version: 1,
                    subject: { type: 'channel', id: channelId },
                    payload: { channelId, count: input.removed },
                    occurredAt: at,
                })
            }, 'immediate')
        },
    }
}

/** Where each attachment stands in the content, as the usual pinning writes it. */
function mediaPlaces(target: Readonly<Record<string, unknown>>, profile: ChannelProfileDefinition) {
    return extractTargetMediaReferences(profile, target).map(reference => ({
        assetId: reference.assetId,
        path: reference.contentPath,
        description: reference.accessibilityText,
        threadPosition: reference.threadPosition,
    }))
}

export type PastPostsStore = ReturnType<typeof createPastPostsStore>
