import {
    createPublicationTagFilter,
    DomainInvariantError,
    readPrimaryTargetText,
    requireNonBlank,
    type Publication,
    type PublicationReviewLinkDecision,
    type PublicationState,
    type PublicationTagFilter,
} from '@postdot/core'

import type { DatabaseHandle } from '../client'
import type {
    PublicationClientReview,
    PublicationEditorState,
    PublicationGifSummary,
    PublicationSummary,
    PublicationWorkingDraft,
} from '../manual-store'
import { readPublicationMovement } from '../publication-move-state'
import { createPublicationRemoteEditStore } from '../publication-remote-edit-store'
import { createPublicationThreadStore } from '../publication-thread-store'
import { jsonEachTextFromSql, jsonGroupArrayTextSql, scalarMaxSql } from '../sql/dialect'
import {
    parseJsonObject,
    parseJsonStringArray,
    parseProfile,
    parseSourceContent,
} from './content-codec'
import {
    toPost,
    toProfileVersion,
    toPublication,
    toPublicationSummary,
    toTargetRevision,
    toWorkingDraft,
} from './mappers'
import { toChannel } from './project-channel-mappers'
import type {
    ActorRow,
    PostRow,
    ProfileRow,
    PublicationChannelRow,
    PublicationCsvRow,
    PublicationRow,
    PublicationSummaryRow,
    TargetRevisionRow,
    WorkingDraftRow,
} from './rows'
import { publicationColumns } from './sql-fragments'

export interface PublicationReadStoreOptions {
    readonly now?: () => number
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadPublication: (
        projectId: string,
        publicationId: string
    ) => Promise<PublicationRow | null>
    readonly loadChannel: (
        projectId: string,
        channelId: string
    ) => Promise<PublicationChannelRow | null>
    readonly loadProfile: (projectId: string, profileId: string) => Promise<ProfileRow | null>
}

type PostPublicationSummary = PublicationSummary & { readonly replaced: boolean }

export interface PublicationReadStoreApi {
    readonly listPostPublicationSummaries: (
        projectId: string,
        postId: string,
        subjectId: string
    ) => Promise<PostPublicationSummary[] | null>
    readonly getPublicationWorkingDraft: (
        projectId: string,
        publicationId: string,
        subjectId: string
    ) => Promise<PublicationWorkingDraft | null>
    readonly getPublicationEditorState: (
        projectId: string,
        publicationId: string,
        subjectId: string
    ) => Promise<PublicationEditorState | null>
    readonly listPublicationSummaries: (
        projectId: string,
        subjectId: string,
        filter?: PublicationTagFilter
    ) => Promise<PublicationSummary[] | null>
    readonly listPublicationSummaryPage: (
        projectId: string,
        subjectId: string,
        options?: PublicationSummaryPageOptions
    ) => Promise<PublicationSummaryPage | null>
    readonly listPublicationCsvExportRows: (
        projectId: string,
        subjectId: string,
        options?: PublicationCsvExportOptions
    ) => Promise<PublicationCsvExportRow[] | null>
}

export interface PublicationSummaryPageOptions {
    readonly channelId?: string | null
    readonly postId?: string | null
    /** Only publications whose post is assigned to this user id. */
    readonly assigneeUserId?: string | null
    /** Marketing tools only: restrict to the posts of one campaign. */
    readonly campaignId?: string | null
    readonly filter?: PublicationTagFilter
    readonly cursor?: string | null
    readonly limit?: number
    readonly sort?: PublicationListSort
    readonly state?: PublicationListState
    /** Inclusive UTC timestamp lower bound for scheduled publications. */
    readonly from?: number | null
    /** Exclusive UTC timestamp upper bound for scheduled publications. */
    readonly to?: number | null
    /**
     * Whether the page carries the summary counts of the whole filtered set.
     * Default true. Cursor pages of a traversal read the same filtered set as
     * the first page, so a client that already holds the first page's summary
     * (queue Load more, calendar month traversal) passes false and skips the
     * counts read, which scans the whole filtered set on every page.
     */
    readonly includeSummary?: boolean
}

export type PublicationListState = Extract<
    Publication['state'],
    'draft' | 'planned' | 'scheduled' | 'published' | 'cancelled' | 'failed' | 'ambiguous'
>

export type PublicationListSort =
    | 'queue'
    | 'updated_desc'
    | 'updated_asc'
    | 'created_desc'
    | 'created_asc'
    | 'scheduled_desc'
    | 'scheduled_asc'

/**
 * What one CSV export row needs, and nothing else.
 *
 * `body` is the full text the channel sends, not the queue excerpt: an export a
 * person reuses elsewhere must not stop mid-sentence. A channel version a
 * person tailored for this channel wins over the shared post source, so the
 * file reports what the channel sends rather than what the post says. `tagNames`
 * holds the human names, ordered the way the queue orders tags.
 */
export interface PublicationCsvExportRow {
    readonly id: string
    readonly channelName: string
    readonly state: PublicationState
    readonly scheduledAt: number | null
    readonly publishedAt: number | null
    readonly title: string | null
    readonly body: string | null
    readonly tagNames: readonly string[]
    readonly platformUrl: string | null
}

export interface PublicationCsvExportOptions {
    readonly channelId?: string | null
    readonly state?: PublicationState | null
    /**
     * Inclusive UTC lower bound on the time the publication is due: its
     * scheduled time, or its publish time when it has no schedule.
     */
    readonly from?: number | null
    /** Exclusive UTC upper bound, in the same unit as `from`. */
    readonly to?: number | null
    readonly limit?: number
}

/**
 * The body cell of one export row: the text the channel sends, not the text
 * being prepared.
 *
 * The committed target revision is the version a publish sends, so it wins
 * whenever one exists — including over a working draft edited after the
 * revision was committed. Before any revision is committed, the working
 * draft carries the channel version being prepared and follows the post
 * source while nobody tailors it, so it is the fallback. Blank tailored
 * text counts as absent, so a channel that clears its own copy exports the
 * post rather than an empty cell.
 */
function csvExportBody(row: PublicationCsvRow): string | null {
    return (
        channelVersionText(row.targetContentJson, row.targetProfileJson) ??
        channelVersionText(row.draftContentJson, row.draftProfileJson) ??
        parseSourceContent(row.sourceContentJson).body?.text ??
        null
    )
}

/** One stored channel version's main text, read through its own profile. */
function channelVersionText(contentJson: string | null, profileJson: string | null): string | null {
    if (contentJson === null || profileJson === null) return null
    const text = readPrimaryTargetText(
        parseProfile(profileJson),
        parseJsonObject(contentJson, 'publication channel version')
    )
    return text === null || text.trim().length === 0 ? null : text
}

/**
 * Queue summary counts in two units. The top-level fields count
 * publications and are the released API unit: API, MCP and CLI clients rely
 * on them, so they never change meaning. `posts` counts posts instead, the
 * unit Studio queue rows use (one row per post, UX-774): a post fanned out
 * to several channels counts once in every `posts` bucket it touches
 * (verify-01). `posts.active` is the All tab: posts with at least one
 * publication that is not cancelled.
 */
export interface PublicationSummaryCounts {
    readonly total: number
    readonly manual: number
    readonly automatic: number
    readonly scheduled: number
    /**
     * Manual destinations past their scheduled time with no confirmation yet (issue
     * #646). They stay inside `scheduled`, whose released meaning never changes, and
     * Studio subtracts them for its upcoming-only Scheduled figure.
     */
    readonly confirmationPending: number
    readonly planned: number
    readonly draft: number
    readonly published: number
    readonly cancelled: number
    readonly posts: {
        readonly total: number
        readonly active: number
        readonly manual: number
        readonly automatic: number
        readonly scheduled: number
        readonly confirmationPending: number
        readonly planned: number
        readonly draft: number
        readonly published: number
        readonly cancelled: number
    }
}

interface PublicationSummaryCountsRow {
    readonly total: number
    readonly manual: number
    readonly automatic: number
    readonly scheduled: number
    readonly confirmationPending: number
    readonly planned: number
    readonly draft: number
    readonly published: number
    readonly cancelled: number
    readonly postsTotal: number
    readonly postsActive: number
    readonly postsManual: number
    readonly postsAutomatic: number
    readonly postsScheduled: number
    readonly postsConfirmationPending: number
    readonly postsPlanned: number
    readonly postsDraft: number
    readonly postsPublished: number
    readonly postsCancelled: number
}

export interface PublicationSummaryPage {
    readonly publications: PublicationSummary[]
    readonly nextCursor: string | null
    /** Null when the read skipped the counts (includeSummary false). */
    readonly summary: PublicationSummaryCounts | null
}

export interface PublicationReadStoreHandle {
    readonly api: PublicationReadStoreApi
    readonly loadWorkingDraft: (
        projectId: string,
        publicationId: string
    ) => Promise<WorkingDraftRow | null>
    /** The same editor state, without a member to authorize first (review links). */
    readonly loadPublicationEditorState: (
        projectId: string,
        publicationId: string
    ) => Promise<PublicationEditorState | null>
}

export function createPublicationReadStore(
    database: DatabaseHandle,
    options: PublicationReadStoreOptions
): PublicationReadStoreHandle {
    const sql = database.sql
    // Null-propagating like SQLite's scalar max: a missing working draft yields null.
    const lastActivityAtSql = scalarMaxSql(
        sql.dialect,
        'publications.updated_at',
        'posts.updated_at',
        'working_drafts.updated_at'
    )

    const loadPostStatement = sql.statement<PostRow, [projectId: string, postId: string]>(`
        select id,
               project_id as projectId,
               title,
               source_content as sourceContentJson,
               source_revision as sourceRevision,
               created_by_actor_id as createdByActorId,
               assignee_user_id as assigneeUserId,
               created_at as createdAt,
               updated_at as updatedAt
        from posts
        where project_id = ?1
          and id = ?2
    `)
    const loadWorkingDraftStatement = sql.statement<
        WorkingDraftRow,
        [projectId: string, publicationId: string]
    >(`
        select id,
               project_id as projectId,
               publication_id as publicationId,
               profile_version_id as profileVersionId,
               source_revision as sourceRevision,
               base_source_content as baseSourceContentJson,
               content_json as contentJson,
               review_state as reviewState,
               validation_issues_json as validationIssuesJson,
               last_assessed_profile_version_id as lastAssessedProfileVersionId,
               revision,
               updated_by_actor_id as updatedByActorId,
               created_at as createdAt,
               updated_at as updatedAt
        from publication_working_drafts
        where project_id = ?1
          and publication_id = ?2
    `)
    const loadTargetRevisionStatement = sql.statement<
        TargetRevisionRow,
        [projectId: string, targetRevisionId: string, publicationId: string]
    >(`
        select id,
               project_id as projectId,
               publication_id as publicationId,
               sequence,
               profile_version_id as profileVersionId,
               source_revision as sourceRevision,
               delivery_mode as deliveryMode,
               media_reference_count as mediaReferenceCount,
               content_json as contentJson,
               content_hash as contentHash,
               profile_hash as profileHash,
               schema_hash as schemaHash,
               validation_issues_json as validationIssuesJson,
               created_by_actor_id as createdByActorId,
               created_at as createdAt
        from publication_target_revisions
        where project_id = ?1
          and id = ?2
          and publication_id = ?3
    `)
    // Page reads run in two phases: these statements select only the page's
    // publication ids under the same filters, cursor and order as before, then
    // publicationPageDetailStatement loads the detail rows for those ids alone.
    // The detail joins and the per-row tag aggregate stay out of the phase that
    // scans and sorts the whole project.
    // Keep both calendar bounds visible to the planner. Optional OR guards
    // force SQLite to walk the project from the beginning on every page.
    const visibleChannelsCte = `
        visible_channels as materialized (
            select channels.id
            from project_channel_contexts as channels
            inner join project_channel_profile_contexts as channel_profiles
                on channel_profiles.project_id = channels.project_id
               and channel_profiles.channel_id = channels.id
               and channel_profiles.id = channels.profile_version_id
            where channels.project_id = ?1
        )`
    // PostgreSQL estimates the channel view join as 1 row and switches to a
    // per-channel bitmap scan + sort over every project publication; testing
    // channel membership via = any(array(...)) keeps the planner on the
    // ordered queue/calendar index so it stops at LIMIT.
    const visibleChannelPredicate =
        sql.dialect === 'postgres'
            ? 'publications.channel_id = any(array(select id from visible_channels))'
            : 'publications.channel_id in (select id from visible_channels)'

    const queueStatement = (bounded: boolean) =>
        sql.statement<
            { readonly id: string },
            [
                projectId: string,
                tagIdsJson: string,
                cursorBucket: number | null,
                cursorScheduledAt: number | null,
                cursorUpdatedAt: number | null,
                cursorId: string | null,
                from: number | null,
                to: number | null,
                state: PublicationListState | null,
                limit: number,
                channelId: string | null,
                postId: string | null,
                assigneeUserId: string | null,
                campaignId: string | null,
            ]
        >(`
        with selected_tag_ids as (
            select selected_tag.value as tagId
            from ${jsonEachTextFromSql(sql.dialect, '?2', 'selected_tag')}
        ),
        -- Materialized: as a plain CTE PostgreSQL re-evaluates the matching set
        -- for every publication row the EXISTS probe visits.
        matching_publications as materialized (
            select assignments.publication_id as publicationId
            from publication_tags as assignments
            inner join selected_tag_ids
                on selected_tag_ids.tagId = assignments.tag_id
            where assignments.project_id = ?1
            group by assignments.publication_id
            having count(distinct assignments.tag_id) = (select count(*) from selected_tag_ids)
        ),
        ${visibleChannelsCte}
        select publications.id
        from publications
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        where publications.project_id = ?1
          and posts.deleted_at is null
          and ${visibleChannelPredicate}
          and exists (
              select 1
              from publication_working_drafts as working_drafts
              where working_drafts.project_id = publications.project_id
                and working_drafts.publication_id = publications.id
          )
          and (
              not exists (select 1 from selected_tag_ids)
              or exists (
                  select 1
                  from matching_publications
                  where matching_publications.publicationId = publications.id
              )
          )
          and (
              cast(?3 as bigint) is null
              or (
                  ?3 = 0
                  and (
                      publications.scheduled_at is null
                      or publications.scheduled_at > ?4
                      or (
                          publications.scheduled_at = ?4
                          and (
                              publications.updated_at < ?5
                              or (
                                  publications.updated_at = ?5
                                  and publications.id > ?6
                              )
                          )
                      )
                  )
              )
              or (
                  ?3 = 1
                  and publications.scheduled_at is null
                  and (
                      publications.updated_at < ?5
                      or (
                          publications.updated_at = ?5
                          and publications.id > ?6
                      )
                  )
              )
          )
          ${
              bounded
                  ? 'and publications.scheduled_at >= ?7 and publications.scheduled_at < ?8'
                  : `
          and (cast(?7 as bigint) is null or publications.scheduled_at >= ?7)
          and (cast(?8 as bigint) is null or publications.scheduled_at < ?8)
`
          }
          and (cast(?9 as text) is null or publications.state = ?9)
          and (cast(?11 as text) is null or publications.channel_id = ?11)
          and (cast(?12 as text) is null or publications.post_id = ?12)
          and (cast(?13 as text) is null or posts.assignee_user_id = ?13)
          and (cast(?14 as text) is null or posts.campaign_id = ?14)
        order by
            publications.scheduled_at asc nulls last,
            publications.updated_at desc,
            publications.id
        limit ?10
    `)

    const calendarPage = queueStatement(true)
    const queuePage = queueStatement(false)
    const publicationSummaryCommonCtes = `
        with selected_tag_ids as (
            select selected_tag.value as tagId
            from ${jsonEachTextFromSql(sql.dialect, '?2', 'selected_tag')}
        ),
        matching_publications as materialized (
            select assignments.publication_id as publicationId
            from publication_tags as assignments
            inner join selected_tag_ids
                on selected_tag_ids.tagId = assignments.tag_id
            where assignments.project_id = ?1
            group by assignments.publication_id
            having count(distinct assignments.tag_id) = (select count(*) from selected_tag_ids)
        ),
        ${visibleChannelsCte}
    `
    const publicationDetailSelect = `
        select ${publicationColumns},
               posts.title as postTitle,
               posts.source_content as sourceContentJson,
               posts.assignee_user_id as assigneeUserId,
               posts.updated_at as postUpdatedAt,
               channels.name as channelName,
               channel_profiles.profile_id as channelProfileId,
               working_drafts.revision as draftRevision,
               working_drafts.review_state as draftReviewState,
               working_drafts.source_revision as draftSourceRevision,
               working_drafts.content_json as draftContentJson,
               working_drafts.updated_at as draftUpdatedAt,
               target_revisions.source_revision as targetSourceRevision,
               target_revisions.content_json as targetContentJson,
               coalesce((
                   select ${jsonGroupArrayTextSql(sql.dialect, 'ordered_tags.tagId')}
                   from (
                       select assignments.tag_id as tagId
                       from publication_tags as assignments
                       inner join project_tags as tags
                           on tags.project_id = assignments.project_id
                          and tags.id = assignments.tag_id
                       where assignments.project_id = publications.project_id
                         and assignments.publication_id = publications.id
                       order by tags.normalized_name, tags.id
                   ) as ordered_tags
               ), '[]') as tagIdsJson,
               cast((
                   select count(*)
                   from post_comments
                   where post_comments.project_id = publications.project_id
                     and post_comments.post_id = publications.post_id
                     and post_comments.resolved_at is null
                     and (post_comments.publication_id is null
                          or post_comments.publication_id = publications.id)
               ) as integer) as unresolvedCommentCount
    `
    const publicationDetailJoins = `
        from publications
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join project_channel_contexts as channels
            on channels.project_id = publications.project_id
           and channels.id = publications.channel_id
        inner join project_channel_profile_contexts as channel_profiles
            on channel_profiles.project_id = channels.project_id
           and channel_profiles.channel_id = channels.id
           and channel_profiles.id = channels.profile_version_id
        inner join publication_working_drafts as working_drafts
            on working_drafts.project_id = publications.project_id
           and working_drafts.publication_id = publications.id
        left join publication_target_revisions as target_revisions
            on target_revisions.project_id = publications.project_id
           and target_revisions.id = publications.target_revision_id
           and target_revisions.publication_id = publications.id
    `
    // Phase-one page fragments: ids only, under the same visibility joins as the
    // detail read (posts not trashed, channel and profile present, draft exists)
    // so both phases select the same publications in the same order.
    const publicationSummaryCommonSelect = `
        select publications.id
    `
    const publicationSummaryCommonJoins = `
        from publications
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join publication_working_drafts as working_drafts
            on working_drafts.project_id = publications.project_id
           and working_drafts.publication_id = publications.id
    `
    const publicationSummaryCommonFilter = `
        where publications.project_id = ?1
          and posts.deleted_at is null
          and ${visibleChannelPredicate}
          and (
              not exists (select 1 from selected_tag_ids)
              or exists (
                  select 1
                  from matching_publications
                  where matching_publications.publicationId = publications.id
              )
          )
    `
    const listPostPublicationSummariesStatement = sql.statement<
        PublicationSummaryRow & { readonly replaced: number },
        [projectId: string, postId: string]
    >(`
        ${publicationDetailSelect},
               case when exists (
                   select 1 from publication_moves
                   where project_id = publications.project_id
                     and source_publication_id = publications.id
               ) then 1 else 0 end as replaced
        ${publicationDetailJoins}
        where publications.project_id = ?1 and publications.post_id = ?2
          and posts.deleted_at is null
        order by publications.created_at, publications.id
    `)
    const listPublicationSummaryUpdatedDescStatement = sql.statement<
        { readonly id: string },
        [
            projectId: string,
            tagIdsJson: string,
            cursorUpdatedAt: number | null,
            cursorId: string | null,
            from: number | null,
            to: number | null,
            state: PublicationListState | null,
            limit: number,
            channelId: string | null,
            postId: string | null,
            assigneeUserId: string | null,
            campaignId: string | null,
        ]
    >(`
        ${publicationSummaryCommonCtes}
        ${publicationSummaryCommonSelect}
        ${publicationSummaryCommonJoins}
        ${publicationSummaryCommonFilter}
          and (
              cast(?3 as bigint) is null
              or ${lastActivityAtSql} < ?3
              or (
                  ${lastActivityAtSql} = ?3
                  and publications.id > ?4
              )
          )
          and (cast(?5 as bigint) is null or publications.scheduled_at >= ?5)
          and (cast(?6 as bigint) is null or publications.scheduled_at < ?6)
          and (cast(?7 as text) is null or publications.state = ?7)
          and (cast(?9 as text) is null or publications.channel_id = ?9)
          and (cast(?10 as text) is null or publications.post_id = ?10)
          and (cast(?11 as text) is null or posts.assignee_user_id = ?11)
          and (cast(?12 as text) is null or posts.campaign_id = ?12)
        order by ${lastActivityAtSql} desc,
                 publications.id
        limit ?8
    `)
    const listPublicationSummaryUpdatedAscStatement = sql.statement<
        { readonly id: string },
        [
            projectId: string,
            tagIdsJson: string,
            cursorUpdatedAt: number | null,
            cursorId: string | null,
            from: number | null,
            to: number | null,
            state: PublicationListState | null,
            limit: number,
            channelId: string | null,
            postId: string | null,
            assigneeUserId: string | null,
            campaignId: string | null,
        ]
    >(`
        ${publicationSummaryCommonCtes}
        ${publicationSummaryCommonSelect}
        ${publicationSummaryCommonJoins}
        ${publicationSummaryCommonFilter}
          and (
              cast(?3 as bigint) is null
              or ${lastActivityAtSql} > ?3
              or (
                  ${lastActivityAtSql} = ?3
                  and publications.id > ?4
              )
          )
          and (cast(?5 as bigint) is null or publications.scheduled_at >= ?5)
          and (cast(?6 as bigint) is null or publications.scheduled_at < ?6)
          and (cast(?7 as text) is null or publications.state = ?7)
          and (cast(?9 as text) is null or publications.channel_id = ?9)
          and (cast(?10 as text) is null or publications.post_id = ?10)
          and (cast(?11 as text) is null or posts.assignee_user_id = ?11)
          and (cast(?12 as text) is null or posts.campaign_id = ?12)
        order by ${lastActivityAtSql},
                 publications.id
        limit ?8
    `)
    const listPublicationSummaryCreatedDescStatement = sql.statement<
        { readonly id: string },
        [
            projectId: string,
            tagIdsJson: string,
            cursorCreatedAt: number | null,
            cursorId: string | null,
            from: number | null,
            to: number | null,
            state: PublicationListState | null,
            limit: number,
            channelId: string | null,
            postId: string | null,
            assigneeUserId: string | null,
            campaignId: string | null,
        ]
    >(`
        ${publicationSummaryCommonCtes}
        ${publicationSummaryCommonSelect}
        ${publicationSummaryCommonJoins}
        ${publicationSummaryCommonFilter}
          and (
              cast(?3 as bigint) is null
              or publications.created_at < ?3
              or (publications.created_at = ?3 and publications.id > ?4)
          )
          and (cast(?5 as bigint) is null or publications.scheduled_at >= ?5)
          and (cast(?6 as bigint) is null or publications.scheduled_at < ?6)
          and (cast(?7 as text) is null or publications.state = ?7)
          and (cast(?9 as text) is null or publications.channel_id = ?9)
          and (cast(?10 as text) is null or publications.post_id = ?10)
          and (cast(?11 as text) is null or posts.assignee_user_id = ?11)
          and (cast(?12 as text) is null or posts.campaign_id = ?12)
        order by publications.created_at desc, publications.id
        limit ?8
    `)
    const listPublicationSummaryCreatedAscStatement = sql.statement<
        { readonly id: string },
        [
            projectId: string,
            tagIdsJson: string,
            cursorCreatedAt: number | null,
            cursorId: string | null,
            from: number | null,
            to: number | null,
            state: PublicationListState | null,
            limit: number,
            channelId: string | null,
            postId: string | null,
            assigneeUserId: string | null,
            campaignId: string | null,
        ]
    >(`
        ${publicationSummaryCommonCtes}
        ${publicationSummaryCommonSelect}
        ${publicationSummaryCommonJoins}
        ${publicationSummaryCommonFilter}
          and (
              cast(?3 as bigint) is null
              or publications.created_at > ?3
              or (publications.created_at = ?3 and publications.id > ?4)
          )
          and (cast(?5 as bigint) is null or publications.scheduled_at >= ?5)
          and (cast(?6 as bigint) is null or publications.scheduled_at < ?6)
          and (cast(?7 as text) is null or publications.state = ?7)
          and (cast(?9 as text) is null or publications.channel_id = ?9)
          and (cast(?10 as text) is null or publications.post_id = ?10)
          and (cast(?11 as text) is null or posts.assignee_user_id = ?11)
          and (cast(?12 as text) is null or posts.campaign_id = ?12)
        order by publications.created_at, publications.id
        limit ?8
    `)
    const listPublicationSummaryScheduledAscStatement = sql.statement<
        { readonly id: string },
        [
            projectId: string,
            tagIdsJson: string,
            cursorBucket: number | null,
            cursorScheduledAt: number | null,
            cursorUpdatedAt: number | null,
            cursorId: string | null,
            from: number | null,
            to: number | null,
            state: PublicationListState | null,
            limit: number,
            channelId: string | null,
            postId: string | null,
            assigneeUserId: string | null,
            campaignId: string | null,
        ]
    >(`
        ${publicationSummaryCommonCtes}
        ${publicationSummaryCommonSelect}
        ${publicationSummaryCommonJoins}
        ${publicationSummaryCommonFilter}
          and (
              cast(?3 as bigint) is null
              or (
                  ?3 = 0
                  and (
                      publications.scheduled_at is null
                      or publications.scheduled_at > ?4
                      or (
                          publications.scheduled_at = ?4
                          and (
                              ${lastActivityAtSql} < ?5
                              or (
                                  ${lastActivityAtSql} = ?5
                                  and publications.id > ?6
                              )
                          )
                      )
                  )
              )
              or (
                  ?3 = 1
                  and publications.scheduled_at is null
                  and (
                      ${lastActivityAtSql} < ?5
                      or (
                          ${lastActivityAtSql} = ?5
                          and publications.id > ?6
                      )
                  )
              )
          )
          and (cast(?7 as bigint) is null or publications.scheduled_at >= ?7)
          and (cast(?8 as bigint) is null or publications.scheduled_at < ?8)
          and (cast(?9 as text) is null or publications.state = ?9)
          and (cast(?11 as text) is null or publications.channel_id = ?11)
          and (cast(?12 as text) is null or publications.post_id = ?12)
          and (cast(?13 as text) is null or posts.assignee_user_id = ?13)
          and (cast(?14 as text) is null or posts.campaign_id = ?14)
        order by case when publications.scheduled_at is null then 1 else 0 end,
                 publications.scheduled_at,
                 ${lastActivityAtSql} desc,
                 publications.id
        limit ?10
    `)
    const listPublicationSummaryScheduledDescStatement = sql.statement<
        { readonly id: string },
        [
            projectId: string,
            tagIdsJson: string,
            cursorBucket: number | null,
            cursorScheduledAt: number | null,
            cursorUpdatedAt: number | null,
            cursorId: string | null,
            from: number | null,
            to: number | null,
            state: PublicationListState | null,
            limit: number,
            channelId: string | null,
            postId: string | null,
            assigneeUserId: string | null,
            campaignId: string | null,
        ]
    >(`
        ${publicationSummaryCommonCtes}
        ${publicationSummaryCommonSelect}
        ${publicationSummaryCommonJoins}
        ${publicationSummaryCommonFilter}
          and (
              cast(?3 as bigint) is null
              or (
                  ?3 = 0
                  and (
                      publications.scheduled_at is null
                      or publications.scheduled_at < ?4
                      or (
                          publications.scheduled_at = ?4
                          and (
                              ${lastActivityAtSql} < ?5
                              or (
                                  ${lastActivityAtSql} = ?5
                                  and publications.id > ?6
                              )
                          )
                      )
                  )
              )
              or (
                  ?3 = 1
                  and publications.scheduled_at is null
                  and (
                      ${lastActivityAtSql} < ?5
                      or (
                          ${lastActivityAtSql} = ?5
                          and publications.id > ?6
                      )
                  )
              )
          )
          and (cast(?7 as bigint) is null or publications.scheduled_at >= ?7)
          and (cast(?8 as bigint) is null or publications.scheduled_at < ?8)
          and (cast(?9 as text) is null or publications.state = ?9)
          and (cast(?11 as text) is null or publications.channel_id = ?11)
          and (cast(?12 as text) is null or publications.post_id = ?12)
          and (cast(?13 as text) is null or posts.assignee_user_id = ?13)
          and (cast(?14 as text) is null or posts.campaign_id = ?14)
        order by case when publications.scheduled_at is null then 1 else 0 end,
                 publications.scheduled_at desc,
                 ${lastActivityAtSql} desc,
                 publications.id
        limit ?10
    `)
    // Phase two: detail rows for the ids phase one selected, in no particular
    // order; the caller restores phase-one order from the id list.
    // With IN (subquery), PostgreSQL can join all the project's drafts and
    // revisions before testing page membership. An array gives its index
    // scan the selected ids up front. SQLite already indexes the IN list.
    const pageIds = `select page_ids.value from ${jsonEachTextFromSql(sql.dialect, '?2', 'page_ids')}`
    const pageMembership =
        sql.dialect === 'postgres' ? `= any(array(${pageIds}))` : `in (${pageIds})`
    const publicationPageDetailStatement = sql.statement<
        PublicationSummaryRow,
        [projectId: string, publicationIdsJson: string]
    >(`
        ${publicationDetailSelect}
        ${publicationDetailJoins}
        where publications.project_id = ?1
          and posts.deleted_at is null
          and publications.id ${pageMembership}
    `)
    const listPublicationSummaryCountsStatement = sql.statement<
        PublicationSummaryCountsRow,
        [
            projectId: string,
            tagIdsJson: string,
            from: number | null,
            to: number | null,
            channelId: string | null,
            postId: string | null,
            assigneeUserId: string | null,
            campaignId: string | null,
            now: number,
        ]
    >(`
        with selected_tag_ids as (
            select selected_tag.value as tagId
            from ${jsonEachTextFromSql(sql.dialect, '?2', 'selected_tag')}
        ),
        matching_publications as materialized (
            select assignments.publication_id as publicationId
            from publication_tags as assignments
            inner join selected_tag_ids
                on selected_tag_ids.tagId = assignments.tag_id
            where assignments.project_id = ?1
            group by assignments.publication_id
            having count(distinct assignments.tag_id) = (select count(*) from selected_tag_ids)
        ),
        visible_publications as (
            select publications.id,
                   publications.post_id as postId,
                   publications.delivery_mode,
                   publications.scheduled_at,
                   publications.state,
                   publications.review_state,
                   publications.recurrence_paused_at
            from publications
            -- No join: every publication has a post, a channel and a working draft, and a join
            -- would look them all up for each row. The few posts left out are listed instead.
            where publications.project_id = ?1
              and publications.post_id not in (
                  select posts.id
                  from posts
                  where posts.project_id = ?1
                    and (posts.deleted_at is not null
                         or (cast(?7 as text) is not null
                             and coalesce(posts.assignee_user_id, '') <> ?7)
                         or (cast(?8 as text) is not null
                             and coalesce(posts.campaign_id, '') <> ?8))
              )
              and (
                  not exists (select 1 from selected_tag_ids)
                  or exists (
                      select 1
                      from matching_publications
                      where matching_publications.publicationId = publications.id
                  )
              )
              and (cast(?3 as bigint) is null or publications.scheduled_at >= ?3)
              and (cast(?4 as bigint) is null or publications.scheduled_at < ?4)
              and (cast(?5 as text) is null or publications.channel_id = ?5)
              and (cast(?6 as text) is null or publications.post_id = ?6)
        ),
        -- One group per post answers both questions, how many publications and how many posts,
        -- in a single pass: a count(distinct) per state sorted the whole set ten times.
        -- The casts keep the outer sums whole numbers: PostgreSQL adds bigints up into a numeric,
        -- which its driver hands over as text.
        post_counts as (
            select cast(count(*) as integer) as total,
                   cast(sum(case when delivery_mode = 'manual' then 1 else 0 end) as integer) as manual,
                   cast(sum(case when delivery_mode = 'automatic' then 1 else 0 end) as integer) as automatic,
                   cast(sum(case when state = 'scheduled' then 1 else 0 end) as integer) as scheduled,
                   cast(sum(case when state = 'scheduled'
                                 and delivery_mode = 'manual'
                                 and review_state = 'compatible'
                                 and recurrence_paused_at is null
                                 and scheduled_at <= ?9
                            then 1 else 0 end) as integer) as confirmation_pending,
                   cast(sum(case when state = 'planned' then 1 else 0 end) as integer) as planned,
                   cast(sum(case when state = 'draft' then 1 else 0 end) as integer) as draft,
                   cast(sum(case when state = 'published' then 1 else 0 end) as integer) as published,
                   cast(sum(case when state = 'cancelled' then 1 else 0 end) as integer) as cancelled
            from visible_publications
            group by postId
        )
        select coalesce(sum(total), 0) as total,
               coalesce(sum(manual), 0) as manual,
               coalesce(sum(automatic), 0) as automatic,
               coalesce(sum(scheduled), 0) as scheduled,
               coalesce(sum(confirmation_pending), 0) as confirmationPending,
               coalesce(sum(planned), 0) as planned,
               coalesce(sum(draft), 0) as draft,
               coalesce(sum(published), 0) as published,
               coalesce(sum(cancelled), 0) as cancelled,
               count(*) as postsTotal,
               coalesce(sum(case when total > cancelled then 1 else 0 end), 0) as postsActive,
               coalesce(sum(case when manual > 0 then 1 else 0 end), 0) as postsManual,
               coalesce(sum(case when automatic > 0 then 1 else 0 end), 0) as postsAutomatic,
               coalesce(sum(case when scheduled > 0 then 1 else 0 end), 0) as postsScheduled,
               coalesce(sum(case when confirmation_pending > 0 then 1 else 0 end), 0) as postsConfirmationPending,
               coalesce(sum(case when planned > 0 then 1 else 0 end), 0) as postsPlanned,
               coalesce(sum(case when draft > 0 then 1 else 0 end), 0) as postsDraft,
               coalesce(sum(case when published > 0 then 1 else 0 end), 0) as postsPublished,
               coalesce(sum(case when cancelled > 0 then 1 else 0 end), 0) as postsCancelled
        from post_counts
    `)

    const listPublicationCsvStatement = sql.statement<
        PublicationCsvRow,
        [
            projectId: string,
            state: PublicationState | null,
            channelId: string | null,
            from: number | null,
            to: number | null,
            limit: number,
        ]
    >(`
        select publications.id,
               publications.state,
               publications.scheduled_at as scheduledAt,
               publications.published_at as publishedAt,
               publications.external_url as externalUrl,
               channels.name as channelName,
               posts.title as postTitle,
               posts.source_content as sourceContentJson,
               working_drafts.content_json as draftContentJson,
               draft_profiles.profile_json as draftProfileJson,
               target_revisions.content_json as targetContentJson,
               target_profiles.profile_json as targetProfileJson,
               coalesce((
                   select ${jsonGroupArrayTextSql(sql.dialect, 'ordered_tags.name')}
                   from (
                       select tags.name as name
                       from publication_tags as assignments
                       inner join project_tags as tags
                           on tags.project_id = assignments.project_id
                          and tags.id = assignments.tag_id
                       where assignments.project_id = publications.project_id
                         and assignments.publication_id = publications.id
                       order by tags.normalized_name, tags.id
                   ) as ordered_tags
               ), '[]') as tagNamesJson
        from publications
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join project_channel_contexts as channels
            on channels.project_id = publications.project_id
           and channels.id = publications.channel_id
        left join publication_working_drafts as working_drafts
            on working_drafts.project_id = publications.project_id
           and working_drafts.publication_id = publications.id
        left join project_channel_profile_contexts as draft_profiles
            on draft_profiles.project_id = working_drafts.project_id
           and draft_profiles.id = working_drafts.profile_version_id
        left join publication_target_revisions as target_revisions
            on target_revisions.project_id = publications.project_id
           and target_revisions.publication_id = publications.id
           and target_revisions.id = publications.target_revision_id
        left join project_channel_profile_contexts as target_profiles
            on target_profiles.project_id = target_revisions.project_id
           and target_profiles.id = target_revisions.profile_version_id
        where publications.project_id = ?1
          and posts.deleted_at is null
          and (cast(?2 as text) is null or publications.state = ?2)
          and (cast(?3 as text) is null or publications.channel_id = ?3)
          and (
              cast(?4 as bigint) is null
              or coalesce(publications.scheduled_at, publications.published_at) >= ?4
          )
          and (
              cast(?5 as bigint) is null
              or coalesce(publications.scheduled_at, publications.published_at) < ?5
          )
        order by
            case
                when coalesce(publications.scheduled_at, publications.published_at) is null then 1
                else 0
            end,
            coalesce(publications.scheduled_at, publications.published_at),
            publications.id
        limit ?6
    `)

    const loadWorkingDraft = async (projectId: string, publicationId: string) =>
        await loadWorkingDraftStatement.get(projectId, publicationId)

    /**
     * The latest client review of each page's publications, in one read.
     *
     * The decisions live on the review links, which can be many per post, so the
     * newest decided link per publication is taken here and carried on the
     * summary. The ids come from the page, so the read stays bounded whatever the
     * project holds.
     */
    const listClientReviewStatement = sql.statement<
        {
            readonly publicationId: string
            readonly decision: PublicationReviewLinkDecision
            readonly reviewerName: string
            readonly comment: string | null
            readonly decidedAt: number
        },
        [projectId: string, publicationIdsJson: string]
    >(`
        select publication_id as publicationId,
               decision,
               reviewer_name as reviewerName,
               comment,
               decided_at as decidedAt
        from publication_approval_review_links
        where project_id = ?1
          and decision is not null
          and decided_at is not null
          and publication_id in (
              select client_review_ids.value
              from ${jsonEachTextFromSql(sql.dialect, '?2', 'client_review_ids')}
          )
        order by decided_at desc, id
    `)

    const listPublicationGifsStatement = sql.statement<
        {
            readonly publicationId: string
            readonly delivery: string
            readonly omittedReason: string | null
        },
        [publicationIdsJson: string]
    >(`
        select publication_id as "publicationId", delivery, omitted_reason as "omittedReason"
        from publication_gifs
        where publication_id in (
            select publication_gif_ids.value
            from ${jsonEachTextFromSql(sql.dialect, '?1', 'publication_gif_ids')}
        )
    `)

    const attachClientReviews = async <Summary extends PublicationSummary>(
        projectId: string,
        publications: readonly Summary[]
    ): Promise<Summary[]> => {
        if (publications.length === 0) return []
        const publicationIdsJson = JSON.stringify(publications.map(publication => publication.id))
        const reviews = new Map<string, PublicationClientReview>()
        for (const review of await listClientReviewStatement.all(projectId, publicationIdsJson)) {
            // Ordered newest first: the first row of a publication is its latest decision.
            if (reviews.has(review.publicationId)) continue
            reviews.set(review.publicationId, {
                decision: review.decision,
                reviewerName: review.reviewerName,
                comment: review.comment,
                decidedAt: review.decidedAt,
            })
        }
        // One more read for the whole page: how each channel received the post's GIF, so a
        // result can say that a channel published without it and why.
        const gifs = new Map<string, PublicationGifSummary>()
        for (const gif of await listPublicationGifsStatement.all(publicationIdsJson)) {
            gifs.set(gif.publicationId, {
                delivery: gif.delivery as PublicationGifSummary['delivery'],
                omittedReason: gif.omittedReason,
            })
        }
        return publications.map(publication => ({
            ...publication,
            clientReview: reviews.get(publication.id) ?? null,
            gif: gifs.get(publication.id) ?? null,
        }))
    }

    const listPublicationSummaryPage = async (
        projectId: string,
        subjectId: string,
        pageOptions: PublicationSummaryPageOptions = {}
    ): Promise<PublicationSummaryPage | null> => {
        return database.sql.transaction(async () => {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
            if ((await options.loadActor(normalizedProjectId, normalizedSubjectId)) === null)
                return null

            const limit = pageOptions.limit ?? 100
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 100) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'publication list limit must be between 1 and 100'
                )
            }

            const from = normalizeOptionalTimestamp(pageOptions.from, 'from')
            const to = normalizeOptionalTimestamp(pageOptions.to, 'to')
            if (from !== null && to !== null && to <= from) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'publication list range must have a to timestamp after from'
                )
            }

            const sort = pageOptions.sort ?? 'queue'
            const state = pageOptions.state ?? null
            const cursor = parsePublicationCursor(pageOptions.cursor)
            if (cursor !== null && cursor.sort !== sort) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'publication cursor does not match the requested sort'
                )
            }
            const normalizedFilter = createPublicationTagFilter(pageOptions.filter?.tagIds ?? [])
            const tagIdsJson = JSON.stringify(normalizedFilter.tagIds)
            const channelId = pageOptions.channelId ?? null
            const postId = pageOptions.postId ?? null
            const assigneeUserId = pageOptions.assigneeUserId ?? null
            const campaignId = pageOptions.campaignId ?? null
            let pageIdRows: { readonly id: string }[]
            if (sort === 'queue') {
                const queueCursor = cursor?.sort === 'queue' ? cursor : null
                const bounded = from !== null && to !== null
                const statement = bounded ? calendarPage : queuePage
                pageIdRows = await statement.all(
                    normalizedProjectId,
                    tagIdsJson,
                    queueCursor?.scheduledAt === null ? 1 : queueCursor === null ? null : 0,
                    queueCursor?.scheduledAt ?? null,
                    queueCursor?.updatedAt ?? null,
                    queueCursor?.id ?? null,
                    // Include ties at the cursor time. The cursor predicate above
                    // breaks them by update time and id.
                    bounded ? Math.max(from, queueCursor?.scheduledAt ?? from) : from,
                    to,
                    state,
                    limit + 1,
                    channelId,
                    postId,
                    assigneeUserId,
                    campaignId
                )
            } else if (sort === 'updated_desc') {
                const sortedCursor = cursor?.sort === sort ? cursor : null
                pageIdRows = await listPublicationSummaryUpdatedDescStatement.all(
                    normalizedProjectId,
                    tagIdsJson,
                    sortedCursor?.primary ?? null,
                    sortedCursor?.id ?? null,
                    from,
                    to,
                    state,
                    limit + 1,
                    channelId,
                    postId,
                    assigneeUserId,
                    campaignId
                )
            } else if (sort === 'updated_asc') {
                const sortedCursor = cursor?.sort === sort ? cursor : null
                pageIdRows = await listPublicationSummaryUpdatedAscStatement.all(
                    normalizedProjectId,
                    tagIdsJson,
                    sortedCursor?.primary ?? null,
                    sortedCursor?.id ?? null,
                    from,
                    to,
                    state,
                    limit + 1,
                    channelId,
                    postId,
                    assigneeUserId,
                    campaignId
                )
            } else if (sort === 'created_desc') {
                const sortedCursor = cursor?.sort === sort ? cursor : null
                pageIdRows = await listPublicationSummaryCreatedDescStatement.all(
                    normalizedProjectId,
                    tagIdsJson,
                    sortedCursor?.primary ?? null,
                    sortedCursor?.id ?? null,
                    from,
                    to,
                    state,
                    limit + 1,
                    channelId,
                    postId,
                    assigneeUserId,
                    campaignId
                )
            } else if (sort === 'created_asc') {
                const sortedCursor = cursor?.sort === sort ? cursor : null
                pageIdRows = await listPublicationSummaryCreatedAscStatement.all(
                    normalizedProjectId,
                    tagIdsJson,
                    sortedCursor?.primary ?? null,
                    sortedCursor?.id ?? null,
                    from,
                    to,
                    state,
                    limit + 1,
                    channelId,
                    postId,
                    assigneeUserId,
                    campaignId
                )
            } else if (sort === 'scheduled_asc') {
                const scheduledCursor = cursor?.sort === sort ? cursor : null
                pageIdRows = await listPublicationSummaryScheduledAscStatement.all(
                    normalizedProjectId,
                    tagIdsJson,
                    scheduledCursor === null ? null : scheduledCursor.bucket,
                    scheduledCursor?.scheduledAt ?? null,
                    scheduledCursor?.updatedAt ?? null,
                    scheduledCursor?.id ?? null,
                    from,
                    to,
                    state,
                    limit + 1,
                    channelId,
                    postId,
                    assigneeUserId,
                    campaignId
                )
            } else {
                const scheduledCursor = cursor?.sort === sort ? cursor : null
                pageIdRows = await listPublicationSummaryScheduledDescStatement.all(
                    normalizedProjectId,
                    tagIdsJson,
                    scheduledCursor === null ? null : scheduledCursor.bucket,
                    scheduledCursor?.scheduledAt ?? null,
                    scheduledCursor?.updatedAt ?? null,
                    scheduledCursor?.id ?? null,
                    from,
                    to,
                    state,
                    limit + 1,
                    channelId,
                    postId,
                    assigneeUserId,
                    campaignId
                )
            }
            // Phase two (see the phase-one statements above): detail rows for
            // the selected ids, restored to phase-one order. Both phases join
            // the same visibility relations, so the sets match by construction;
            // a mismatch means the phases diverged and is an internal error,
            // not a short page.
            const pageIds = pageIdRows.map(row => row.id)
            const detailRowsById = new Map(
                (pageIds.length === 0
                    ? []
                    : await publicationPageDetailStatement.all(
                          normalizedProjectId,
                          JSON.stringify(pageIds)
                      )
                ).map(row => [row.id, row] as const)
            )
            if (detailRowsById.size !== pageIds.length) {
                throw new Error(
                    `Publication page detail read returned ${detailRowsById.size} rows for ${pageIds.length} page ids in project ${normalizedProjectId}`
                )
            }
            const rows: PublicationSummaryRow[] = pageIds.flatMap(id => {
                const row = detailRowsById.get(id)
                return row === undefined ? [] : [row]
            })
            const includeSummary = pageOptions.includeSummary !== false
            const countsRow = includeSummary
                ? await listPublicationSummaryCountsStatement.get(
                      normalizedProjectId,
                      tagIdsJson,
                      from,
                      to,
                      channelId,
                      postId,
                      assigneeUserId,
                      campaignId,
                      options.now?.() ?? Date.now()
                  )
                : null
            if (includeSummary && countsRow === null) {
                throw new DomainInvariantError(
                    'invalid_input',
                    `Publication summary counts are unavailable for project ${normalizedProjectId}`
                )
            }
            const summary: PublicationSummaryCounts | null =
                countsRow === null
                    ? null
                    : {
                          total: countsRow.total,
                          manual: countsRow.manual,
                          automatic: countsRow.automatic,
                          scheduled: countsRow.scheduled,
                          confirmationPending: countsRow.confirmationPending,
                          planned: countsRow.planned,
                          draft: countsRow.draft,
                          published: countsRow.published,
                          cancelled: countsRow.cancelled,
                          posts: {
                              total: countsRow.postsTotal,
                              active: countsRow.postsActive,
                              manual: countsRow.postsManual,
                              automatic: countsRow.postsAutomatic,
                              scheduled: countsRow.postsScheduled,
                              confirmationPending: countsRow.postsConfirmationPending,
                              planned: countsRow.postsPlanned,
                              draft: countsRow.postsDraft,
                              published: countsRow.postsPublished,
                              cancelled: countsRow.postsCancelled,
                          },
                      }
            const hasMore = rows.length > limit
            const pageRows = rows.slice(0, limit)
            const lastRow = hasMore ? pageRows.at(-1) : undefined
            const publications = await attachClientReviews(
                normalizedProjectId,
                pageRows.map(toPublicationSummary)
            )
            const lastPublication = publications.at(-1)

            return {
                publications,
                nextCursor:
                    lastRow === undefined || lastPublication === undefined
                        ? null
                        : encodeNextPublicationCursor(sort, lastRow, lastPublication),
                summary,
            }
        }, 'deferred')
    }

    const listPublicationSummaries = async (
        projectId: string,
        subjectId: string,
        filter?: PublicationTagFilter
    ): Promise<PublicationSummary[] | null> => {
        return database.sql.transaction(async () => {
            const publications: PublicationSummary[] = []
            let cursor: string | null = null

            do {
                const page = await listPublicationSummaryPage(projectId, subjectId, {
                    cursor,
                    filter,
                })
                if (page === null) return null
                publications.push(...page.publications)
                cursor = page.nextCursor
            } while (cursor !== null)

            return publications
        }, 'deferred')
    }

    const listPublicationCsvExportRows = async (
        projectId: string,
        subjectId: string,
        exportOptions: PublicationCsvExportOptions = {}
    ): Promise<PublicationCsvExportRow[] | null> =>
        await database.sql.transaction(async () => {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
            if ((await options.loadActor(normalizedProjectId, normalizedSubjectId)) === null)
                return null

            const limit = exportOptions.limit ?? 1000
            if (!Number.isSafeInteger(limit) || limit < 1 || limit > 5000) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'publication export limit must be between 1 and 5000'
                )
            }
            const from = normalizeOptionalTimestamp(exportOptions.from, 'from')
            const to = normalizeOptionalTimestamp(exportOptions.to, 'to')
            if (from !== null && to !== null && to <= from) {
                throw new DomainInvariantError(
                    'invalid_input',
                    'publication export range must have a to timestamp after from'
                )
            }

            const rows = await listPublicationCsvStatement.all(
                normalizedProjectId,
                exportOptions.state ?? null,
                exportOptions.channelId ?? null,
                from,
                to,
                limit
            )
            return rows.map(row => ({
                id: row.id,
                channelName: row.channelName,
                state: row.state,
                scheduledAt: row.scheduledAt,
                publishedAt: row.publishedAt,
                title: row.postTitle,
                body: csvExportBody(row),
                tagNames: parseJsonStringArray(row.tagNamesJson, 'publication tag names'),
                platformUrl: row.externalUrl,
            }))
        }, 'deferred')

    /**
     * The publication state a preview renders, without asking who is looking.
     *
     * Editors read it through `getPublicationEditorState`, which proves the reader is a
     * member first. A shared review link renders the same state for one publication, so
     * the reviewer and the editor describe the same content.
     */
    const loadEditorState = async (
        projectId: string,
        publicationId: string
    ): Promise<PublicationEditorState | null> =>
        database.sql.transaction(async () => {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedPublicationId = requireNonBlank(publicationId, 'publicationId')
            const publicationRow = await options.loadPublication(
                normalizedProjectId,
                normalizedPublicationId
            )
            const draftRow = await loadWorkingDraft(normalizedProjectId, normalizedPublicationId)
            if (publicationRow === null || draftRow === null) return null

            const postRow = await loadPostStatement.get(normalizedProjectId, publicationRow.postId)
            const channelRow = await options.loadChannel(
                normalizedProjectId,
                publicationRow.channelId
            )
            const profileRow = await options.loadProfile(
                normalizedProjectId,
                draftRow.profileVersionId
            )
            if (
                postRow === null ||
                channelRow === null ||
                profileRow === null ||
                profileRow.channelId !== channelRow.id
            ) {
                throw new DomainInvariantError(
                    'invalid_input',
                    `Publication ${normalizedPublicationId} has incomplete editor state`
                )
            }

            const selectedTarget =
                publicationRow.targetRevisionId === null
                    ? null
                    : await loadTargetRevisionStatement.get(
                          normalizedProjectId,
                          publicationRow.targetRevisionId,
                          normalizedPublicationId
                      )
            if (publicationRow.targetRevisionId !== null && selectedTarget === null) {
                throw new DomainInvariantError(
                    'invalid_input',
                    `Publication ${normalizedPublicationId} points to a missing target revision`
                )
            }

            return {
                remoteEditContent:
                    publicationRow.state === 'published'
                        ? (
                              await createPublicationRemoteEditStore(database).readLatest(
                                  normalizedProjectId,
                                  normalizedPublicationId
                              )
                          )?.content
                        : undefined,
                threadMessages: await createPublicationThreadStore(database).listPublication(
                    normalizedProjectId,
                    normalizedPublicationId
                ),
                publication: toPublication(publicationRow),
                post: toPost(postRow),
                channel: toChannel(channelRow),
                profile: toProfileVersion(profileRow),
                draft: toWorkingDraft(draftRow),
                movement: await readPublicationMovement(
                    database,
                    toPublication(publicationRow),
                    (options.now ?? Date.now)()
                ),
                adoptionCount:
                    (
                        await sql
                            .statement<{ count: number }, [string, string]>(
                                'select count(*) as count from publication_draft_adoptions where project_id = ?1 and publication_id = ?2'
                            )
                            .get(normalizedProjectId, normalizedPublicationId)
                    )?.count ?? 0,
                selectedTargetProfile:
                    selectedTarget === null
                        ? null
                        : await (async () => {
                              const owned = await options.loadProfile(
                                  normalizedProjectId,
                                  selectedTarget.profileVersionId
                              )
                              if (owned === null)
                                  throw new DomainInvariantError(
                                      'invalid_input',
                                      'Selected target profile unavailable'
                                  )
                              return toProfileVersion(owned)
                          })(),
                selectedTarget: selectedTarget === null ? null : toTargetRevision(selectedTarget),
            }
        }, 'deferred')

    return {
        loadWorkingDraft,
        loadPublicationEditorState: loadEditorState,
        api: {
            async getPublicationWorkingDraft(
                projectId: string,
                publicationId: string,
                subjectId: string
            ): Promise<PublicationWorkingDraft | null> {
                return database.sql.transaction(async () => {
                    const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                    const normalizedPublicationId = requireNonBlank(publicationId, 'publicationId')
                    const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
                    if (
                        (await options.loadActor(normalizedProjectId, normalizedSubjectId)) === null
                    )
                        return null

                    const draft = await loadWorkingDraft(
                        normalizedProjectId,
                        normalizedPublicationId
                    )
                    return draft === null ? null : toWorkingDraft(draft)
                }, 'deferred')
            },

            async getPublicationEditorState(
                projectId: string,
                publicationId: string,
                subjectId: string
            ): Promise<PublicationEditorState | null> {
                return database.sql.transaction(async () => {
                    const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                    const normalizedPublicationId = requireNonBlank(publicationId, 'publicationId')
                    const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
                    if (
                        (await options.loadActor(normalizedProjectId, normalizedSubjectId)) === null
                    ) {
                        return null
                    }
                    return await loadEditorState(normalizedProjectId, normalizedPublicationId)
                }, 'deferred')
            },

            async listPostPublicationSummaries(projectId, postId, subjectId) {
                if ((await options.loadActor(projectId, subjectId)) === null) return null
                return await attachClientReviews(
                    projectId,
                    (await listPostPublicationSummariesStatement.all(projectId, postId)).map(
                        row => ({ ...toPublicationSummary(row), replaced: row.replaced === 1 })
                    )
                )
            },
            listPublicationSummaries,
            listPublicationSummaryPage,
            listPublicationCsvExportRows,
        },
    }
}

interface QueuePublicationCursor {
    readonly sort: 'queue'
    readonly scheduledAt: number | null
    readonly updatedAt: number
    readonly id: string
}

interface DatePublicationCursor {
    readonly sort: 'updated_desc' | 'updated_asc' | 'created_desc' | 'created_asc'
    readonly primary: number
    readonly id: string
}

interface ScheduledPublicationCursor {
    readonly sort: 'scheduled_desc' | 'scheduled_asc'
    readonly bucket: 0 | 1
    readonly scheduledAt: number | null
    readonly updatedAt: number
    readonly id: string
}

type PublicationCursor = QueuePublicationCursor | DatePublicationCursor | ScheduledPublicationCursor

const publicationCursorPrefix = 'publication-v1:'
const sortedPublicationCursorPrefix = 'publication-v2:'

function encodePublicationCursor(cursor: PublicationCursor): string {
    if (cursor.sort === 'queue') {
        return `${publicationCursorPrefix}${cursor.scheduledAt === null ? 'null' : cursor.scheduledAt}:${cursor.updatedAt}:${encodeURIComponent(cursor.id)}`
    }
    return `${sortedPublicationCursorPrefix}${encodeURIComponent(JSON.stringify(cursor))}`
}

function parsePublicationCursor(cursor: string | null | undefined): PublicationCursor | null {
    if (cursor === null || cursor === undefined) return null
    if (cursor.startsWith(publicationCursorPrefix)) {
        const parts = cursor.slice(publicationCursorPrefix.length).split(':')
        if (parts.length !== 3) {
            throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
        }

        const scheduledAt =
            parts[0] === 'null' ? null : parseCursorTimestamp(parts[0], 'publication cursor')
        const updatedAt = parseCursorTimestamp(parts[1], 'publication cursor')
        let id: string
        try {
            id = decodeURIComponent(parts[2] ?? '')
        } catch {
            throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
        }
        if (id.length === 0) {
            throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
        }

        const parsed: QueuePublicationCursor = { sort: 'queue', scheduledAt, updatedAt, id }
        if (encodePublicationCursor(parsed) !== cursor) {
            throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
        }
        return parsed
    }

    if (!cursor.startsWith(sortedPublicationCursorPrefix)) {
        throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
    }

    let parsedValue: unknown
    try {
        parsedValue = JSON.parse(
            decodeURIComponent(cursor.slice(sortedPublicationCursorPrefix.length))
        )
    } catch {
        throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
    }
    if (!isRecord(parsedValue) || !isPublicationListSort(parsedValue.sort)) {
        throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
    }

    let parsed: PublicationCursor | null = null
    if (
        parsedValue.sort === 'updated_desc' ||
        parsedValue.sort === 'updated_asc' ||
        parsedValue.sort === 'created_desc' ||
        parsedValue.sort === 'created_asc'
    ) {
        parsed = {
            sort: parsedValue.sort,
            primary: parseCursorValue(parsedValue.primary),
            id: parseCursorId(parsedValue.id),
        }
    } else if (parsedValue.sort === 'scheduled_desc' || parsedValue.sort === 'scheduled_asc') {
        const bucket = parsedValue.bucket
        if (bucket !== 0 && bucket !== 1) {
            throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
        }
        parsed = {
            sort: parsedValue.sort,
            bucket,
            scheduledAt:
                parsedValue.scheduledAt === null ? null : parseCursorValue(parsedValue.scheduledAt),
            updatedAt: parseCursorValue(parsedValue.updatedAt),
            id: parseCursorId(parsedValue.id),
        }
    }
    if (parsed === null || encodePublicationCursor(parsed) !== cursor) {
        throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
    }
    return parsed
}

function encodeNextPublicationCursor(
    sort: PublicationListSort,
    row: PublicationSummaryRow,
    publication: PublicationSummary
): string {
    if (sort === 'queue') {
        return encodePublicationCursor({
            sort,
            scheduledAt: row.scheduledAt,
            updatedAt: row.updatedAt,
            id: row.id,
        })
    }
    if (sort === 'updated_desc' || sort === 'updated_asc') {
        return encodePublicationCursor({ sort, primary: publication.lastEditedAt, id: row.id })
    }
    if (sort === 'created_desc' || sort === 'created_asc') {
        return encodePublicationCursor({ sort, primary: publication.createdAt, id: row.id })
    }
    return encodePublicationCursor({
        sort,
        bucket: row.scheduledAt === null ? 1 : 0,
        scheduledAt: row.scheduledAt,
        updatedAt: publication.lastEditedAt,
        id: row.id,
    })
}

function isRecord(value: unknown): value is Record<string, unknown> {
    return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function isPublicationListSort(value: unknown): value is PublicationListSort {
    return (
        value === 'queue' ||
        value === 'updated_desc' ||
        value === 'updated_asc' ||
        value === 'created_desc' ||
        value === 'created_asc' ||
        value === 'scheduled_desc' ||
        value === 'scheduled_asc'
    )
}

function parseCursorValue(value: unknown): number {
    if (typeof value !== 'number') {
        throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
    }
    return parseCursorTimestamp(`${value}`, 'publication cursor')
}

function parseCursorId(value: unknown): string {
    if (typeof value !== 'string' || value.length === 0) {
        throw new DomainInvariantError('invalid_input', 'publication cursor is invalid')
    }
    return value
}

function normalizeOptionalTimestamp(value: number | null | undefined, name: string): number | null {
    if (value === null || value === undefined) return null
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new DomainInvariantError('invalid_input', `${name} must be a non-negative timestamp`)
    }
    return value
}

function parseCursorTimestamp(value: string | undefined, label: string): number {
    const parsed = Number(value)
    if (!Number.isSafeInteger(parsed) || parsed < 0) {
        throw new DomainInvariantError('invalid_input', `${label} is invalid`)
    }
    return parsed
}
