import {
    closeDatabase,
    closePostgresDatabase,
    createDatabase,
    createPostgresDatabase,
    type DatabaseHandle,
} from '../packages/db/src/client'
import { jsonGroupArrayTextSql, scalarMaxSql } from '../packages/db/src/sql/dialect'
import { PERF_NOW, PERF_PROJECT_ID, PERF_YEAR_MS } from './perf-seed'

/**
 * EXPLAINs faithful skeletons of the slowest statements measured by
 * perf-measure.ts: same joins, filters and ordering, built with the same
 * dialect helpers the stores use, with literal seed parameters. PostgreSQL
 * runs EXPLAIN (ANALYZE, BUFFERS); SQLite runs EXPLAIN QUERY PLAN.
 */

interface ExplainCase {
    readonly name: string
    readonly sql: string
    readonly params: readonly (string | number | null)[]
}

function cases(dialect: 'sqlite' | 'postgres'): ExplainCase[] {
    const monthStart = Date.UTC(2026, 10, 1)
    const lastActivity = scalarMaxSql(
        dialect,
        'publications.updated_at',
        'posts.updated_at',
        'working_drafts.updated_at'
    )
    const tagIdsJson = jsonGroupArrayTextSql(dialect, 'ordered_tags.tagId')
    const queueJoins = `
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
        where publications.project_id = ?1
          and posts.deleted_at is null`
    const tagSubquery = `
            coalesce((
                select ${tagIdsJson}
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
            ), '[]') as tagIdsJson`
    return [
        {
            name: 'queue-page (queue sort, first page)',
            sql: `
                select publications.id, publications.scheduled_at, publications.updated_at,
                       posts.title, channels.name as channelName, ${tagSubquery}
                ${queueJoins}
                order by case when publications.scheduled_at is null then 1 else 0 end,
                         publications.scheduled_at,
                         publications.updated_at desc,
                         publications.id
                limit 101`,
            params: [PERF_PROJECT_ID],
        },
        {
            name: 'queue-page (updated_desc sort)',
            sql: `
                select publications.id, publications.scheduled_at, publications.updated_at,
                       posts.title, channels.name as channelName, ${tagSubquery}
                ${queueJoins}
                order by ${lastActivity} desc, publications.id
                limit 101`,
            params: [PERF_PROJECT_ID],
        },
        {
            name: 'calendar-month page (queue sort + range)',
            sql: `
                select publications.id, publications.scheduled_at, publications.updated_at,
                       posts.title, channels.name as channelName, ${tagSubquery}
                ${queueJoins}
                  and publications.scheduled_at >= ?2
                  and publications.scheduled_at < ?3
                order by case when publications.scheduled_at is null then 1 else 0 end,
                         publications.scheduled_at,
                         publications.updated_at desc,
                         publications.id
                limit 101`,
            params: [PERF_PROJECT_ID, monthStart, monthStart + 30 * 86_400_000],
        },
        {
            name: 'queue counts',
            sql: `
                with visible_publications as (
                    select publications.id,
                           publications.post_id as postId,
                           publications.delivery_mode,
                           publications.scheduled_at,
                           publications.state
                    from publications
                    inner join posts
                        on posts.project_id = publications.project_id
                       and posts.id = publications.post_id
                    inner join project_channel_contexts as channels
                        on channels.project_id = publications.project_id
                       and channels.id = publications.channel_id
                    inner join publication_working_drafts as working_drafts
                        on working_drafts.project_id = publications.project_id
                       and working_drafts.publication_id = publications.id
                    where publications.project_id = ?1
                      and posts.deleted_at is null
                )
                select count(*) as total,
                       coalesce(sum(case when delivery_mode = 'manual' then 1 else 0 end), 0) as manual,
                       coalesce(sum(case when state = 'scheduled' then 1 else 0 end), 0) as scheduled,
                       count(distinct postId) as postsTotal,
                       count(distinct case when state <> 'cancelled' then postId end) as postsActive,
                       count(distinct case when delivery_mode = 'manual' then postId end) as postsManual,
                       count(distinct case when state = 'scheduled' then postId end) as postsScheduled,
                       count(distinct case when state = 'published' then postId end) as postsPublished
                from visible_publications`,
            params: [PERF_PROJECT_ID],
        },
        {
            name: 'tags list (post counts)',
            sql: `
                select tags.id, count(distinct carrying_posts.id) as postCount
                from project_tags as tags
                left join publication_tags as carrying_assignments
                    on carrying_assignments.project_id = tags.project_id
                   and carrying_assignments.tag_id = tags.id
                left join publications as carrying_publications
                    on carrying_publications.project_id = carrying_assignments.project_id
                   and carrying_publications.id = carrying_assignments.publication_id
                left join posts as carrying_posts
                    on carrying_posts.project_id = carrying_publications.project_id
                   and carrying_posts.id = carrying_publications.post_id
                   and carrying_posts.deleted_at is null
                where tags.project_id = ?1
                group by tags.id
                order by tags.normalized_name, tags.id`,
            params: [PERF_PROJECT_ID],
        },
        {
            name: 'analytics historical facts (365d)',
            sql: `
                select audit_events.id, audit_events.action, audit_events.created_at
                from audit_events
                left join publications
                    on publications.project_id = audit_events.project_id
                   and publications.id = audit_events.entity_id
                left join project_channel_contexts as channels
                    on channels.project_id = audit_events.project_id
                   and channels.id = publications.channel_id
                where audit_events.project_id = ?1
                  and audit_events.entity_type = 'publication'
                  and audit_events.created_at >= ?2
                  and audit_events.created_at < ?3
                order by audit_events.created_at, audit_events.sequence`,
            params: [PERF_PROJECT_ID, PERF_NOW - PERF_YEAR_MS, PERF_NOW],
        },
        {
            name: 'analytics inventory (exists per publication)',
            sql: `
                select publications.id,
                       case when exists (
                           select 1 from audit_events
                           where audit_events.project_id = publications.project_id
                             and audit_events.entity_type = 'publication'
                             and audit_events.entity_id = publications.id
                             and audit_events.action in ('publication.execution.succeeded', 'publication.execution.failed')
                       ) then 1 else 0 end as hasExecutionHistory
                from publications
                inner join posts
                    on posts.project_id = publications.project_id
                   and posts.id = publications.post_id
                inner join project_channel_contexts as channels
                    on channels.project_id = publications.project_id
                   and channels.id = publications.channel_id
                where publications.project_id = ?1
                  and posts.deleted_at is null`,
            params: [PERF_PROJECT_ID],
        },
        {
            name: 'inbox counts (exists per comment)',
            sql: `
                select count(*) as total,
                       coalesce(sum(case when exists (
                           select 1 from publication_comment_replies as sent
                           where sent.project_id = comments.project_id
                             and sent.publication_id = comments.publication_id
                             and sent.parent_uri = comments.comment_uri
                             and sent.state in ('pending', 'running', 'sent', 'ambiguous')
                       ) then 0 else 1 end), 0) as unrepliedCount
                from project_inbox_comments as comments
                inner join publications
                    on publications.project_id = comments.project_id
                   and publications.id = comments.publication_id
                inner join posts
                    on posts.project_id = publications.project_id
                   and posts.id = publications.post_id
                where comments.project_id = ?1
                  and posts.deleted_at is null`,
            params: [PERF_PROJECT_ID],
        },
    ]
}

function flagValue(args: readonly string[], name: string): string | undefined {
    const index = args.indexOf(name)
    return index === -1 ? undefined : args[index + 1]
}

if (import.meta.main) {
    const args = process.argv.slice(2)
    const sqlitePath = flagValue(args, '--sqlite')
    const postgresUrl = flagValue(args, '--postgres-url')
    if ((sqlitePath === undefined) === (postgresUrl === undefined)) {
        throw new Error('usage: perf-explain.ts (--sqlite <path> | --postgres-url <url>)')
    }
    const opened =
        sqlitePath !== undefined
            ? { kind: 'sqlite' as const, database: createDatabase(sqlitePath) }
            : { kind: 'postgres' as const, database: createPostgresDatabase(postgresUrl!) }
    const database: DatabaseHandle = opened.database
    try {
        const dialect = database.sql.dialect
        for (const testCase of cases(dialect)) {
            const prefix =
                dialect === 'postgres' ? 'explain (analyze, buffers) ' : 'explain query plan '
            const rows = await database.sql
                .statement<Record<string, unknown>>(prefix + testCase.sql)
                .all(...testCase.params)
            console.log(`\n=== ${testCase.name} [${dialect}] ===`)
            for (const row of rows) {
                const value =
                    dialect === 'postgres'
                        ? (row['QUERY PLAN'] ?? Object.values(row)[0])
                        : (row.detail ?? Object.values(row).at(-1))
                console.log(typeof value === 'string' ? value : JSON.stringify(value))
            }
        }
    } finally {
        if (opened.kind === 'sqlite') closeDatabase(opened.database)
        else await closePostgresDatabase(opened.database)
    }
}
