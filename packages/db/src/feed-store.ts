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
 * its change count, which is how the runtime knows to create a draft.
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
    readonly channelSetId: string | null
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
    readonly channelSetId: string | null
    readonly createdByActorId: string
    readonly at: number
}

export interface UpdateFeedInput {
    readonly projectId: string
    readonly feedId: string
    readonly title?: string | null
    readonly channelSetId?: string | null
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

export interface CreateDraftPostInput {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly title: string
    readonly text: string
    readonly at: number
}

interface FeedRow {
    readonly id: string
    readonly project_id: string
    readonly url: string
    readonly title: string | null
    readonly channel_set_id: string | null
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
        channelSetId: row.channel_set_id,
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

const feedColumns = `"id", "project_id", "url", "title", "channel_set_id", "created_by_actor_id",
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
        `insert into "project_feeds" (${feedColumns}) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, null, null, null, null, 0, null, ?8, ?8)`
    )
    const updateFeedTitle = database.sql.statement(
        'update "project_feeds" set "title" = ?3, "channel_set_id" = ?4, "enabled" = ?5, "updated_at" = ?6 where "project_id" = ?1 and "id" = ?2'
    )
    const deleteFeed = database.sql.statement(
        'delete from "project_feeds" where "project_id" = ?1 and "id" = ?2'
    )
    const dueFeeds = database.sql.statement<FeedRow>(
        `select f."id", f."project_id", f."url", f."title", f."channel_set_id", f."created_by_actor_id",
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
        `insert into "project_feed_items" (${itemColumns}) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, null)
        on conflict do nothing`
    )
    const itemByGuid = database.sql.statement<ItemRow>(
        `select ${itemColumns} from "project_feed_items" where "feed_id" = ?1 and "guid" = ?2`
    )
    const attachPost = database.sql.statement(
        'update "project_feed_items" set "post_id" = ?2 where "id" = ?1'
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
                input.channelSetId,
                input.createdByActorId,
                1,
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
                input.channelSetId === undefined ? current.channel_set_id : input.channelSetId,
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
         * Inserts the items the feed did not have yet. The unique indexes on
         * guid and link decide, so replaying a feed is free and an item that
         * changed its guid but kept its link still lands once.
         */
        async insertItems(input: {
            readonly projectId: string
            readonly feedId: string
            readonly items: readonly NewFeedItem[]
            readonly seenAt: number
            readonly idFor: (item: NewFeedItem, index: number) => string
        }): Promise<FeedItem[]> {
            const inserted: FeedItem[] = []
            for (const [index, item] of input.items.entries()) {
                const result = await insertItem.run(
                    input.idFor(item, index),
                    input.projectId,
                    input.feedId,
                    item.guid,
                    item.link,
                    item.title,
                    item.summary,
                    item.publishedAt,
                    input.seenAt
                )
                if (result.changes === 0) continue
                const row = await itemByGuid.get(input.feedId, item.guid)
                if (row !== null) inserted.push(toItem(row))
            }
            return inserted
        },
        async attachPost(itemId: string, postId: string): Promise<void> {
            await attachPost.run(itemId, postId)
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
        /**
         * A feed item becomes an ordinary draft post: `source_content` carries
         * the text the composer reads, and nothing schedules it. The person
         * decides destinations and timing afterwards.
         */
        async createDraftPost(input: CreateDraftPostInput): Promise<string> {
            await insertPost.run(
                input.id,
                input.projectId,
                input.title,
                JSON.stringify({
                    headline: input.title,
                    body: { text: input.text, format: 'plain_text' },
                    media: [],
                }),
                input.actorId,
                input.at
            )
            return input.id
        },
    }
}

export type FeedStore = ReturnType<typeof createFeedStore>
