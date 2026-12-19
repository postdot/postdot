import { createHash } from 'node:crypto'

import { DomainInvariantError, validateSourceContent, type SourceContent } from '@postdot/core'

import type { DatabaseHandle } from './client'

/**
 * Persistence for project feeds (RSS and Atom) and the draft posts they produce.
 *
 * A feed row is the whole polling state of one URL: the conditional-GET
 * validators, when it may be asked again, how many times it failed in a row and
 * the last error. The runtime reads `due`, so a paused feed, a disabled project
 * or a disabled installation costs no request at all.
 *
 * Items are deduplicated by guid and by link with a NOT NULL default on both
 * columns: `on conflict do nothing` then reports whether the row is new through
 * its change count. A new item, its draft post and the link between them land
 * in one transaction (`insertItemWithDraft`), so a failed draft can never leave
 * an item stored without one — the next poll retries the same item instead of
 * deduplicating past a lost draft. The inserted row is read back by its exact
 * id, which stays right when an item carries no guid at all. An item handed in
 * with no guid gets the fallback identity in `fallbackGuid` stored in that
 * column instead of `''`, so an item with neither guid nor link still
 * deduplicates on replay instead of slipping past both partial indexes.
 */

export interface FeedSettings {
    readonly enabled: boolean
    readonly updatedAt: number
}

export interface ProjectFeed {
    readonly id: string
    readonly projectId: string
    readonly url: string
    readonly title: string | null
    readonly createdByActorId: string
    readonly enabled: boolean
    readonly etag: string | null
    readonly lastModified: string | null
    readonly lastPolledAt: number | null
    readonly nextPollAt: number | null
    readonly consecutiveFailures: number
    readonly lastError: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

export interface FeedItem {
    readonly id: string
    readonly projectId: string
    readonly feedId: string
    readonly guid: string
    readonly link: string
    readonly title: string
    readonly summary: string | null
    readonly publishedAt: number | null
    readonly seenAt: number
    readonly postId: string | null
}

export interface NewFeedItem {
    readonly guid: string
    readonly link: string
    readonly title: string
    readonly summary: string | null
    readonly publishedAt: number | null
}

export interface CreateFeedInput {
    readonly id: string
    readonly projectId: string
    readonly url: string
    readonly title: string | null
    readonly createdByActorId: string
    readonly at: number
}

export interface UpdateFeedInput {
    readonly projectId: string
    readonly feedId: string
    readonly title?: string | null
    readonly enabled?: boolean
    readonly at: number
}

export interface RecordPollInput {
    readonly feedId: string
    readonly at: number
    readonly etag: string | null
    readonly lastModified: string | null
    readonly nextPollAt: number
    readonly error: string | null
    readonly failures: number
}

export interface InsertFeedItemWithDraftInput {
    readonly projectId: string
    readonly feedId: string
    readonly itemId: string
    readonly postId: string
    readonly actorId: string
    readonly item: NewFeedItem
    readonly draftTitle: string
    readonly draftText: string
    readonly seenAt: number
}

/** Rolls back the insert transaction when the item was already known. */
class DuplicateFeedItem extends Error {}

interface FeedRow {
    readonly id: string
    readonly project_id: string
    readonly url: string
    readonly title: string | null
    readonly created_by_actor_id: string
    readonly enabled: number
    readonly etag: string | null
    readonly last_modified: string | null
    readonly last_polled_at: number | null
    readonly next_poll_at: number | null
    readonly consecutive_failures: number
    readonly last_error: string | null
    readonly created_at: number
    readonly updated_at: number
}

interface ItemRow {
    readonly id: string
    readonly project_id: string
    readonly feed_id: string
    readonly guid: string
    readonly link: string
    readonly title: string
    readonly summary: string | null
    readonly published_at: number | null
    readonly seen_at: number
    readonly post_id: string | null
}

interface SettingsRow {
    readonly enabled: number
    readonly updated_at: number
}

function toFeed(row: FeedRow): ProjectFeed {
    return {
        id: row.id,
        projectId: row.project_id,
        url: row.url,
        title: row.title,
        createdByActorId: row.created_by_actor_id,
        enabled: row.enabled === 1,
        etag: row.etag,
        lastModified: row.last_modified,
        lastPolledAt: row.last_polled_at,
        nextPollAt: row.next_poll_at,
        consecutiveFailures: row.consecutive_failures,
        lastError: row.last_error,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
    }
}

function toItem(row: ItemRow): FeedItem {
    return {
        id: row.id,
        projectId: row.project_id,
        feedId: row.feed_id,
        guid: row.guid,
        link: row.link,
        title: row.title,
        summary: row.summary,
        publishedAt: row.published_at,
        seenAt: row.seen_at,
        postId: row.post_id,
    }
}

function toSettings(row: SettingsRow | null, at = 0): FeedSettings {
    if (row === null) return { enabled: false, updatedAt: at }
    return { enabled: row.enabled === 1, updatedAt: row.updated_at }
}

/**
 * Stable fallback identity for an item that carries no publisher guid, hashed
 * from its canonical fields: link, title, summary and the source date when
 * present. The poll time (`seenAt`) is deliberately absent, so replaying the
 * same payload lands on the same guid in this feed. The prefix namespaces the
 * value away from publisher identifiers, which are stored verbatim, so a guid that
 * happens to equal a link or a title can never be conflated with one of
 * these. The feed parser keeps this same recipe; the per-feed unique index on
 * guid is what scopes the identity to one feed, so the same content arriving
 * through another feed is stored there as its own item.
 */
function fallbackGuid(
    item: Pick<NewFeedItem, 'link' | 'title' | 'summary' | 'publishedAt'>
): string {
    const canonical = (value: string) => value.replace(/\s+/g, ' ').trim()
    const digest = createHash('sha256')
        .update(
            JSON.stringify([
                canonical(item.link),
                canonical(item.title),
                canonical(item.summary ?? ''),
                item.publishedAt,
            ])
        )
        .digest('hex')
    return `postdot-feed-fallback:v1:${digest}`
}

const feedColumns = `"id", "project_id", "url", "title", "created_by_actor_id",
    "enabled", "etag", "last_modified", "last_polled_at", "next_poll_at", "consecutive_failures",
    "last_error", "created_at", "updated_at"`

const itemColumns = `"id", "project_id", "feed_id", "guid", "link", "title", "summary",
    "published_at", "seen_at", "post_id"`

export function createFeedStore(database: DatabaseHandle) {
    const settings = database.sql.statement<SettingsRow>(
        'select "enabled", "updated_at" from "feed_settings" where "id" = \'installation\''
    )
    const projectSettings = database.sql.statement<SettingsRow>(
        'select "enabled", "updated_at" from "project_feed_settings" where "project_id" = ?1'
    )
    const listFeeds = database.sql.statement<FeedRow>(
        `select ${feedColumns} from "project_feeds" where "project_id" = ?1 order by "created_at" asc`
    )
    const getFeed = database.sql.statement<FeedRow>(
        `select ${feedColumns} from "project_feeds" where "project_id" = ?1 and "id" = ?2`
    )
    const insertFeed = database.sql.statement(
        `insert into "project_feeds" (${feedColumns}) values (?1, ?2, ?3, ?4, ?5, 1, null, null, null, null, 0, null, ?6, ?6)`
    )
    const updateFeedTitle = database.sql.statement(
        'update "project_feeds" set "title" = ?3, "enabled" = ?4, "updated_at" = ?5 where "project_id" = ?1 and "id" = ?2'
    )
    const deleteFeed = database.sql.statement(
        'delete from "project_feeds" where "project_id" = ?1 and "id" = ?2'
    )
    const dueFeeds = database.sql.statement<FeedRow>(
        `select f."id", f."project_id", f."url", f."title", f."created_by_actor_id",
            f."enabled", f."etag", f."last_modified", f."last_polled_at", f."next_poll_at",
            f."consecutive_failures", f."last_error", f."created_at", f."updated_at"
        from "project_feeds" f
        join "project_feed_settings" s on s."project_id" = f."project_id"
        join "feed_settings" i on i."id" = 'installation'
        where f."enabled" = 1 and s."enabled" = 1 and i."enabled" = 1
            and (f."next_poll_at" is null or f."next_poll_at" <= ?1)
        order by coalesce(f."next_poll_at", 0) asc
        limit ?2`
    )
    const recordPoll = database.sql.statement(
        `update "project_feeds" set "etag" = ?2, "last_modified" = ?3, "last_polled_at" = ?4,
            "next_poll_at" = ?5, "last_error" = ?6, "consecutive_failures" = ?7, "updated_at" = ?4
        where "id" = ?1`
    )
    const insertItem = database.sql.statement(
        `insert into "project_feed_items" (${itemColumns}) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10)
        on conflict do nothing`
    )
    const itemById = database.sql.statement<ItemRow>(
        `select ${itemColumns} from "project_feed_items" where "id" = ?1`
    )
    const itemsOfProject = database.sql.statement<ItemRow>(
        `select ${itemColumns} from "project_feed_items" where "project_id" = ?1 order by "seen_at" desc, "id" asc limit ?2`
    )
    const itemsOfFeed = database.sql.statement<ItemRow>(
        `select ${itemColumns} from "project_feed_items" where "project_id" = ?1 and "feed_id" = ?2 order by "seen_at" desc, "id" asc limit ?3`
    )
    const actorOfUser = database.sql.statement<{ readonly id: string }>(
        'select "id" from "actors" where "project_id" = ?1 and "subject_id" = ?2 limit 1'
    )
    const insertPost = database.sql.statement(
        `insert into "posts" ("id", "project_id", "title", "source_content", "source_revision", "created_by_actor_id", "created_at", "updated_at")
        values (?1, ?2, ?3, ?4, 1, ?5, ?6, ?6)`
    )

    return {
        readSettings(): Promise<FeedSettings> {
            return settings.get().then(row => toSettings(row))
        },
        async writeSettings(enabled: boolean, at: number): Promise<FeedSettings> {
            await database.sql
                .statement(
                    `insert into "feed_settings" ("id", "enabled", "updated_at") values ('installation', ?1, ?2)
                    on conflict ("id") do update set "enabled" = ?1, "updated_at" = ?2`
                )
                .run(enabled ? 1 : 0, at)
            return toSettings(await settings.get())
        },
        readProject(projectId: string): Promise<FeedSettings> {
            return projectSettings.get(projectId).then(row => toSettings(row))
        },
        async writeProject(projectId: string, enabled: boolean, at: number): Promise<FeedSettings> {
            await database.sql
                .statement(
                    `insert into "project_feed_settings" ("project_id", "enabled", "updated_at") values (?1, ?2, ?3)
                    on conflict ("project_id") do update set "enabled" = ?2, "updated_at" = ?3`
                )
                .run(projectId, enabled ? 1 : 0, at)
            return toSettings(await projectSettings.get(projectId))
        },
        /** The project actor of a person, which a feed records as its author. */
        async actorForUser(projectId: string, userId: string): Promise<string | null> {
            const row = await actorOfUser.get(projectId, userId)
            return row === null ? null : row.id
        },
        async list(projectId: string): Promise<ProjectFeed[]> {
            return (await listFeeds.all(projectId)).map(toFeed)
        },
        async get(projectId: string, feedId: string): Promise<ProjectFeed | null> {
            const row = await getFeed.get(projectId, feedId)
            return row === null ? null : toFeed(row)
        },
        async create(input: CreateFeedInput): Promise<ProjectFeed> {
            await insertFeed.run(
                input.id,
                input.projectId,
                input.url,
                input.title,
                input.createdByActorId,
                input.at
            )
            const row = await getFeed.get(input.projectId, input.id)
            if (row === null) throw new Error('feed row vanished after its insert')
            return toFeed(row)
        },
        async update(input: UpdateFeedInput): Promise<ProjectFeed | null> {
            const current = await getFeed.get(input.projectId, input.feedId)
            if (current === null) return null
            await updateFeedTitle.run(
                input.projectId,
                input.feedId,
                input.title === undefined ? current.title : input.title,
                input.enabled === undefined ? current.enabled : input.enabled ? 1 : 0,
                input.at
            )
            const row = await getFeed.get(input.projectId, input.feedId)
            return row === null ? null : toFeed(row)
        },
        async remove(projectId: string, feedId: string): Promise<boolean> {
            const result = await deleteFeed.run(projectId, feedId)
            return result.changes > 0
        },
        async due(at: number, limit: number): Promise<ProjectFeed[]> {
            return (await dueFeeds.all(at, limit)).map(toFeed)
        },
        async recordPoll(input: RecordPollInput): Promise<void> {
            await recordPoll.run(
                input.feedId,
                input.etag,
                input.lastModified,
                input.at,
                input.nextPollAt,
                input.error,
                input.failures
            )
        },
        /**
         * Stores one new feed item together with the draft it produces, in a
         * single transaction. The unique indexes on guid and link decide
         * whether the item is new, so replaying a feed is free and an item
         * that changed its guid but kept its link still lands once; a known
         * item returns `null` and writes no second draft. An item with no
         * publisher guid is stored under the fallback identity instead, which
         * is what makes an item with neither guid nor link deduplicate too.
         * When the draft
         * insert fails, the item insert rolls back with it, so the next poll
         * retries the item instead of deduplicating past a lost draft. The
         * draft is the canonical source content the composer validates, built
         * and checked here before anything is written.
         */
        async insertItemWithDraft(input: InsertFeedItemWithDraftInput): Promise<FeedItem | null> {
            const sourceContent: SourceContent = {
                headline: input.draftTitle,
                body: { text: input.draftText, format: 'plain_text' },
                media: [],
            }
            const validated = validateSourceContent(sourceContent)
            if (!validated.ok) {
                throw new DomainInvariantError(
                    'invalid_content',
                    `Feed draft is invalid: ${validated.issues.map(issue => issue.message).join('; ')}`
                )
            }
            const item = input.item
            // A publisher guid is stored verbatim. With none, the fallback
            // identity takes its place in the guid column, while the caller's
            // item and post ids stay exactly as given.
            const publisherGuid = item.guid.trim()
            const guid = publisherGuid === '' ? fallbackGuid(item) : publisherGuid
            try {
                return await database.sql.transaction(async () => {
                    const result = await insertItem.run(
                        input.itemId,
                        input.projectId,
                        input.feedId,
                        guid,
                        item.link,
                        item.title,
                        item.summary,
                        item.publishedAt,
                        input.seenAt,
                        input.postId
                    )
                    if (result.changes === 0) throw new DuplicateFeedItem()
                    await insertPost.run(
                        input.postId,
                        input.projectId,
                        input.draftTitle,
                        JSON.stringify(validated.value),
                        input.actorId,
                        input.seenAt
                    )
                    const row = await itemById.get(input.itemId)
                    if (row === null) throw new Error('feed item row vanished after its insert')
                    return toItem(row)
                })
            } catch (error) {
                if (error instanceof DuplicateFeedItem) return null
                throw error
            }
        },
        async listItems(input: {
            readonly projectId: string
            readonly feedId?: string
            readonly limit: number
        }): Promise<FeedItem[]> {
            const rows =
                input.feedId === undefined
                    ? await itemsOfProject.all(input.projectId, input.limit)
                    : await itemsOfFeed.all(input.projectId, input.feedId, input.limit)
            return rows.map(toItem)
        },
    }
}

export type FeedStore = ReturnType<typeof createFeedStore>
