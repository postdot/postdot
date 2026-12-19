import type { ProjectArchiveCollection } from '@postdot/core'

import type { DatabaseHandle } from './client'

/**
 * Reading side of the project archive, and the small table behind the export job.
 *
 * Every collection is read in pages ordered by a stable key, so the archive is
 * written while it is read: a project with a hundred thousand rows costs one page
 * of memory, not the whole export. The SQL is written out per collection rather
 * than derived from a table name, so a new table never joins the archive by
 * accident and a secret-bearing table cannot be selected by mistake.
 */

interface CollectionPlan {
    /** Column the page cursor follows. */
    readonly key: string
    readonly sql: string
}

const collections: Readonly<Record<ProjectArchiveCollection, CollectionPlan | null>> = {
    // The project's own categories are shared with the workspace, so the project
    // document names its primary category and the collection stays out.
    categories: null,
    tags: {
        key: 'id',
        sql: 'select * from "project_tags" where "project_id" = ?1 and "id" > ?2 order by "id" limit ?3',
    },
    channelSets: {
        key: 'id',
        sql: 'select * from "project_channel_sets" where "project_id" = ?1 and "id" > ?2 order by "id" limit ?3',
    },
    signatures: {
        key: 'id',
        sql: 'select * from "project_signatures" where "project_id" = ?1 and "id" > ?2 order by "id" limit ?3',
    },
    // Channels are workspace-scoped and reachable only through what this project
    // published on, which is exactly the set an archive should carry.
    channels: {
        key: 'id',
        sql: `select * from "channels" where "id" in (select "channel_id" from "publications" where "project_id" = ?1)
            and "id" > ?2 order by "id" limit ?3`,
    },
    posts: {
        key: 'id',
        sql: 'select * from "posts" where "project_id" = ?1 and "id" > ?2 order by "id" limit ?3',
    },
    postTags: {
        key: 'post_id',
        sql: `select * from "post_tags" where "project_id" = ?1 and "post_id" > ?2
            order by "post_id", "tag_id" limit ?3`,
    },
    publications: {
        key: 'id',
        sql: 'select * from "publications" where "project_id" = ?1 and "id" > ?2 order by "id" limit ?3',
    },
    publicationTargets: {
        key: 'publication_id||id',
        sql: `select * from "publication_target_revisions" where "project_id" = ?1
            and "publication_id" || ':' || "id" > ?2
            order by "publication_id", "id" limit ?3`,
    },
    publicationTags: {
        key: 'publication_id||tag_id',
        sql: `select * from "publication_tags" where "project_id" = ?1
            and "publication_id" || ':' || "tag_id" > ?2
            order by "publication_id", "tag_id" limit ?3`,
    },
    publicationComments: {
        key: 'id',
        sql: 'select * from "publication_comment_replies" where "project_id" = ?1 and "id" > ?2 order by "id" limit ?3',
    },
    analytics: {
        key: 'id',
        sql: 'select * from "provider_analytics_observations" where "project_id" = ?1 and "id" > ?2 order by "id" limit ?3',
    },
    cadences: {
        key: 'channel_id',
        sql: `select * from "channel_cadence" where "channel_id" in (
                select "channel_id" from "publications" where "project_id" = ?1
            ) and "channel_id" > ?2 order by "channel_id" limit ?3`,
    },
    mediaAssets: {
        key: 'id',
        sql: 'select * from "media_assets" where "project_id" = ?1 and "id" > ?2 order by "id" limit ?3',
    },
    // Feeds arrive with their own lot; an installation without them writes no file.
    feeds: null,
    feedItems: null,
}

/** The cursor of a row depends on the collection: one column or a composite. */
function cursorOf(collection: ProjectArchiveCollection, row: Record<string, unknown>): string {
    switch (collection) {
        case 'publicationTargets':
            return `${String(row.publication_id)}:${String(row.id)}`
        case 'publicationTags':
            return `${String(row.publication_id)}:${String(row.tag_id)}`
        case 'cadences':
            return String(row.channel_id)
        case 'postTags':
            return String(row.post_id)
        default:
            return String(row.id)
    }
}

export interface ProjectExportRecord {
    readonly id: string
    readonly projectId: string
    readonly status: 'queued' | 'running' | 'ready' | 'failed'
    readonly token: string
    readonly mediaKey: string | null
    readonly bytes: number | null
    readonly error: string | null
    readonly createdAt: number
    readonly completedAt: number | null
    readonly expiresAt: number
}

interface ExportRow {
    readonly id: string
    readonly project_id: string
    readonly status: ProjectExportRecord['status']
    readonly token: string
    readonly media_key: string | null
    readonly bytes: number | null
    readonly error: string | null
    readonly created_at: number
    readonly completed_at: number | null
    readonly expires_at: number
}

function toExport(row: ExportRow): ProjectExportRecord {
    return {
        id: row.id,
        projectId: row.project_id,
        status: row.status,
        token: row.token,
        mediaKey: row.media_key,
        bytes: row.bytes === null ? null : Number(row.bytes),
        error: row.error,
        createdAt: Number(row.created_at),
        completedAt: row.completed_at === null ? null : Number(row.completed_at),
        expiresAt: Number(row.expires_at),
    }
}

const exportColumns =
    '"id", "project_id", "status", "token", "media_key", "bytes", "error", "created_at", "completed_at", "expires_at"'

export function createProjectArchiveStore(database: DatabaseHandle) {
    return {
        hasCollection(collection: ProjectArchiveCollection): boolean {
            return collections[collection] !== null
        },
        /** One page of a collection, ordered by its stable key. */
        async page(input: {
            readonly projectId: string
            readonly collection: ProjectArchiveCollection
            readonly after: string
            readonly limit: number
        }): Promise<Record<string, unknown>[]> {
            const plan = collections[input.collection]
            if (plan === null) return []
            return database.sql
                .statement<Record<string, unknown>>(plan.sql)
                .all(input.projectId, input.after, input.limit)
        },
        cursorOf,
        async projectDocument(projectId: string): Promise<Record<string, unknown> | null> {
            return database.sql
                .statement<Record<string, unknown>>(
                    `select p.*, c."name" as "category_name" from "projects" p
                    left join "project_categories" c on c."id" = p."primary_category_id"
                    where p."id" = ?1`
                )
                .get(projectId)
        },
        async request(input: {
            readonly id: string
            readonly projectId: string
            readonly requestedByUserId: string | null
            readonly token: string
            readonly createdAt: number
            readonly expiresAt: number
        }): Promise<ProjectExportRecord> {
            await database.sql
                .statement(
                    `insert into "project_exports" ("id", "project_id", "requested_by_user_id", "token", "created_at", "expires_at")
                    values (?1, ?2, ?3, ?4, ?5, ?6)`
                )
                .run(
                    input.id,
                    input.projectId,
                    input.requestedByUserId,
                    input.token,
                    input.createdAt,
                    input.expiresAt
                )
            const row = await database.sql
                .statement<ExportRow>(
                    `select ${exportColumns} from "project_exports" where "id" = ?1`
                )
                .get(input.id)
            if (row === null) throw new Error('export row vanished after its insert')
            return toExport(row)
        },
        async list(projectId: string, limit = 20): Promise<ProjectExportRecord[]> {
            const rows = await database.sql
                .statement<ExportRow>(
                    `select ${exportColumns} from "project_exports" where "project_id" = ?1
                    order by "created_at" desc limit ?2`
                )
                .all(projectId, limit)
            return rows.map(toExport)
        },
        async get(projectId: string, exportId: string): Promise<ProjectExportRecord | null> {
            const row = await database.sql
                .statement<ExportRow>(
                    `select ${exportColumns} from "project_exports" where "project_id" = ?1 and "id" = ?2`
                )
                .get(projectId, exportId)
            return row === null ? null : toExport(row)
        },
        async byToken(token: string): Promise<ProjectExportRecord | null> {
            const row = await database.sql
                .statement<ExportRow>(
                    `select ${exportColumns} from "project_exports" where "token" = ?1`
                )
                .get(token)
            return row === null ? null : toExport(row)
        },
        /** Requests a leader may pick up, oldest first. */
        async claimable(limit: number): Promise<ProjectExportRecord[]> {
            const rows = await database.sql
                .statement<ExportRow>(
                    `select ${exportColumns} from "project_exports" where "status" in ('queued', 'running')
                    order by "created_at" asc limit ?1`
                )
                .all(limit)
            return rows.map(toExport)
        },
        async markRunning(id: string, at: number): Promise<boolean> {
            const result = await database.sql
                .statement(
                    `update "project_exports" set "status" = 'running', "started_at" = ?2
                    where "id" = ?1 and "status" in ('queued', 'running')`
                )
                .run(id, at)
            return result.changes > 0
        },
        async markReady(input: {
            readonly id: string
            readonly mediaKey: string
            readonly bytes: number
            readonly at: number
        }): Promise<void> {
            await database.sql
                .statement(
                    `update "project_exports" set "status" = 'ready', "media_key" = ?2, "bytes" = ?3,
                    "completed_at" = ?4, "error" = null where "id" = ?1`
                )
                .run(input.id, input.mediaKey, input.bytes, input.at)
        },
        async markFailed(input: {
            readonly id: string
            readonly error: string
            readonly at: number
        }): Promise<void> {
            await database.sql
                .statement(
                    `update "project_exports" set "status" = 'failed', "error" = ?2, "completed_at" = ?3 where "id" = ?1`
                )
                .run(input.id, input.error.slice(0, 500), input.at)
        },
        /** A leader that died mid-build leaves a running row; it is rebuilt. */
        async requeueStale(before: number): Promise<number> {
            const result = await database.sql
                .statement(
                    `update "project_exports" set "status" = 'queued', "started_at" = null
                    where "status" = 'running' and coalesce("started_at", 0) < ?1`
                )
                .run(before)
            return result.changes
        },
    }
}

export type ProjectArchiveStore = ReturnType<typeof createProjectArchiveStore>
