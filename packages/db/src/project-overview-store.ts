import type { DatabaseHandle } from './client'

export interface ProjectOverviewItem {
    readonly publicationId: string
    readonly postId: string
    readonly title: string | null
    readonly channelId: string
    readonly channelName: string
}

export interface ProjectOverviewSummary {
    readonly projectId: string
    readonly failedCount: number
    readonly uncertainCount: number
    readonly needsReviewCount: number
    readonly pendingApprovalsCount: number
    readonly reconnectChannelCount: number
    readonly publishedLast7DaysCount: number
    readonly nextScheduled: (ProjectOverviewItem & { readonly scheduledAt: number }) | null
    readonly lastPublished: (ProjectOverviewItem & { readonly publishedAt: number }) | null
}

export interface ProjectOverviewStore {
    /**
     * One bounded summary per given project. The caller passes only projects
     * the user may access; every query below is set-based over that list, so
     * the cost stays flat as the number of projects grows.
     */
    getSummaries(
        projectIds: readonly string[],
        now: number
    ): Promise<readonly ProjectOverviewSummary[]>
}

interface CountRow {
    readonly projectId: string
    readonly failed: number | bigint | string
    readonly uncertain: number | bigint | string
    readonly needsReview: number | bigint | string
}

interface SingleCountRow {
    readonly projectId: string
    readonly count: number | bigint | string
}

interface TimelineRow {
    readonly projectId: string
    readonly publicationId: string
    readonly postId: string
    readonly title: string | null
    readonly channelId: string
    readonly channelName: string
    readonly at: number | bigint | string
}

function emptySummary(projectId: string): ProjectOverviewSummary {
    return {
        projectId,
        failedCount: 0,
        uncertainCount: 0,
        needsReviewCount: 0,
        pendingApprovalsCount: 0,
        reconnectChannelCount: 0,
        publishedLast7DaysCount: 0,
        nextScheduled: null,
        lastPublished: null,
    }
}

/**
 * Aggregates behind the Studio all-projects home: what needs attention in
 * each project, the next scheduled publication, and the last published item.
 * Six grouped queries in total, never one query per project.
 */
export function createProjectOverviewStore(database: DatabaseHandle): ProjectOverviewStore {
    const { sql } = database

    return {
        async getSummaries(projectIds, now) {
            const unique = [...new Set(projectIds.filter(id => id.length > 0))]
            if (unique.length === 0) return []

            const placeholders = unique.map((_, index) => `?${index + 2}`).join(', ')
            const idPlaceholders = unique.map((_, index) => `?${index + 1}`).join(', ')

            const countRows = await sql
                .statement<CountRow, string[]>(
                    `select project_id as "projectId",
                            sum(case when state = 'failed' then 1 else 0 end) as failed,
                            sum(case when state = 'ambiguous' then 1 else 0 end) as uncertain,
                            sum(case when review_state = 'review_required'
                                      and state in ('draft', 'planned', 'scheduled', 'ready', 'publishing')
                                     then 1 else 0 end) as "needsReview"
                     from publications
                     where project_id in (${idPlaceholders})
                     group by project_id`
                )
                .all(...unique)

            const approvalRows = await sql
                .statement<SingleCountRow, string[]>(
                    `select project_id as "projectId", count(*) as count
                     from publication_approval_requests
                     where state = 'pending' and project_id in (${idPlaceholders})
                     group by project_id`
                )
                .all(...unique)

            const reconnectRows = await sql
                .statement<SingleCountRow, string[]>(
                    `select a.project_id as "projectId", count(distinct a.channel_id) as count
                     from project_channel_attachments a
                     join publishers pub
                       on pub.workspace_id = a.workspace_id and pub.channel_id = a.channel_id
                     join publisher_connections conn
                       on conn.workspace_id = pub.workspace_id and conn.publisher_id = pub.id
                     join publisher_credentials cred
                       on cred.workspace_id = conn.workspace_id and cred.id = conn.credential_id
                     where a.state = 'active'
                       and cred.state in ('reconnect_required', 'revoked')
                       and a.project_id in (${idPlaceholders})
                     group by a.project_id`
                )
                .all(...unique)

            const weekRows = await sql
                .statement<SingleCountRow, [number, ...string[]]>(
                    `select project_id as "projectId", count(*) as count
                     from publications
                     where state = 'published' and published_at is not null
                       and imported_at is null
                       and published_at >= ?1 and project_id in (${placeholders})
                     group by project_id`
                )
                .all(now - 7 * 86_400_000, ...unique)

            const nextRows = await sql
                .statement<TimelineRow, [number, ...string[]]>(
                    `select p.project_id as "projectId", p.id as "publicationId",
                            p.post_id as "postId", post.title,
                            p.channel_id as "channelId", c.name as "channelName",
                            p.scheduled_at as at
                     from (
                        select pr.id as project_id, pr.workspace_id,
                               (select min(p.id)
                                from publications p
                                where p.project_id = pr.id
                                  and p.state = 'scheduled'
                                  and p.scheduled_at = (
                                      select min(p2.scheduled_at)
                                      from publications p2
                                      where p2.project_id = pr.id
                                        and p2.state = 'scheduled'
                                        and p2.scheduled_at > ?1
                                  )) as publication_id
                        from projects pr
                        where pr.id in (${placeholders})
                     ) picked
                     join publications p
                       on p.project_id = picked.project_id and p.id = picked.publication_id
                     join posts post on post.project_id = p.project_id and post.id = p.post_id
                     join channels c
                       on c.workspace_id = picked.workspace_id and c.id = p.channel_id`
                )
                .all(now, ...unique)

            const lastRows = await sql
                .statement<TimelineRow, string[]>(
                    `select p.project_id as "projectId", p.id as "publicationId",
                            p.post_id as "postId", post.title,
                            p.channel_id as "channelId", c.name as "channelName",
                            p.published_at as at
                     from (
                        select pr.id as project_id, pr.workspace_id,
                               (select max(p.id)
                                from publications p
                                where p.project_id = pr.id
                                  and p.state = 'published'
                                  and p.published_at = (
                                      select max(p2.published_at)
                                      from publications p2
                                      where p2.project_id = pr.id
                                        and p2.state = 'published'
                                        and p2.published_at is not null
                                  )) as publication_id
                        from projects pr
                        where pr.id in (${idPlaceholders})
                     ) picked
                     join publications p
                       on p.project_id = picked.project_id and p.id = picked.publication_id
                     join posts post on post.project_id = p.project_id and post.id = p.post_id
                     join channels c
                       on c.workspace_id = picked.workspace_id and c.id = p.channel_id`
                )
                .all(...unique)

            const byProject = new Map(unique.map(projectId => [projectId, emptySummary(projectId)]))
            for (const row of countRows) {
                const summary = byProject.get(row.projectId)
                if (summary === undefined) continue
                byProject.set(row.projectId, {
                    ...summary,
                    failedCount: Number(row.failed),
                    uncertainCount: Number(row.uncertain),
                    needsReviewCount: Number(row.needsReview),
                })
            }
            for (const row of approvalRows) {
                const summary = byProject.get(row.projectId)
                if (summary !== undefined) {
                    byProject.set(row.projectId, {
                        ...summary,
                        pendingApprovalsCount: Number(row.count),
                    })
                }
            }
            for (const row of reconnectRows) {
                const summary = byProject.get(row.projectId)
                if (summary !== undefined) {
                    byProject.set(row.projectId, {
                        ...summary,
                        reconnectChannelCount: Number(row.count),
                    })
                }
            }
            for (const row of weekRows) {
                const summary = byProject.get(row.projectId)
                if (summary !== undefined) {
                    byProject.set(row.projectId, {
                        ...summary,
                        publishedLast7DaysCount: Number(row.count),
                    })
                }
            }
            for (const row of nextRows) {
                const summary = byProject.get(row.projectId)
                if (summary !== undefined) {
                    byProject.set(row.projectId, {
                        ...summary,
                        nextScheduled: {
                            publicationId: row.publicationId,
                            postId: row.postId,
                            title: row.title,
                            channelId: row.channelId,
                            channelName: row.channelName,
                            scheduledAt: Number(row.at),
                        },
                    })
                }
            }
            for (const row of lastRows) {
                const summary = byProject.get(row.projectId)
                if (summary !== undefined) {
                    byProject.set(row.projectId, {
                        ...summary,
                        lastPublished: {
                            publicationId: row.publicationId,
                            postId: row.postId,
                            title: row.title,
                            channelId: row.channelId,
                            channelName: row.channelName,
                            publishedAt: Number(row.at),
                        },
                    })
                }
            }
            return unique.map(projectId => byProject.get(projectId) ?? emptySummary(projectId))
        },
    }
}
