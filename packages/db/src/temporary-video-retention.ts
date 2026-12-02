import { jsonContainsTextScalarSql } from './sql/dialect'
import type { SqlDatabase } from './sql/port'

/** Eligibility is read in the same transaction as the trash or purge claim. */
export function createTemporaryVideoRetention(sql: SqlDatabase) {
    type AssetKey = [projectId: string, assetId: string]
    const latestConfirmedUse = sql.statement<{ postId: string; publishedAt: number }, AssetKey>(`
        select p.post_id as postId, max(p.published_at) as publishedAt
        from youtube_upload_checkpoints receipt
        join jobs j on j.project_id = receipt.project_id and j.id = receipt.job_id
        join publications p on p.project_id = j.project_id and p.id = j.publication_id
        join publication_execution_revision_media m
          on m.project_id = receipt.project_id and m.execution_revision_id = receipt.execution_revision_id
        where receipt.project_id = ?1 and m.asset_id = ?2 and receipt.video_id is not null
          and p.state = 'published' and j.state = 'succeeded' and j.completed_at = p.published_at
          and p.external_id = receipt.video_id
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
        where draft.project_id = ?1 and p.post_id = ?3 and draft.updated_at > p.published_at
          and ${jsonContainsTextScalarSql(sql.dialect, 'draft.content_json', '?2')}
        limit 1
    `)
    const listCandidates = sql.statement<{ projectId: string; assetId: string }, []>(`
        select t.project_id as projectId, t.asset_id as assetId
        from temporary_video_retention t
        join media_assets a on a.project_id = t.project_id and a.id = t.asset_id
        where t.trashed_at is null and a.state = 'ready'
        order by t.project_id, t.asset_id
    `)
    const get = sql.statement<{ trashedAt: number | null }, AssetKey>(`
        select trashed_at as trashedAt from temporary_video_retention
        where project_id = ?1 and asset_id = ?2
    `)
    const enable = sql.statement<void, AssetKey>(`
        insert into temporary_video_retention (project_id, asset_id) values (?1, ?2)
        on conflict (project_id, asset_id) do nothing
    `)
    const keep = sql.statement<void, AssetKey>(`
        delete from temporary_video_retention where project_id = ?1 and asset_id = ?2
    `)
    const markTrashed = sql.statement<void, [...AssetKey, number]>(`
        update temporary_video_retention set trashed_at = ?3
        where project_id = ?1 and asset_id = ?2 and trashed_at is null
    `)

    return {
        listCandidates: () => listCandidates.all(),
        get: (...key: AssetKey) => get.get(...key),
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
