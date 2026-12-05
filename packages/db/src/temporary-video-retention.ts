import { isValidTemporaryVideoRetentionDays } from './installation-media-settings-store'
import { jsonContainsTextScalarSql } from './sql/dialect'
import type { SqlDatabase } from './sql/port'

export type VideoRetentionPolicyMode = 'temporary' | 'keep'

/** Eligibility is read in the same transaction as the trash or purge claim. */
export function createTemporaryVideoRetention(sql: SqlDatabase) {
    type AssetKey = [projectId: string, assetId: string]
    const latestConfirmedUse = sql.statement<{ postId: string; publishedAt: number }, AssetKey>(`
        select p.post_id as postId, max(p.published_at) as publishedAt
        from jobs j
        join publications p on p.project_id = j.project_id and p.id = j.publication_id
        join publication_execution_revisions r
          on r.project_id = j.project_id and r.job_id = j.id and r.publication_id = p.id
        join publication_execution_revision_media m
          on m.project_id = r.project_id and m.execution_revision_id = r.id
        where j.project_id = ?1 and m.asset_id = ?2
          and p.state = 'published' and p.published_at is not null
          and j.state = 'succeeded' and j.completed_at = p.published_at
        group by p.post_id
    `)
    const postIsSettled = sql.statement<{ publishedAt: number }, [string, string]>(`
        select max(delivery.published_at) as publishedAt
        from publications delivery
        join posts post on post.project_id = delivery.project_id and post.id = delivery.post_id
        where delivery.project_id = ?1 and delivery.post_id = ?2 and post.deleted_at is null
        group by post.id, post.updated_at
        having count(*) = sum(case when delivery.state = 'published' and delivery.published_at is not null then 1 else 0 end)
           and post.updated_at <= max(delivery.published_at)
    `)
    const composerUses = sql.statement<{ found: number }, AssetKey>(`
        select 1 as found from publication_composer_drafts
        where project_id = ?1 and ${jsonContainsTextScalarSql(sql.dialect, 'content_json', '?2')}
        limit 1
    `)
    const newerDraftUses = sql.statement<{ found: number }, [string, string, string]>(`
        select 1 as found from publication_working_drafts draft
        join publications p on p.project_id = draft.project_id and p.id = draft.publication_id
        where draft.project_id = ?1 and p.post_id = ?3
          and draft.updated_at > coalesce((
              select max(r.created_at)
              from publication_execution_revisions r
              join jobs j on j.project_id = r.project_id and j.id = r.job_id
              where r.project_id = p.project_id and r.publication_id = p.id
                and j.publication_id = p.id and j.state = 'succeeded'
                and j.completed_at = p.published_at
          ), p.published_at)
          and ${jsonContainsTextScalarSql(sql.dialect, 'draft.content_json', '?2')}
        limit 1
    `)
    const listCandidates = sql.statement<{ projectId: string; assetId: string }, []>(`
        select a.project_id as projectId, a.id as assetId
        from media_assets a
        join projects p on p.id = a.project_id
        left join temporary_video_retention t
          on t.project_id = a.project_id and t.asset_id = a.id
        where a.state = 'ready'
          and exists (
              select 1 from media_representations r
              where r.project_id = a.project_id
                and r.asset_id = a.id
                and r.kind = 'original'
                and r.family = 'video'
                and r.state = 'ready'
          )
          and (
              (t.asset_id is not null and t.trashed_at is null and (t.policy is null or t.policy = 'temporary'))
              or (t.asset_id is null and p.video_retention_days is not null)
          )
        order by a.project_id, a.id
    `)
    const get = sql.statement<{ trashedAt: number | null; policy: string | null }, AssetKey>(`
        select trashed_at as trashedAt, policy from temporary_video_retention
        where project_id = ?1 and asset_id = ?2
    `)
    const getProjectDays = sql.statement<{ days: number | string | null }, [projectId: string]>(`
        select video_retention_days as days from projects where id = ?1
    `)
    const setProjectDays = sql.statement<void, [projectId: string, days: number | null]>(`
        update projects set video_retention_days = ?2 where id = ?1
    `)
    const enable = sql.statement<void, AssetKey>(`
        insert into temporary_video_retention (project_id, asset_id, policy, trashed_at)
        values (?1, ?2, 'temporary', null)
        on conflict (project_id, asset_id) do update set
            policy = 'temporary',
            trashed_at = null
    `)
    const keep = sql.statement<void, AssetKey>(`
        insert into temporary_video_retention (project_id, asset_id, policy, trashed_at)
        values (?1, ?2, 'keep', null)
        on conflict (project_id, asset_id) do update set
            policy = 'keep',
            trashed_at = null
    `)
    const markTrashed = sql.statement<void, [...AssetKey, number]>(`
        insert into temporary_video_retention (project_id, asset_id, policy, trashed_at)
        values (?1, ?2, 'temporary', ?3)
        on conflict (project_id, asset_id) do update set
            policy = 'temporary',
            trashed_at = ?3
        where temporary_video_retention.trashed_at is null
    `)

    return {
        listCandidates: () => listCandidates.all(),
        async get(
            projectId: string,
            assetId: string
        ): Promise<{ trashedAt: number | null; policy: VideoRetentionPolicyMode } | null> {
            const row = await get.get(projectId, assetId)
            if (!row) return null
            return {
                trashedAt: row.trashedAt,
                policy: row.policy === 'keep' ? 'keep' : 'temporary',
            }
        },
        async getProjectRetentionDays(projectId: string): Promise<number | null> {
            const row = await getProjectDays.get(projectId)
            return row?.days === null || row?.days === undefined ? null : Number(row.days)
        },
        async setProjectRetentionDays(
            projectId: string,
            days: number | null
        ): Promise<number | null> {
            if (days !== null && !isValidTemporaryVideoRetentionDays(days)) {
                throw new RangeError('Project video retention must be between 1 and 3650 days')
            }
            await setProjectDays.run(projectId, days)
            return days
        },
        enable: (...key: AssetKey) => enable.run(...key),
        keep: (...key: AssetKey) => keep.run(...key),
        markTrashed: (...input: [...AssetKey, number]) => markTrashed.run(...input),
        async expiry(
            projectId: string,
            assetId: string,
            intervalMs: number,
            hasOtherPostUse: (postId: string) => Promise<boolean>
        ): Promise<number | null> {
            const uses = await latestConfirmedUse.all(projectId, assetId)
            if (uses.length !== 1 || !uses[0]) return null
            const { postId } = uses[0]
            const settled = await postIsSettled.get(projectId, postId)
            if (!settled) return null
            if (await composerUses.get(projectId, assetId)) return null
            if (await newerDraftUses.get(projectId, assetId, postId)) return null
            if (await hasOtherPostUse(postId)) return null
            const expiry = settled.publishedAt + intervalMs
            return Number.isSafeInteger(expiry) ? expiry : null
        },
    }
}
