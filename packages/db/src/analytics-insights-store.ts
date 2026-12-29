import {
    analyticsTopPublicationsDefaultLimit,
    analyticsTopPublicationsMaximumLimit,
    DomainInvariantError,
    rankAnalyticsPublications,
    requireNonBlank,
    requireTimestamp,
    weeklyDigestMetricLabels,
    zonedDayKey,
    type AnalyticsTopPublicationCandidate,
    type RankedAnalyticsPublications,
    type WeeklyDigestCandidateMetric,
} from '@postdot/core'

import type { DatabaseHandle } from './client'
import { liveProjectGrantVisibility } from './live-project-grant'
import { chunksOf } from './sql/sequential'
import { visiblePublication } from './visible-publication'

/**
 * The reads behind the Performance dashboard: the ranked publications of a period, the
 * workspace roll-up, and the work list the scheduled collection runs from.
 *
 * Every read is bounded and indexed: the period narrows publications through
 * `publications_project_state_published_at_idx`, the latest observation per metric through
 * `provider_analytics_observations_project_entity_idx`, and no read walks the whole
 * observation history.
 */

export interface AnalyticsInsightsStoreOptions {
    readonly now?: () => number
}

/** Reporting periods include the start and exclude the end, like delivery analytics. */
export interface AnalyticsRange {
    readonly from: number
    readonly to: number
}

export interface TopPublicationsInput extends AnalyticsRange {
    readonly projectId: string
    readonly subjectId: string
    readonly channelId?: string | null
    readonly tagId?: string | null
    readonly limit?: number
}

export interface TopPublicationsResult extends RankedAnalyticsPublications {
    readonly projectId: string
    readonly range: AnalyticsRange
    /** Newest collection behind any candidate row, so a panel can state when it was read. */
    readonly lastCollectedAt: number | null
}

export interface PerformanceReadingsInput {
    readonly projectId: string
    readonly subjectId: string
    /** Both bounds are inclusive and on the publish time; an absent one leaves its side open. */
    readonly from?: number | null
    readonly to?: number | null
    readonly channelId?: string | null
    /** Only publications carrying every one of these tags. */
    readonly tagIds?: readonly string[]
    readonly limit: number
}

/** The latest stored reading of one metric. */
export interface PerformanceReading {
    readonly metricName: string
    readonly value: number | null
    readonly unit: string
    readonly aggregation: string
    readonly availability: string
    readonly freshness: string
    readonly observedAt: number | null
    readonly fetchedAt: number
}

/** One published destination with every metric last collected for it. */
export interface PerformancePublication {
    readonly publicationId: string
    readonly postId: string
    readonly title: string | null
    readonly channelId: string
    readonly channelName: string
    /** Who is asked for the numbers; null for a channel no network answers for. */
    readonly provider: string | null
    readonly publishedAt: number | null
    readonly externalId: string | null
    readonly externalUrl: string | null
    readonly readings: readonly PerformanceReading[]
}

export interface WorkspaceAnalyticsInput extends AnalyticsRange {
    readonly workspaceId: string
    /** Projects of the workspace the caller may see, resolved by the API's visibility rules. */
    readonly projectIds: readonly string[]
    readonly clientId?: string | null
}

export interface WorkspaceProjectAnalytics {
    readonly projectId: string
    readonly projectName: string
    readonly clientId: string | null
    readonly clientName: string | null
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
    readonly interactions: number
    readonly measuredPublications: number
    readonly lastCollectedAt: number | null
}

export interface WorkspaceAnalyticsResult {
    readonly workspaceId: string
    readonly range: AnalyticsRange
    readonly projects: readonly WorkspaceProjectAnalytics[]
    readonly totals: {
        readonly published: number
        readonly failed: number
        readonly ambiguous: number
        readonly interactions: number
        readonly measuredPublications: number
    }
    readonly lastCollectedAt: number | null
}

export interface ProjectEngagementInput extends AnalyticsRange {
    readonly projectId: string
    readonly subjectId: string
    /** One channel only, or every attached channel when omitted or null. */
    readonly channelId?: string | null
    /**
     * The provider catalog's reach and follower metric names, passed in by the API so this
     * module stays provider-neutral while still recognising the numbers a platform reports.
     */
    readonly reachMetrics: readonly string[]
    readonly followerMetrics: readonly string[]
}

/** One channel's engagement inside the period, each number counted once per publication. */
export interface ProjectEngagementChannel {
    readonly channelId: string
    readonly channelName: string
    readonly interactions: number
    readonly measuredPublications: number
    readonly reach: number | null
    readonly followers: number | null
    readonly lastCollectedAt: number | null
}

/**
 * One measured publication's contribution, on the civil day it was published. The client
 * adds them per channel and per week, and takes a median for a week, so the same reading
 * answers the total, the split and the cadence without a second read.
 */
export interface ProjectEngagementReading {
    readonly day: string
    readonly channelId: string
    readonly interactions: number
}

export interface ProjectEngagementResult {
    readonly projectId: string
    readonly timeZone: string
    readonly range: AnalyticsRange
    readonly measuredPublications: number
    readonly interactionTotal: number
    readonly reachTotal: number | null
    readonly reachChannels: number
    readonly lastCollectedAt: number | null
    readonly channels: readonly ProjectEngagementChannel[]
    readonly readings: readonly ProjectEngagementReading[]
}

export interface AnalyticsCollectionCandidate {
    readonly projectId: string
    readonly projectName: string
    readonly channelId: string
    readonly channelName: string
    readonly provider: string | null
    readonly publicationId: string
    readonly publishedAt: number
    readonly lastCollectedAt: number | null
}

/** One project member who may act for the installation, whether granted directly or by a team. */
export interface AnalyticsCollectionProject {
    readonly projectId: string
    readonly projectName: string
    readonly subjectId: string
}

interface ProjectAccessRow {
    readonly id: string
}

interface TopPublicationRow {
    readonly publicationId: string
    readonly postId: string
    readonly title: string | null
    readonly channelId: string
    readonly channelName: string
    readonly publishedAt: number
}

interface ObservationRow {
    readonly publicationId: string
    readonly metricName: string
    readonly value: number | null
    readonly availability: string
    readonly fetchedAt: number
}

type PerformancePublicationRow = Omit<PerformancePublication, 'readings'>

interface PerformanceReadingRow extends PerformanceReading {
    readonly publicationId: string
    readonly provider: string
}

interface DeliveryRow {
    readonly projectId: string
    readonly published: number
    readonly failed: number
    readonly ambiguous: number
}

interface InteractionRow {
    readonly projectId: string
    readonly interactions: number | null
    readonly measuredPublications: number
}

interface CollectionRow {
    readonly projectId: string
    readonly lastCollectedAt: number | null
}

interface CandidateRow {
    readonly projectId: string
    readonly projectName: string
    readonly channelId: string
    readonly channelName: string
    readonly provider: string | null
    readonly publicationId: string
    readonly publishedAt: number
    readonly lastCollectedAt: number | null
}

interface ProjectRow {
    readonly id: string
    readonly name: string
    readonly clientId: string | null
    readonly clientName: string | null
}

interface ProjectTimeZoneRow {
    readonly timeZone: string
}

interface EngagementPublicationRow {
    readonly publicationId: string
    readonly channelId: string
    readonly publishedAt: number
    readonly value: number
}

interface EngagementReachRow {
    readonly publicationId: string
    readonly channelId: string
    readonly value: number
}

interface EngagementFollowerRow {
    readonly channelId: string
    readonly value: number
    readonly fetchedAt: number
}

interface EngagementChannelRow {
    readonly channelId: string
    readonly channelName: string
}

interface EngagementCollectionRow {
    readonly channelId: string
    readonly lastCollectedAt: number | null
}

interface MemberRow {
    readonly projectId: string
    readonly subjectId: string
}

/** Publications one ranked read looks at before ranking; the API never ranks beyond this. */
const maximumCandidatePublications = 500
/** Metric names one catalog read may carry, so a caller cannot build an unbounded IN list. */
const maximumCatalogMetrics = 32

/** Trimmed, de-duplicated, sorted metric names from the provider catalog. */
function catalogMetricNames(metricNames: readonly string[]): string[] {
    const unique = new Set<string>()
    for (const name of metricNames) {
        const trimmed = name.trim()
        if (trimmed.length === 0) continue
        unique.add(trimmed)
        if (unique.size === maximumCatalogMetrics) break
    }
    return [...unique].sort()
}
const maximumWorkspaceProjects = 200
const maximumRangeDurationMs = 366 * 24 * 60 * 60 * 1_000

/** The same window rules the delivery read enforces: ordered, at most 366 days. */
function requireRange(from: number, to: number): void {
    if (to < from) {
        throw new DomainInvariantError(
            'invalid_time',
            'analytics to must not precede analytics from'
        )
    }
    if (to - from > maximumRangeDurationMs) {
        throw new DomainInvariantError(
            'invalid_time',
            'analytics range must not be longer than 366 days'
        )
    }
}

/**
 * The metric to group rank, as a SQL `case`, built from the same table core ranks with. A
 * metric added to the digest therefore participates in the workspace roll-up without a
 * second edit here.
 */
function metricGroupCase(): string {
    const groups = ['interactions', 'likes', 'comments', 'shares', 'saved', 'clicks', 'views']
    const branches = Object.entries(weeklyDigestMetricLabels)
        .map(([name, label]) => {
            const rank = groups.indexOf(label) + 1
            return `when '${name.replaceAll("'", "''")}' then ${rank}`
        })
        .join(' ')
    return `case observations.metric_name ${branches} else 99 end`
}

export function createAnalyticsInsightsStore(
    database: DatabaseHandle,
    options: AnalyticsInsightsStoreOptions = {}
) {
    const sql = database.sql
    const now = options.now ?? Date.now
    const groupRank = metricGroupCase()

    const liveGrantVisibility = liveProjectGrantVisibility()

    const projectAccessStatement = sql.statement<
        ProjectAccessRow,
        [projectId: string, subjectId: string]
    >(String.raw`
        select projects.id as id
        from projects
        where projects.id = ?1
          and ${liveGrantVisibility}
        limit 1
    `)

    const channelExistsStatement = sql.statement<{ readonly id: string }, [string, string]>(
        String.raw`
        select channels.id
        from project_channel_contexts as channels
        where channels.project_id = ?1
          and channels.id = ?2
        limit 1
    `
    )

    const tagExistsStatement = sql.statement<{ readonly id: string }, [string, string]>(String.raw`
        select tags.id
        from project_tags as tags
        where tags.project_id = ?1
          and tags.id = ?2
        limit 1
    `)

    /**
     * Published posts of the period, newest first, bounded before any observation is read.
     * Both filters are nullable columns of the same statement, so a filtered read costs one
     * plan, not three.
     */
    const topPublicationRowsStatement = sql.statement<
        TopPublicationRow,
        [string, number, number, string | null, string | null, number]
    >(String.raw`
        select publications.id as publicationId,
               publications.post_id as postId,
               posts.title as title,
               publications.channel_id as channelId,
               channels.name as channelName,
               publications.published_at as publishedAt
        from publications
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join channels
            on channels.id = publications.channel_id
        where publications.project_id = ?1
          and publications.state = 'published'
          and publications.published_at >= ?2
          and publications.published_at < ?3
          and (cast(?4 as text) is null or publications.channel_id = ?4)
          and (
              cast(?5 as text) is null
              or exists (
                  select 1
                  from publication_tags
                  where publication_tags.project_id = publications.project_id
                    and publication_tags.publication_id = publications.id
                    and publication_tags.tag_id = ?5
              )
          )
          and posts.deleted_at is null
        order by publications.published_at desc, publications.id desc
        limit ?6
    `)

    const latestObservationsStatement = (ids: readonly string[]) =>
        sql.statement<ObservationRow, [string, ...string[]]>(String.raw`
            with ranked as (
                select postdot_entity_id as publicationId,
                       metric_name as metricName,
                       value,
                       availability,
                       fetched_at as fetchedAt,
                       row_number() over (
                           partition by postdot_entity_id, metric_name
                           order by fetched_at desc, id desc
                       ) as rowRank
                from provider_analytics_observations
                where project_id = ?1
                  and subject_type = 'content'
                  and postdot_entity_type = 'publication'
                  and postdot_entity_id in (${ids.map((_, index) => `?${index + 2}`).join(', ')})
            )
            select publicationId, metricName, value, availability, fetchedAt
            from ranked
            where rowRank = 1
        `)

    const performancePublicationRowsStatement = (tagIds: readonly string[]) =>
        sql.statement<
            PerformancePublicationRow,
            [string, number | null, number | null, string | null, number, ...string[]]
        >(String.raw`
            select publications.id as publicationId,
                   publications.post_id as postId,
                   posts.title as title,
                   publications.channel_id as channelId,
                   channels.name as channelName,
                   (
                       select publishers.kind
                       from project_publisher_contexts as publishers
                       where publishers.project_id = publications.project_id
                         and publishers.channel_id = publications.channel_id
                       limit 1
                   ) as provider,
                   publications.published_at as publishedAt,
                   publications.external_id as externalId,
                   publications.external_url as externalUrl
            from publications
            inner join posts
                on posts.project_id = publications.project_id
               and posts.id = publications.post_id
            inner join channels
                on channels.id = publications.channel_id
            where publications.project_id = ?1
              and publications.state = 'published'
              and (cast(?2 as bigint) is null or publications.published_at >= ?2)
              and (cast(?3 as bigint) is null or publications.published_at <= ?3)
              and (cast(?4 as text) is null or publications.channel_id = ?4)
              and posts.deleted_at is null
              ${tagIds
                  .map(
                      (_, index) => String.raw`and exists (
                  select 1
                  from publication_tags
                  where publication_tags.project_id = publications.project_id
                    and publication_tags.publication_id = publications.id
                    and publication_tags.tag_id = ?${index + 6}
              )`
                  )
                  .join('\n              ')}
            order by publications.published_at desc, publications.id desc
            limit ?5
        `)

    const latestReadingsStatement = (ids: readonly string[]) =>
        sql.statement<PerformanceReadingRow, [string, ...string[]]>(String.raw`
            with ranked as (
                select postdot_entity_id as publicationId,
                       provider,
                       metric_name as metricName,
                       value,
                       unit,
                       aggregation,
                       availability,
                       freshness,
                       observed_at as observedAt,
                       fetched_at as fetchedAt,
                       row_number() over (
                           partition by postdot_entity_id, metric_name
                           order by fetched_at desc, id desc
                       ) as rowRank
                from provider_analytics_observations
                where project_id = ?1
                  and subject_type = 'content'
                  and postdot_entity_type = 'publication'
                  and postdot_entity_id in (${ids.map((_, index) => `?${index + 2}`).join(', ')})
            )
            select publicationId, provider, metricName, value, unit, aggregation,
                   availability, freshness, observedAt, fetchedAt
            from ranked
            where rowRank = 1
            order by metricName
        `)

    const projectRowsStatement = (ids: readonly string[]) =>
        sql.statement<ProjectRow, [...string[], string | null]>(
            String.raw`
            select projects.id as id,
                   projects.name as name,
                   projects.client_id as clientId,
                   clients.name as clientName
            from projects
            left join workspace_clients as clients
                on clients.id = projects.client_id
            where projects.id in (${ids.map((_, index) => `?${index + 1}`).join(', ')})
              and (cast(?${ids.length + 1} as text) is null or projects.client_id = ?${ids.length + 1})
            order by projects.name, projects.id
        `
        )

    const deliveryRowsStatement = (ids: readonly string[]) =>
        sql.statement<DeliveryRow, [number, number, ...string[]]>(String.raw`
            select publications.project_id as projectId,
                   coalesce(sum(case when publications.state = 'published' then 1 else 0 end), 0) as published,
                   coalesce(sum(case when publications.state = 'failed' then 1 else 0 end), 0) as failed,
                   coalesce(sum(case when publications.state = 'ambiguous' then 1 else 0 end), 0) as ambiguous
            from publications
            where publications.project_id in (${ids.map((_, index) => `?${index + 3}`).join(', ')})
              and publications.imported_at is null
              and ${visiblePublication}
              and (
                  (publications.state = 'published'
                      and publications.published_at >= ?1
                      and publications.published_at < ?2)
                  or (publications.state in ('failed', 'ambiguous')
                      and publications.updated_at >= ?1
                      and publications.updated_at < ?2)
              )
            group by publications.project_id
        `)

    /**
     * The shared engagement sum a workspace can publish honestly: each publication counts
     * once, by its strongest measured group and the largest value in that group, then the
     * per-publication numbers add. Never a sum across platforms into an audience. The
     * newest observation per metric wins first, so a later not-reported reading
     * supersedes an older measured one instead of resurrecting it.
     */
    const interactionRowsStatement = (ids: readonly string[]) =>
        sql.statement<InteractionRow, [number, number, ...string[]]>(String.raw`
            with ranked as (
                select observations.project_id as projectId,
                       observations.postdot_entity_id as publicationId,
                       observations.metric_name as metricName,
                       observations.value as value,
                       observations.availability as availability,
                       ${groupRank} as groupRank,
                       row_number() over (
                           partition by observations.project_id, observations.postdot_entity_id,
                                        observations.metric_name
                           order by observations.fetched_at desc, observations.id desc
                       ) as rowRank
                from provider_analytics_observations as observations
                inner join publications
                    on publications.project_id = observations.project_id
                   and publications.id = observations.postdot_entity_id
                   and publications.state = 'published'
                   and publications.published_at >= ?1
                   and publications.published_at < ?2
                   and ${visiblePublication}
                where observations.project_id in (${ids.map((_, index) => `?${index + 3}`).join(', ')})
                  and observations.subject_type = 'content'
                  and observations.postdot_entity_type = 'publication'
            ),
            latest as (
                select projectId, publicationId, metricName, value, groupRank
                from ranked
                where rowRank = 1
                  and groupRank < 99
                  and availability = 'measured'
                  and value is not null
            ),
            cells as (
                select projectId, publicationId, groupRank, max(value) as value
                from latest
                group by projectId, publicationId, groupRank
            ),
            strongest as (
                select projectId, publicationId, min(groupRank) as groupRank
                from cells
                group by projectId, publicationId
            )
            select cells.projectId as projectId,
                   sum(cells.value) as interactions,
                   count(*) as measuredPublications
            from cells
            inner join strongest
                on strongest.projectId = cells.projectId
               and strongest.publicationId = cells.publicationId
               and strongest.groupRank = cells.groupRank
            group by cells.projectId
        `)

    /** Collection time of the publications inside the period only, so a historical window never reports a later fetch. */
    const collectionRowsStatement = (ids: readonly string[]) =>
        sql.statement<CollectionRow, [number, number, ...string[]]>(String.raw`
            select observations.project_id as projectId,
                   max(observations.fetched_at) as lastCollectedAt
            from provider_analytics_observations as observations
            inner join publications
                on publications.project_id = observations.project_id
               and publications.id = observations.postdot_entity_id
               and publications.state = 'published'
               and publications.published_at >= ?1
               and publications.published_at < ?2
               and ${visiblePublication}
            where observations.project_id in (${ids.map((_, index) => `?${index + 3}`).join(', ')})
              and observations.subject_type = 'content'
              and observations.postdot_entity_type = 'publication'
            group by observations.project_id
        `)

    const projectTimeZoneStatement = sql.statement<ProjectTimeZoneRow, [string, string]>(
        String.raw`
        select projects.time_zone as timeZone
        from projects
        where projects.id = ?1
          and ${liveGrantVisibility}
        limit 1
    `
    )

    /**
     * The channels an engagement read lists: actively attached channels, the channels
     * of the period's publications even after detach or archive (so their readings stay
     * inside the totals), and the explicitly requested channel when it belongs to the
     * project however it is attached now.
     */
    const engagementChannelRowsStatement = sql.statement<
        EngagementChannelRow,
        [string, number, number, string | null]
    >(String.raw`
        select channels.id as channelId,
               channels.name as channelName
        from channels
        inner join project_channel_attachments as attachments
            on attachments.channel_id = channels.id
           and attachments.project_id = ?1
           and attachments.state = 'active'
        where channels.state = 'active'
        union
        select channels.id as channelId,
               channels.name as channelName
        from channels
        inner join publications
            on publications.channel_id = channels.id
           and publications.project_id = ?1
           and publications.state = 'published'
           and publications.published_at >= ?2
           and publications.published_at < ?3
           and ${visiblePublication}
        union
        select channels.id as channelId,
               channels.name as channelName
        from project_channel_contexts as channels
        where channels.project_id = ?1
          and channels.id = cast(?4 as text)
    `)

    /**
     * One row per measured publication carrying its strongest shared signal, the same rule
     * the ranked list and the workspace roll-up use, so the three numbers a reader sees on
     * one page cannot disagree.
     */
    const engagementPublicationRowsStatement = sql.statement<
        EngagementPublicationRow,
        [string, number, number, string | null]
    >(String.raw`
        with ranked as (
            select observations.postdot_entity_id as publicationId,
                   observations.metric_name as metricName,
                   observations.value as value,
                   observations.availability as availability,
                   ${groupRank} as groupRank,
                   row_number() over (
                       partition by observations.postdot_entity_id, observations.metric_name
                       order by observations.fetched_at desc, observations.id desc
                   ) as rowRank
            from provider_analytics_observations as observations
            inner join publications
                on publications.project_id = observations.project_id
               and publications.id = observations.postdot_entity_id
               and publications.state = 'published'
               and publications.published_at >= ?2
               and publications.published_at < ?3
               and ${visiblePublication}
               and (cast(?4 as text) is null or publications.channel_id = ?4)
            where observations.project_id = ?1
              and observations.subject_type = 'content'
              and observations.postdot_entity_type = 'publication'
        ),
        latest as (
            select publicationId, metricName, value, groupRank
            from ranked
            where rowRank = 1
              and groupRank < 99
              and availability = 'measured'
              and value is not null
        ),
        cells as (
            select publicationId, groupRank, max(value) as value
            from latest
            group by publicationId, groupRank
        ),
        strongest as (
            select publicationId, min(groupRank) as groupRank
            from cells
            group by publicationId
        )
        select cells.publicationId as publicationId,
               publications.channel_id as channelId,
               publications.published_at as publishedAt,
               cells.value as value
        from cells
        inner join strongest
            on strongest.publicationId = cells.publicationId
           and strongest.groupRank = cells.groupRank
        inner join publications
            on publications.project_id = ?1
           and publications.id = cells.publicationId
    `)

    /** The largest reach a publication reported: a lower bound, never a platform audience. */
    const engagementReachRowsStatement = (metrics: readonly string[]) =>
        sql.statement<EngagementReachRow, [string, number, number, ...string[], string | null]>(
            String.raw`
            with ranked as (
                select observations.postdot_entity_id as publicationId,
                       observations.value as value,
                       observations.availability as availability,
                       row_number() over (
                           partition by observations.postdot_entity_id, observations.metric_name
                           order by observations.fetched_at desc, observations.id desc
                       ) as rowRank
                from provider_analytics_observations as observations
                inner join publications
                    on publications.project_id = observations.project_id
                   and publications.id = observations.postdot_entity_id
                   and publications.state = 'published'
                   and publications.published_at >= ?2
                   and publications.published_at < ?3
                   and ${visiblePublication}
                   and (cast(?${metrics.length + 4} as text) is null
                        or publications.channel_id = ?${metrics.length + 4})
                where observations.project_id = ?1
                  and observations.subject_type = 'content'
                  and observations.postdot_entity_type = 'publication'
                  and observations.metric_name in (${metrics.map((_, index) => `?${index + 4}`).join(', ')})
            ),
            latest as (
                select publicationId, value
                from ranked
                where rowRank = 1
                  and availability = 'measured'
                  and value is not null
            )
            select latest.publicationId as publicationId,
                   publications.channel_id as channelId,
                   max(latest.value) as value
            from latest
            inner join publications
                on publications.project_id = ?1
               and publications.id = latest.publicationId
            group by latest.publicationId, publications.channel_id
        `
        )

    /**
     * The newest account reading a channel reported. Followers are a level, not a period
     * sum, so the latest fetch wins rather than the largest number ever seen.
     */
    const engagementFollowerRowsStatement = (metrics: readonly string[]) =>
        sql.statement<EngagementFollowerRow, [string, ...string[], string | null]>(String.raw`
            with ranked as (
                select observations.postdot_entity_id as channelId,
                       observations.value as value,
                       observations.availability as availability,
                       observations.fetched_at as fetchedAt,
                       row_number() over (
                           partition by observations.postdot_entity_id, observations.metric_name
                           order by observations.fetched_at desc, observations.id desc
                       ) as rowRank
                from provider_analytics_observations as observations
                where observations.project_id = ?1
                  and observations.subject_type = 'account'
                  and observations.postdot_entity_type = 'channel'
                  and (cast(?${metrics.length + 2} as text) is null
                       or observations.postdot_entity_id = ?${metrics.length + 2})
                  and observations.metric_name in (${metrics.map((_, index) => `?${index + 2}`).join(', ')})
            )
            select ranked.channelId as channelId,
                   ranked.value as value,
                   ranked.fetchedAt as fetchedAt
            from ranked
            where ranked.rowRank = 1
              and ranked.availability = 'measured'
              and ranked.value is not null
            order by ranked.channelId, ranked.fetchedAt desc, ranked.value desc
        `)

    const engagementCollectionRowsStatement = sql.statement<
        EngagementCollectionRow,
        [string, number, number, string | null]
    >(String.raw`
        select publications.channel_id as channelId,
               max(observations.fetched_at) as lastCollectedAt
        from provider_analytics_observations as observations
        inner join publications
            on publications.project_id = observations.project_id
           and publications.id = observations.postdot_entity_id
           and publications.state = 'published'
           and publications.published_at >= ?2
           and publications.published_at < ?3
           and ${visiblePublication}
           and (cast(?4 as text) is null or publications.channel_id = ?4)
        where observations.project_id = ?1
          and observations.subject_type = 'content'
          and observations.postdot_entity_type = 'publication'
        group by publications.channel_id
    `)

    const candidateRowsStatement = sql.statement<CandidateRow, [number, number, number]>(String.raw`
        select publications.project_id as projectId,
               projects.name as projectName,
               publications.channel_id as channelId,
               channels.name as channelName,
               (
                   select publishers.kind
                   from project_publisher_contexts as publishers
                   where publishers.project_id = publications.project_id
                     and publishers.channel_id = publications.channel_id
                   limit 1
               ) as provider,
               publications.id as publicationId,
               publications.published_at as publishedAt,
               (
                   select max(observations.fetched_at)
                   from provider_analytics_observations as observations
                   where observations.project_id = publications.project_id
                     and observations.postdot_entity_type = 'publication'
                     and observations.postdot_entity_id = publications.id
               ) as lastCollectedAt
        from publications
        inner join projects
            on projects.id = publications.project_id
        inner join channels
            on channels.id = publications.channel_id
        where publications.state = 'published'
          and publications.published_at >= ?1
          and publications.published_at <= ?2
          and ${visiblePublication}
        order by publications.published_at desc, publications.id desc
        limit ?3
    `)

    const memberGrantStatement = sql.statement<MemberRow, []>(String.raw`
        select grants.project_id as projectId,
               grants.user_id as subjectId
        from project_user_grants as grants
        where grants.role in ('owner', 'editor')
        order by grants.project_id,
                 case grants.role when 'owner' then 0 else 1 end,
                 grants.created_at,
                 grants.id
    `)

    const memberActorStatement = sql.statement<MemberRow, []>(String.raw`
        select actors.project_id as projectId,
               actors.subject_id as subjectId
        from actors
        where actors.project_id is not null
          and actors.subject_id is not null
          and actors.kind in ('human', 'agent', 'api_token')
        order by actors.project_id, actors.created_at, actors.id
    `)

    function emptyWorkspace(
        input: WorkspaceAnalyticsInput,
        rows: ProjectRow[]
    ): WorkspaceAnalyticsResult {
        return {
            workspaceId: input.workspaceId,
            range: { from: input.from, to: input.to },
            projects: rows.map(row => ({
                projectId: row.id,
                projectName: row.name,
                clientId: row.clientId,
                clientName: row.clientName,
                published: 0,
                failed: 0,
                ambiguous: 0,
                interactions: 0,
                measuredPublications: 0,
                lastCollectedAt: null,
            })),
            totals: {
                published: 0,
                failed: 0,
                ambiguous: 0,
                interactions: 0,
                measuredPublications: 0,
            },
            lastCollectedAt: null,
        }
    }

    return {
        /**
         * Engagement of one project for a period, split by channel and by civil day.
         *
         * One row per measured publication carries its strongest shared signal, so the total,
         * the per-channel split and the weekly stack all add up to the same sum. Reach and
         * followers come from the provider catalog the API passes in: a channel whose
         * platform does not report a number stays null rather than reading zero.
         */
        async getProjectEngagement(
            input: ProjectEngagementInput
        ): Promise<ProjectEngagementResult | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const from = requireTimestamp(input.from, 'from')
            const to = requireTimestamp(input.to, 'to')
            const reachMetrics = catalogMetricNames(input.reachMetrics)
            const followerMetrics = catalogMetricNames(input.followerMetrics)
            const channelId = input.channelId ?? null
            requireRange(from, to)

            return database.sql.transaction(async () => {
                const project = await projectTimeZoneStatement.get(projectId, subjectId)
                if (project === null) return null
                if (channelId !== null) {
                    const channel = await channelExistsStatement.get(projectId, channelId)
                    if (channel === null) return null
                }

                const channelRows = await engagementChannelRowsStatement.all(
                    projectId,
                    from,
                    to,
                    channelId
                )
                const publications = await engagementPublicationRowsStatement.all(
                    projectId,
                    from,
                    to,
                    channelId
                )
                const reachRows =
                    reachMetrics.length === 0
                        ? []
                        : await engagementReachRowsStatement(reachMetrics).all(
                              projectId,
                              from,
                              to,
                              ...reachMetrics,
                              channelId
                          )
                const followerRows =
                    followerMetrics.length === 0
                        ? []
                        : await engagementFollowerRowsStatement(followerMetrics).all(
                              projectId,
                              ...followerMetrics,
                              channelId
                          )
                const collectionRows = await engagementCollectionRowsStatement.all(
                    projectId,
                    from,
                    to,
                    channelId
                )

                const interactions = new Map<string, { total: number; measured: number }>()
                const readings: ProjectEngagementReading[] = []
                for (const row of publications) {
                    const current = interactions.get(row.channelId) ?? { total: 0, measured: 0 }
                    const value = Math.max(0, Number(row.value))
                    current.total += value
                    current.measured += 1
                    interactions.set(row.channelId, current)
                    readings.push({
                        day: zonedDayKey(Number(row.publishedAt), project.timeZone),
                        channelId: row.channelId,
                        interactions: value,
                    })
                }
                readings.sort((left, right) =>
                    left.day < right.day ? -1 : left.day > right.day ? 1 : 0
                )

                const reach = new Map<string, number>()
                for (const row of reachRows) {
                    reach.set(row.channelId, (reach.get(row.channelId) ?? 0) + Number(row.value))
                }

                const followers = new Map<string, number>()
                for (const row of followerRows) {
                    // Rows arrive newest first per channel, so the first one wins.
                    if (!followers.has(row.channelId)) {
                        followers.set(row.channelId, Number(row.value))
                    }
                }

                const collected = new Map(
                    collectionRows.map(row => [row.channelId, row.lastCollectedAt])
                )

                const listedChannels =
                    channelId === null
                        ? channelRows
                        : channelRows.filter(row => row.channelId === channelId)
                const channels: ProjectEngagementChannel[] = listedChannels.map(row => ({
                    channelId: row.channelId,
                    channelName: row.channelName,
                    interactions: interactions.get(row.channelId)?.total ?? 0,
                    measuredPublications: interactions.get(row.channelId)?.measured ?? 0,
                    reach: reach.get(row.channelId) ?? null,
                    followers: followers.get(row.channelId) ?? null,
                    lastCollectedAt: collected.get(row.channelId) ?? null,
                }))

                const reachChannels = channels.filter(channel => channel.reach !== null).length
                const collectedTimes = channels
                    .map(channel => channel.lastCollectedAt)
                    .filter((value): value is number => value !== null)

                return {
                    projectId,
                    timeZone: project.timeZone,
                    range: { from, to },
                    measuredPublications: publications.length,
                    interactionTotal: channels.reduce(
                        (sum, channel) => sum + channel.interactions,
                        0
                    ),
                    reachTotal:
                        reachChannels === 0
                            ? null
                            : channels.reduce((sum, channel) => sum + (channel.reach ?? 0), 0),
                    reachChannels,
                    lastCollectedAt:
                        collectedTimes.length === 0 ? null : Math.max(...collectedTimes),
                    channels: channels.sort((left, right) =>
                        left.channelName < right.channelName
                            ? -1
                            : left.channelName > right.channelName
                              ? 1
                              : 0
                    ),
                    readings,
                }
            })
        },

        /**
         * The ranked publications of one period, or null when the project is not visible to
         * the subject. Ranking happens in core so the digest, the matrix and this read cannot
         * drift apart.
         */
        async listTopPublications(
            input: TopPublicationsInput
        ): Promise<TopPublicationsResult | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const from = requireTimestamp(input.from, 'from')
            const to = requireTimestamp(input.to, 'to')
            requireRange(from, to)
            const limit = Math.max(
                1,
                Math.min(
                    analyticsTopPublicationsMaximumLimit,
                    Math.trunc(input.limit ?? analyticsTopPublicationsDefaultLimit)
                )
            )

            return database.sql.transaction(async () => {
                const project = await projectAccessStatement.get(projectId, subjectId)
                if (project === null) return null
                if (input.channelId != null) {
                    const channel = await channelExistsStatement.get(projectId, input.channelId)
                    if (channel === null) return null
                }
                if (input.tagId != null) {
                    const tag = await tagExistsStatement.get(projectId, input.tagId)
                    if (tag === null) return null
                }

                const rows = await topPublicationRowsStatement.all(
                    projectId,
                    from,
                    to,
                    input.channelId ?? null,
                    input.tagId ?? null,
                    maximumCandidatePublications
                )
                const metrics = new Map<string, WeeklyDigestCandidateMetric[]>()
                let lastCollectedAt: number | null = null
                for (const chunk of chunksOf(rows.map(row => row.publicationId))) {
                    const observations = await latestObservationsStatement(chunk).all(
                        projectId,
                        ...chunk
                    )
                    for (const observation of observations) {
                        const list = metrics.get(observation.publicationId) ?? []
                        list.push({
                            metricName: observation.metricName,
                            value:
                                observation.availability === 'measured' ? observation.value : null,
                        })
                        metrics.set(observation.publicationId, list)
                        // A collection that reported nothing was still collected at
                        // that fetch, so the newest latest-reading time counts either way.
                        lastCollectedAt =
                            lastCollectedAt === null
                                ? observation.fetchedAt
                                : Math.max(lastCollectedAt, observation.fetchedAt)
                    }
                }

                const candidates: AnalyticsTopPublicationCandidate[] = rows.map(row => ({
                    publicationId: row.publicationId,
                    postId: row.postId,
                    title: row.title,
                    channelId: row.channelId,
                    channelName: row.channelName,
                    publishedAt: row.publishedAt,
                    metrics: metrics.get(row.publicationId) ?? [],
                }))
                return {
                    projectId,
                    range: { from, to },
                    lastCollectedAt,
                    ...rankAnalyticsPublications(candidates, { limit }),
                }
            })
        },

        /**
         * The workspace roll-up. Visibility is resolved before the read, so a project the
         * caller cannot open is absent rather than zeroed.
         */
        /**
         * The numbers behind the period as they were collected, for an export: nothing is
         * added up, and a publication without a reading is still listed.
         */
        async listPerformanceReadings(
            input: PerformanceReadingsInput
        ): Promise<readonly PerformancePublication[] | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const from = input.from == null ? null : requireTimestamp(input.from, 'from')
            const to = input.to == null ? null : requireTimestamp(input.to, 'to')
            if (from !== null && to !== null && to < from) {
                throw new DomainInvariantError(
                    'invalid_time',
                    'analytics to must not precede analytics from'
                )
            }
            const tagIds = [...new Set(input.tagIds ?? [])]

            return database.sql.transaction(async () => {
                if ((await projectAccessStatement.get(projectId, subjectId)) === null) return null
                if (
                    input.channelId != null &&
                    (await channelExistsStatement.get(projectId, input.channelId)) === null
                )
                    return null

                const rows = await performancePublicationRowsStatement(tagIds).all(
                    projectId,
                    from,
                    to,
                    input.channelId ?? null,
                    input.limit,
                    ...tagIds
                )
                const readings = new Map<string, PerformanceReadingRow[]>()
                for (const chunk of chunksOf(rows.map(row => row.publicationId))) {
                    for (const row of await latestReadingsStatement(chunk).all(
                        projectId,
                        ...chunk
                    )) {
                        const list = readings.get(row.publicationId) ?? []
                        list.push(row)
                        readings.set(row.publicationId, list)
                    }
                }
                return rows.map(row => {
                    const own = readings.get(row.publicationId) ?? []
                    return {
                        ...row,
                        // A channel disconnected since then keeps the numbers it has.
                        provider: row.provider ?? own[0]?.provider ?? null,
                        readings: own.map(
                            ({ publicationId: _, provider: __, ...reading }) => reading
                        ),
                    }
                })
            }, 'deferred')
        },

        async getWorkspaceAnalytics(
            input: WorkspaceAnalyticsInput
        ): Promise<WorkspaceAnalyticsResult> {
            const workspaceId = requireNonBlank(input.workspaceId, 'workspaceId')
            const from = requireTimestamp(input.from, 'from')
            const to = requireTimestamp(input.to, 'to')
            requireRange(from, to)
            const projectIds = [...new Set(input.projectIds)].slice(0, maximumWorkspaceProjects)
            if (projectIds.length === 0) {
                return emptyWorkspace({ ...input, workspaceId, from, to }, [])
            }

            return database.sql.transaction(async () => {
                const rows: ProjectRow[] = []
                const delivery = new Map<string, DeliveryRow>()
                const interactions = new Map<string, InteractionRow>()
                const collection = new Map<string, number>()
                for (const chunk of chunksOf(projectIds, 100)) {
                    rows.push(
                        ...(await projectRowsStatement(chunk).all(...chunk, input.clientId ?? null))
                    )
                    for (const row of await deliveryRowsStatement(chunk).all(from, to, ...chunk)) {
                        delivery.set(row.projectId, row)
                    }
                    for (const row of await interactionRowsStatement(chunk).all(
                        from,
                        to,
                        ...chunk
                    )) {
                        interactions.set(row.projectId, row)
                    }
                    for (const row of await collectionRowsStatement(chunk).all(
                        from,
                        to,
                        ...chunk
                    )) {
                        if (row.lastCollectedAt !== null)
                            collection.set(row.projectId, row.lastCollectedAt)
                    }
                }

                const projects: WorkspaceProjectAnalytics[] = rows.map(row => {
                    const counts = delivery.get(row.id)
                    const engagement = interactions.get(row.id)
                    return {
                        projectId: row.id,
                        projectName: row.name,
                        clientId: row.clientId,
                        clientName: row.clientName,
                        published: counts?.published ?? 0,
                        failed: counts?.failed ?? 0,
                        ambiguous: counts?.ambiguous ?? 0,
                        interactions: engagement?.interactions ?? 0,
                        measuredPublications: engagement?.measuredPublications ?? 0,
                        lastCollectedAt: collection.get(row.id) ?? null,
                    }
                })
                const collectedTimes = projects
                    .map(project => project.lastCollectedAt)
                    .filter((value): value is number => value !== null)
                return {
                    workspaceId,
                    range: { from, to },
                    projects,
                    totals: {
                        published: projects.reduce((sum, project) => sum + project.published, 0),
                        failed: projects.reduce((sum, project) => sum + project.failed, 0),
                        ambiguous: projects.reduce((sum, project) => sum + project.ambiguous, 0),
                        interactions: projects.reduce(
                            (sum, project) => sum + project.interactions,
                            0
                        ),
                        measuredPublications: projects.reduce(
                            (sum, project) => sum + project.measuredPublications,
                            0
                        ),
                    },
                    lastCollectedAt:
                        collectedTimes.length === 0 ? null : Math.max(...collectedTimes),
                }
            })
        },

        /**
         * Published posts worth reading again, newest first, with the time they were last
         * read. The runtime applies the ladder and the rate limits; this read only bounds
         * the work.
         */
        async listCollectionCandidates(input: {
            readonly from: number
            readonly to: number
            readonly limit?: number
        }): Promise<readonly AnalyticsCollectionCandidate[]> {
            const from = requireTimestamp(input.from, 'from')
            const to = requireTimestamp(input.to, 'to')
            requireRange(from, to)
            const limit = Math.max(1, Math.min(5_000, Math.trunc(input.limit ?? 2_000)))
            const rows = await candidateRowsStatement.all(from, to, limit)
            return rows.map(row => ({
                projectId: row.projectId,
                projectName: row.projectName,
                channelId: row.channelId,
                channelName: row.channelName,
                provider: row.provider,
                publicationId: row.publicationId,
                publishedAt: row.publishedAt,
                lastCollectedAt: row.lastCollectedAt,
            }))
        },

        /**
         * One member per project the installation may collect for. A direct owner or editor
         * grant wins; a project whose members exist only as actors still qualifies, so an
         * installation seeded before grants existed keeps collecting.
         */
        async listCollectionProjects(): Promise<readonly AnalyticsCollectionProject[]> {
            const projects = new Map<string, string>()
            const names = new Map<string, string>()
            const grantRows = await memberGrantStatement.all()
            for (const row of grantRows) {
                if (!projects.has(row.projectId)) projects.set(row.projectId, row.subjectId)
            }
            // A project whose members exist only as actors still qualifies, so an
            // installation seeded before grants existed keeps collecting.
            const actorRows = await memberActorStatement.all()
            for (const row of actorRows) {
                if (!projects.has(row.projectId)) projects.set(row.projectId, row.subjectId)
            }
            if (projects.size === 0) return []
            for (const chunk of chunksOf([...projects.keys()], 100)) {
                const statement = projectRowsStatement(chunk)
                for (const row of await statement.all(...chunk, null)) {
                    names.set(row.id, row.name)
                }
            }
            return [...projects.entries()]
                .map(([projectId, subjectId]) => ({
                    projectId,
                    projectName: names.get(projectId) ?? projectId,
                    subjectId,
                }))
                .sort((left, right) => left.projectName.localeCompare(right.projectName))
        },

        /** The clock a caller should use for the ladder checks, injectable in tests. */
        now,
    }
}

export type AnalyticsInsightsStore = ReturnType<typeof createAnalyticsInsightsStore>
