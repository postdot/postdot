import type { ProjectArchiveCollection } from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from './client'

/**
 * Reading side of the project archive, and the small table behind the export job.
 *
 * Every collection is read in pages ordered by a stable key, so the archive is
 * written while it is read: a project with a hundred thousand rows costs one page
 * of memory, not the whole export. The SQL is written out per collection rather
 * than derived from a table name, so a new table never joins the archive by
 * accident and a secret-bearing table cannot be selected by mistake.
 */

type CollectionPlan =
    | {
          readonly kind: 'single'
          /** Column the page cursor follows. */
          readonly key: string
          readonly sql: string
      }
    | {
          readonly kind: 'composite'
          /** Two-column tuple cursor so page boundaries match ORDER BY on every id shape. */
          readonly key: string
          readonly firstSql: string
          readonly nextSql: string
      }

/**
 * The exported columns of one collection, written out in full. An archive is a
 * portable, long-lived file: it names the record columns and leaves out the
 * operational ones — every claim token (`*_claim_token`, `claim_token`) and
 * the lease/effect timestamps that fence a running claim. New columns join an
 * archive only by being added here on purpose, never by `select *`.
 */
const quoted = (columns: readonly string[]): string => columns.map(name => `"${name}"`).join(', ')

function pagePlan(
    key: string,
    columns: readonly string[],
    from: string,
    scope: string,
    cursor: string,
    order: string
): CollectionPlan {
    return {
        kind: 'single',
        key,
        sql: `select ${quoted(columns)} from ${from} where ${scope} and ${cursor} > ?2 order by ${order} limit ?3`,
    }
}

function compositePagePlan(
    first: string,
    second: string,
    columns: readonly string[],
    from: string,
    scope: string
): CollectionPlan {
    const selected = quoted(columns)
    const order = `"${first}", "${second}"`
    return {
        kind: 'composite',
        key: `${first}||${second}`,
        firstSql: `select ${selected} from ${from} where ${scope} order by ${order} limit ?2`,
        nextSql: `select ${selected} from ${from} where ${scope} and ("${first}" > ?2 or ("${first}" = ?2 and "${second}" > ?3)) order by ${order} limit ?4`,
    }
}

/**
 * A sent file is kept as document parts; its archived words are the parts
 * joined in path order (padded suffixes sort in reading order). The marker
 * in the sources plan is exchanged for the dialect's joining aggregate.
 */
const sentFileTextSql = '__SENT_FILE_TEXT__'

function sentFileText(dialect: string): string {
    const where = `d."source_id" = "project_sources"."id"
               and "project_sources"."credential_id" is null
               and "project_sources"."media_asset_id" is null
               and "project_sources"."kind" = 'file'`
    return dialect === 'postgres'
        ? `(select string_agg(d."body", chr(10) order by d."path" asc) from "project_source_documents" d where ${where})`
        : `(select group_concat("body", char(10)) from (select d."body" from "project_source_documents" d where ${where} order by d."path" asc))`
}

const collections: Readonly<Record<ProjectArchiveCollection, CollectionPlan | null>> = {
    // The project's own categories are shared with the workspace, so the project
    // document names its primary category and the collection stays out.
    categories: null,
    tags: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'name',
            'normalized_name',
            'state',
            'archived_at',
            'created_at',
            'updated_at',
        ],
        '"project_tags"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
    channelSets: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'name',
            'channel_ids',
            'revision',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ],
        '"project_channel_sets"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
    signatures: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'text',
            'is_default',
            'revision',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ],
        '"project_signatures"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
    // The preview is drawn again by the next save, so the archive leaves it out.
    imageDesigns: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'name',
            'document_json',
            'is_template',
            'revision',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ],
        '"image_designs"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
    // Whether it is on belongs to this installation: visitors elsewhere have another address.
    linksPage: pagePlan(
        'project_id',
        [
            'project_id',
            'name',
            'content_json',
            'revision',
            'created_by',
            'updated_by',
            'created_at',
            'updated_at',
        ],
        '"links_pages"',
        '"project_id" = ?1',
        '"project_id"',
        '"project_id"'
    ),
    // Channels are workspace-scoped and reachable only through what this project
    // published on, which is exactly the set an archive should carry.
    channels: pagePlan(
        'id',
        [
            'id',
            'workspace_id',
            'name',
            'profile_version_id',
            'state',
            'archived_at',
            'revision',
            'created_at',
            'updated_at',
            'destination_revision',
            'destination_identity_json',
            'website_url',
            'image_url',
            'image_source',
            'execution_mode',
        ],
        '"channels"',
        '"id" in (select "channel_id" from "publications" where "project_id" = ?1)',
        '"id"',
        '"id"'
    ),
    posts: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'title',
            'source_content',
            'source_revision',
            'created_by_actor_id',
            'created_at',
            'updated_at',
            'deleted_at',
            'deleted_by_actor_id',
            'assignee_user_id',
        ],
        '"posts"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
    // The cursor is the (post_id, tag_id) pair: a page boundary can fall inside
    // one post's tag list, and a post_id-only cursor would skip the rest of it.
    postTags: compositePagePlan(
        'post_id',
        'tag_id',
        ['project_id', 'post_id', 'tag_id', 'created_at'],
        '"post_tags"',
        '"project_id" = ?1'
    ),
    publications: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'post_id',
            'channel_id',
            'target_revision_id',
            'delivery_mode',
            'review_state',
            'state',
            'scheduled_at',
            'published_at',
            'external_id',
            'external_url',
            'error_message',
            'created_by_actor_id',
            'scheduled_by_actor_id',
            'state_changed_by_actor_id',
            'published_by_actor_id',
            'last_assessed_profile_version_id',
            'profile_assessment_issues_json',
            'created_at',
            'updated_at',
            'confirmed_destination_revision',
            'remote_removal_state',
            'remote_removed_at',
            'remote_removed_by_actor_id',
            'remote_removal_error',
            'remote_removal_requires_reconnect',
            'remote_removal_requested_at',
            'remote_removal_requested_by_actor_id',
            'remote_removal_error_code',
            'remote_edit_revision',
            'remote_edit_content_json',
            'remote_pin_revision',
            'remote_pinned',
            'remote_like_revision',
            'remote_liked',
            'remote_repost_revision',
            'remote_reposted',
            'remote_repost_reference',
            'recurrence_interval_days',
            'recurrence_max_runs',
            'recurrence_run_count',
            'recurrence_active',
            'recurrence_anchor_at',
        ],
        '"publications"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
    publicationTargets: compositePagePlan(
        'publication_id',
        'id',
        [
            'id',
            'project_id',
            'publication_id',
            'sequence',
            'profile_version_id',
            'source_revision',
            'delivery_mode',
            'media_reference_count',
            'content_json',
            'content_hash',
            'profile_hash',
            'schema_hash',
            'validation_issues_json',
            'created_by_actor_id',
            'created_at',
        ],
        '"publication_target_revisions"',
        '"project_id" = ?1'
    ),
    publicationTags: compositePagePlan(
        'publication_id',
        'tag_id',
        ['project_id', 'publication_id', 'tag_id', 'created_at'],
        '"publication_tags"',
        '"project_id" = ?1'
    ),
    publicationComments: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'publication_id',
            'actor_id',
            'root_uri',
            'parent_uri',
            'text',
            'connection_id',
            'credential_id',
            'account_id',
            'record_key',
            'state',
            'attempts',
            'external_id',
            'external_url',
            'last_error',
            'created_at',
            'updated_at',
            'provider_id',
            'instance_origin',
        ],
        '"publication_comment_replies"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
    analytics: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'provider',
            'subject_type',
            'provider_subject_id',
            'provider_subject_label',
            'provider_content_revision_id',
            'postdot_entity_type',
            'postdot_entity_id',
            'metric_name',
            'value',
            'unit',
            'aggregation',
            'reporting_period_start',
            'reporting_period_end',
            'observed_at',
            'fetched_at',
            'availability',
            'freshness',
            'provenance',
        ],
        '"provider_analytics_observations"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
    cadences: pagePlan(
        'channel_id',
        [
            'channel_id',
            'revision',
            'time_zone',
            'daily_max',
            'weekly_max',
            'minimum_interval_ms',
            'last_effect_at',
            'updated_by_actor_id',
            'updated_at',
        ],
        '"channel_cadence"',
        `"channel_id" in (select "channel_id" from "publications" where "project_id" = ?1)`,
        '"channel_id"',
        '"channel_id"'
    ),
    mediaAssets: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'original_filename',
            'default_accessibility_text',
            'state',
            'archived_at',
            'deletion_requested_at',
            'deleted_at',
            'failure_code',
            'failure_message',
            'created_by_actor_id',
            'created_at',
            'updated_at',
            'deletion_restore_state',
            'deletion_restore_failure_code',
            'deletion_restore_failure_message',
            'editor_state',
            'generation_origin',
            'generation_model',
            'generation_prompt',
            'generated_at',
        ],
        '"media_assets"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
    // Feeds arrive with their own lot; an installation without them writes no file.
    feeds: null,
    feedItems: null,
    // Project export includes the sources, never their reading copies or credentials.
    // A source read through a connection is exported by name only, marked private:
    // its address and words belong to that connection. A note's words and a sent
    // file's words are the source itself, so they travel with it; a library file
    // travels by its media reference. Whether it is "ours" and whether its name was
    // given travel too, so the new project knows whose words it will read.
    sources: {
        kind: 'single',
        key: 'id',
        sql: `select "id", "project_id", "kind", "name",
            case when "credential_id" is not null then null else "address" end as "address",
            case when "credential_id" is not null then null else "media_asset_id" end as "media_asset_id",
            "auto_named", "ours_at",
            case when "credential_id" is not null then 1 else 0 end as "private",
            (select "body" from "project_source_documents"
             where "source_id" = "project_sources"."id"
               and "project_sources"."credential_id" is null
               and "path" = 'note.md') as "note_text",
            ${sentFileTextSql} as "file_text",
            "created_at", "updated_at"
            from "project_sources"
            where "project_id" = ?1 and "removed_at" is null and "id" > ?2
            order by "id" limit ?3`,
    },
    // Only the methods in use travel: a waiting, refused or removed method is the
    // exporting installation's working, not the project's voice. The bot that held
    // it and who decided stay behind with it.
    methods: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'key',
            'origin',
            'name',
            'serves',
            'lines',
            'state',
            'portraits',
            'trial',
            'revision',
            'created_at',
            'updated_at',
        ],
        '"project_methods"',
        `"project_id" = ?1 and "state" = 'kept'`,
        '"id"',
        '"id"'
    ),
    // The rule travels with the words it came from and the posts behind it.
    // The conversation it was said in and who keeps it stay behind: they belong to
    // the exporting installation. Its channels are named so that a rule meant for
    // one of them is never applied to all of them on import.
    guidelines: pagePlan(
        'id',
        [
            'id',
            'project_id',
            'topic',
            'statement',
            'channel_ids',
            'source',
            'basis',
            'origins',
            'revision',
            'created_at',
            'updated_at',
        ],
        '"project_guidelines"',
        '"project_id" = ?1',
        '"id"',
        '"id"'
    ),
}

/** The cursor of a row depends on the collection: one column or a composite. */
function cursorOf(collection: ProjectArchiveCollection, row: Record<string, unknown>): string {
    switch (collection) {
        case 'linksPage':
            return String(row.project_id)
        case 'publicationTargets':
            return JSON.stringify([String(row.publication_id), String(row.id)])
        case 'publicationTags':
            return JSON.stringify([String(row.publication_id), String(row.tag_id)])
        case 'cadences':
            return String(row.channel_id)
        case 'postTags':
            return JSON.stringify([String(row.post_id), String(row.tag_id)])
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
            if (plan.kind === 'single') {
                const sql =
                    input.collection === 'sources'
                        ? plan.sql.replace(sentFileTextSql, sentFileText(database.sql.dialect))
                        : plan.sql
                return database.sql
                    .statement<Record<string, unknown>>(sql)
                    .all(input.projectId, input.after, input.limit)
            }
            if (input.after === '') {
                return database.sql
                    .statement<Record<string, unknown>>(plan.firstSql)
                    .all(input.projectId, input.limit)
            }
            const [first, second] = JSON.parse(input.after) as [string, string]
            return database.sql
                .statement<Record<string, unknown>>(plan.nextSql)
                .all(input.projectId, first, second, input.limit)
        },
        cursorOf,
        async projectDocument(projectId: string): Promise<Record<string, unknown> | null> {
            return database.sql
                .statement<Record<string, unknown>>(
                    `select p."id", p."name", p."time_zone", p."workspace_id", p."primary_category_id",
                        p."created_at", p."updated_at", p."editors_remove_published_posts",
                        p."video_retention_days", p."client_id", p."website_url", p."image_url", p."image_source",
                        c."name" as "category_name"
                    from "projects" p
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
        /**
         * Requests a leader may pick up, oldest first: queued rows, plus running
         * rows whose lease has lapsed. A live lease is never listed, however long
         * the build has been running, because the heartbeat keeps renewing it.
         */
        async claimable(limit: number, at: number): Promise<ProjectExportRecord[]> {
            const rows = await database.sql
                .statement<ExportRow>(
                    `select ${exportColumns} from "project_exports"
                    where "status" = 'queued'
                    or ("status" = 'running' and ("lease_expires_at" is null or "lease_expires_at" <= ?2))
                    order by "created_at" asc limit ?1`
                )
                .all(limit, at)
            return rows.map(toExport)
        },
        /**
         * Takes the lease for one attempt and records its unique object key for
         * cleanup in the same transaction, so a build that dies mid-write leaves
         * a partial object queued for deletion rather than orphaned. Only a
         * queued row or a lapsed lease can be taken; a live lease stays with the
         * attempt that holds it.
         */
        async claim(input: {
            readonly id: string
            readonly claimToken: string
            readonly attemptKey: string
            readonly at: number
            readonly leaseExpiresAt: number
        }): Promise<boolean> {
            const claim = defineTransaction(
                database,
                async (input: {
                    readonly id: string
                    readonly claimToken: string
                    readonly attemptKey: string
                    readonly at: number
                    readonly leaseExpiresAt: number
                }) => {
                    const result = await database.sql
                        .statement(
                            `update "project_exports"
                            set "status" = 'running', "started_at" = ?2, "claim_token" = ?3,
                                "lease_expires_at" = ?4, "error" = null
                            where "id" = ?1
                            and ("status" = 'queued'
                                or ("status" = 'running'
                                    and ("lease_expires_at" is null or "lease_expires_at" <= ?2)))`
                        )
                        .run(input.id, input.at, input.claimToken, input.leaseExpiresAt)
                    if (result.changes === 0) return false
                    await database.sql
                        .statement(
                            `insert into "project_export_cleanups"
                                ("object_key", "export_id", "attempts", "created_at", "updated_at")
                             values (?1, ?2, 0, ?3, ?3) on conflict do nothing`
                        )
                        .run(input.attemptKey, input.id, input.at)
                    return true
                }
            )
            return claim.immediate(input)
        },
        /**
         * Renews a live lease. A lapsed lease cannot be revived by heartbeat: it
         * becomes reclaimable instead, and the attempt holding it loses the
         * right to finish the row as soon as another claim replaces its token.
         */
        async heartbeat(input: {
            readonly id: string
            readonly claimToken: string
            readonly at: number
            readonly leaseExpiresAt: number
        }): Promise<boolean> {
            const result = await database.sql
                .statement(
                    `update "project_exports" set "lease_expires_at" = ?2
                    where "id" = ?1 and "status" = 'running' and "claim_token" = ?3
                    and "lease_expires_at" is not null and "lease_expires_at" > ?4`
                )
                .run(input.id, input.leaseExpiresAt, input.claimToken, input.at)
            return result.changes > 0
        },
        /**
         * Fenced completion: only the attempt holding the claim token can mark
         * the row ready, and the same transaction drops its cleanup record and
         * starts the download window at `at`. A superseded attempt changes
         * nothing, so it can never overwrite the archive that replaced it.
         */
        async markReady(input: {
            readonly id: string
            readonly claimToken: string
            readonly mediaKey: string
            readonly bytes: number
            readonly at: number
            readonly expiresAt: number
        }): Promise<boolean> {
            const complete = defineTransaction(
                database,
                async (input: {
                    readonly id: string
                    readonly claimToken: string
                    readonly mediaKey: string
                    readonly bytes: number
                    readonly at: number
                    readonly expiresAt: number
                }) => {
                    const result = await database.sql
                        .statement(
                            `update "project_exports"
                            set "status" = 'ready', "media_key" = ?2, "bytes" = ?3,
                                "completed_at" = ?4, "expires_at" = ?5, "error" = null,
                                "claim_token" = null, "lease_expires_at" = null
                            where "id" = ?1 and "status" = 'running' and "claim_token" = ?6`
                        )
                        .run(
                            input.id,
                            input.mediaKey,
                            input.bytes,
                            input.at,
                            input.expiresAt,
                            input.claimToken
                        )
                    if (result.changes === 0) return false
                    await database.sql
                        .statement(`delete from "project_export_cleanups" where "object_key" = ?1`)
                        .run(input.mediaKey)
                    return true
                }
            )
            return complete.immediate(input)
        },
        /**
         * Fenced failure, like {@link markReady}: a superseded attempt cannot
         * fail a row its replacement now owns. The attempt's cleanup record
         * stays queued, so its partial object is deleted by the sweep.
         */
        async markFailed(input: {
            readonly id: string
            readonly claimToken: string
            readonly error: string
            readonly at: number
        }): Promise<boolean> {
            const result = await database.sql
                .statement(
                    `update "project_exports"
                    set "status" = 'failed', "error" = ?2, "completed_at" = ?3,
                        "claim_token" = null, "lease_expires_at" = null
                    where "id" = ?1 and "status" = 'running' and "claim_token" = ?4`
                )
                .run(input.id, input.error.slice(0, 500), input.at, input.claimToken)
            return result.changes > 0
        },
        /**
         * Queues the objects of archives whose link window has closed. The row
         * keeps naming its key until the sweep has deleted the object and
         * cleared the key, so a failed deletion is retried on the next pass.
         */
        async enqueueExpiredCleanups(input: {
            readonly at: number
            readonly limit: number
        }): Promise<void> {
            await database.sql
                .statement(
                    `insert into "project_export_cleanups"
                        ("object_key", "export_id", "attempts", "created_at", "updated_at")
                     select "media_key", "id", 0, ?1, ?1 from "project_exports"
                     where "status" = 'ready' and "expires_at" <= ?1 and "media_key" is not null
                     order by "expires_at" asc limit ?2
                     on conflict do nothing`
                )
                .run(input.at, input.limit)
        },
        /**
         * Cleanup records whose object may be deleted now: everything except a
         * live attempt's in-flight object and a ready archive whose window is
         * still open. Oldest-updated first, so a record whose deletion keeps
         * failing cannot starve the rest of the queue.
         */
        async pendingCleanups(input: {
            readonly at: number
            readonly limit: number
        }): Promise<readonly { readonly objectKey: string; readonly exportId: string }[]> {
            const rows = await database.sql
                .statement<{ readonly objectKey: string; readonly exportId: string }>(
                    `select c."object_key" as "objectKey", c."export_id" as "exportId"
                    from "project_export_cleanups" c
                    join "project_exports" e on e."id" = c."export_id"
                    where not (e."status" = 'running' and e."lease_expires_at" is not null
                        and e."lease_expires_at" > ?1)
                    and not (e."status" = 'ready' and e."media_key" = c."object_key"
                        and e."expires_at" > ?1)
                    order by c."updated_at" asc, c."object_key" asc limit ?2`
                )
                .all(input.at, input.limit)
            return rows
        },
        /**
         * Drops a cleanup record after its object was deleted, clearing the
         * export's media key in the same transaction when the deleted object
         * was an expired ready archive. Another attempt's key is untouched.
         */
        async completeCleanup(input: {
            readonly objectKey: string
            readonly at: number
        }): Promise<void> {
            const complete = defineTransaction(
                database,
                async (input: { readonly objectKey: string; readonly at: number }) => {
                    const row = await database.sql
                        .statement<{ readonly export_id: string }>(
                            `select "export_id" from "project_export_cleanups" where "object_key" = ?1`
                        )
                        .get(input.objectKey)
                    await database.sql
                        .statement(`delete from "project_export_cleanups" where "object_key" = ?1`)
                        .run(input.objectKey)
                    if (row !== null)
                        await database.sql
                            .statement(
                                `update "project_exports" set "media_key" = null
                                where "id" = ?1 and "media_key" = ?2 and "status" = 'ready'
                                and "expires_at" <= ?3`
                            )
                            .run(row.export_id, input.objectKey, input.at)
                }
            )
            await complete.immediate(input)
        },
        /** Counts a failed deletion and moves the record behind the rest. */
        async failCleanup(input: {
            readonly objectKey: string
            readonly at: number
        }): Promise<void> {
            await database.sql
                .statement(
                    `update "project_export_cleanups"
                    set "attempts" = "attempts" + 1, "updated_at" = ?2 where "object_key" = ?1`
                )
                .run(input.objectKey, input.at)
        },
    }
}

export type ProjectArchiveStore = ReturnType<typeof createProjectArchiveStore>
