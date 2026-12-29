import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

import {
    DomainInvariantError,
    extractTargetMediaReferences,
    projectShareLinkExpiryChoices,
    projectShareLinkState,
    projectShareReportPeriodChoices,
    readJsonPointer,
    readPrimaryTargetText,
    requireNonBlank,
    requireTimestamp,
    selectWeeklyDigestTopPosts,
    weeklyDigestEngagementLabel,
    weeklyDigestLocalDate,
    type ProjectShareLink,
    type ProjectShareLinkExpiryDays,
    type ProjectShareLinkKind,
    type ProjectShareReportPeriodDays,
    type WeeklyDigestCandidate,
    type WeeklyDigestTopPost,
} from '@postdot/core'

import type { DatabaseHandle } from '../client'
import type { PublicationEditorState } from '../manual-store'
import { visiblePublication } from '../visible-publication'
import type { ActorRow } from './rows'

/**
 * Project share links: a read-only public page for a person outside the project.
 *
 * Two kinds share one table. A calendar link shows one project's — or one
 * workspace client's projects' — planned and scheduled posts over a moving
 * window, with a platform-true preview behind each entry; drafts appear only
 * when the sharer opted in. A report link exists only on the client-group
 * scope and shows a chosen period's key numbers, top posts and per-channel
 * counts, projected with the same core functions the weekly digest uses.
 *
 * The token in the path is the whole capability: no cookie, no account. Only
 * its SHA-256 hash is stored, so a database copy cannot be replayed, and the
 * lookup compares the stored hash in constant time. A link dies when it
 * expires, when it is revoked, when its creator's account is deleted (the
 * foreign key cascades), or when the creator no longer holds the right that
 * created it — that last check belongs to the public page, which rechecks it
 * on every open through the access store.
 *
 * Everything the public views read is scoped to the link's own projects: a
 * project link never touches another project, and a client-group link reads
 * only the projects that carry the client label. A publication outside the
 * scope answers not found, never its content.
 */

const shareLinkTokenPattern = /^[A-Za-z0-9_-]{43}$/
export const shareLinkLabelLimit = 120
/** The moving window a calendar page shows, in days. */
export const shareCalendarWindowDays = 30
/** The coming window a report's "planned" numbers cover, like the digest's next week. */
export const shareReportUpcomingDays = 7
/** A page never lists more entries than this; the calendar stays a page, not an export. */
export const shareCalendarEntryLimit = 500
/** The most published instants a report buckets into its per-day sparkline. */
export const shareReportDayRowLimit = 10_000

export interface CreateProjectShareLinkInput {
    readonly projectId: string
    readonly subjectId: string
    readonly label: string
    readonly expiresInDays: ProjectShareLinkExpiryDays | null
    readonly includeDrafts: boolean
}

export interface CreateClientShareLinkInput {
    readonly workspaceId: string
    readonly clientId: string
    readonly subjectId: string
    readonly kind: ProjectShareLinkKind
    readonly label: string
    readonly expiresInDays: ProjectShareLinkExpiryDays | null
    readonly includeDrafts: boolean
    /** Required for a report, refused for a calendar. */
    readonly periodDays?: ProjectShareReportPeriodDays | null
}

export interface ShareLinkPageIdentity {
    /** The project name, or the client name on a client-group link. */
    readonly title: string
    /** The workspace name on a client-group link; null on a project link. */
    readonly subtitle: string | null
    /** The client's avatar hue on a client-group link; null on a project link. */
    readonly color: number | null
}

export interface ShareCalendarEntry {
    readonly publicationId: string
    readonly postId: string
    readonly projectId: string
    readonly projectName: string
    readonly title: string | null
    readonly channelName: string
    /** The platform contract id, mapped to a label by the page; null for a manual channel. */
    readonly platform: string | null
    readonly state: 'planned' | 'scheduled' | 'draft'
    readonly scheduledAt: number | null
    readonly timeZone: string
}

export interface ShareCalendarDay {
    /** The local date key (YYYY-MM-DD) in the entries' own project zone. */
    readonly dateKey: string
    readonly projectId: string
    readonly projectName: string
    readonly timeZone: string
    /** A representative instant for formatting the day label. */
    readonly instant: number
    readonly entries: readonly ShareCalendarEntry[]
}

export interface ShareReportChannelCount {
    readonly channelName: string
    /** The platform contract id behind the channel, for its mark; null for a manual channel. */
    readonly platform: string | null
    readonly count: number
}

/** A best post with what the report row shows beside its metric. */
export interface ShareReportTopPost extends WeeklyDigestTopPost {
    /** The project that owns the post, for media delivery URLs. */
    readonly projectId: string | null
    readonly platform: string | null
    /** The post's first image, when it has one, for the row's thumbnail. */
    readonly media: ShareLinkPublicationMedia | null
}

export interface ShareReportDayCount {
    /** The civil date (YYYY-MM-DD) in the report's zone. */
    readonly dateKey: string
    readonly count: number
}

export type ProjectShareLinkView =
    | {
          readonly state: 'revoked'
          readonly identity: ShareLinkPageIdentity
      }
    | {
          readonly state: 'expired'
          readonly identity: ShareLinkPageIdentity
      }
    | {
          readonly state: 'calendar'
          readonly identity: ShareLinkPageIdentity
          readonly linkId: string
          readonly label: string
          readonly includeDrafts: boolean
          readonly expiresAt: number | null
          /** The first scope project's zone, used for the window label; UTC when empty. */
          readonly timeZone: string
          readonly window: { readonly from: number; readonly to: number }
          readonly projects: readonly { readonly projectId: string; readonly projectName: string }[]
          readonly days: readonly ShareCalendarDay[]
          /** Undated drafts, only when the sharer opted in. */
          readonly drafts: readonly ShareCalendarEntry[]
      }
    | {
          readonly state: 'report'
          readonly identity: ShareLinkPageIdentity
          readonly linkId: string
          readonly label: string
          readonly expiresAt: number | null
          /** The first scope project's zone, used for the period label; UTC when empty. */
          readonly timeZone: string
          readonly period: { readonly from: number; readonly to: number; readonly days: number }
          readonly projects: readonly { readonly projectId: string; readonly projectName: string }[]
          readonly published: {
              readonly total: number
              readonly channels: readonly ShareReportChannelCount[]
          }
          /** The measured engagement the period's publications received, all metrics together. */
          readonly interactions: number
          /** Published publications bucketed by civil day in the report's zone, for the sparkline. */
          readonly perDay: readonly ShareReportDayCount[]
          readonly waiting: {
              readonly failed: number
              readonly ambiguous: number
              readonly manualDue: number
          }
          readonly planned: { readonly scheduled: number; readonly toConfirm: number }
          readonly topPosts: readonly ShareReportTopPost[]
      }

export interface ShareLinkPublicationMedia {
    readonly assetId: string
    readonly representationId: string
    readonly accessibilityText: string | null
    readonly contentType: string | null
    readonly family: string | null
    readonly height: number | null
    readonly width: number | null
}

export type ShareLinkPublicationView =
    | {
          readonly state: 'ready'
          readonly identity: ShareLinkPageIdentity
          readonly projectId: string
          readonly postTitle: string
          readonly channelName: string
          readonly platform: string | null
          readonly headline: string | null
          readonly body: string
          readonly media: readonly ShareLinkPublicationMedia[]
          readonly scheduledAt: number | null
          readonly publicationState: string
          readonly projectName: string
          readonly timeZone: string
      }
    | {
          readonly state: 'revoked' | 'expired' | 'notFound'
          readonly identity: ShareLinkPageIdentity | null
      }

export interface ProjectShareLinkStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadPublicationEditorState: (
        projectId: string,
        publicationId: string
    ) => Promise<PublicationEditorState | null>
    readonly insertAuditEvent: (input: {
        readonly id: string
        readonly projectId: string
        readonly actorId: string
        readonly action: string
        readonly entityType: string
        readonly entityId: string
        readonly metadataJson: string | null
        readonly createdAt: number
    }) => Promise<unknown>
}

interface ShareLinkDbRow {
    readonly id: string
    readonly kind: ProjectShareLinkKind
    readonly projectId: string | null
    readonly workspaceId: string | null
    readonly clientId: string | null
    readonly label: string
    readonly expiresAt: number | null
    readonly includeDrafts: number
    readonly periodDays: number | null
    readonly revokedAt: number | null
    readonly revokedByUserId: string | null
    readonly createdByUserId: string
    readonly createdAt: number
    readonly updatedAt: number
}

interface ScopeProjectRow {
    readonly id: string
    readonly name: string
    readonly timeZone: string
}

interface CalendarEntryRow {
    readonly publicationId: string
    readonly postId: string
    readonly projectId: string
    readonly projectName: string
    readonly title: string | null
    readonly channelName: string
    readonly profileJson: string | null
    readonly state: string
    readonly scheduledAt: number | null
    readonly timeZone: string
}

interface ChannelCountRow {
    readonly channelId: string
    readonly channelName: string
    readonly profileJson: string | null
    readonly count: number
}

interface WaitingRow {
    readonly failed: number | null
    readonly ambiguous: number | null
    readonly manualDue: number | null
}

interface UpcomingRow {
    readonly state: string
    readonly count: number
}

interface CandidateRow {
    readonly publicationId: string
    readonly postId: string
    readonly publishedAt: number | null
    readonly title: string | null
    readonly channelName: string
    readonly provider: string | null
    readonly projectId: string
}

interface ObservationRow {
    readonly postdotEntityId: string
    readonly metricName: string
    readonly value: number | null
    readonly availability: string
}

interface MediaRepresentationRow {
    readonly assetId: string
    readonly representationId: string
    readonly contentType: string | null
    readonly family: string | null
    readonly height: number | null
    readonly width: number | null
}

const selectShareLink = `
    select id,
           kind,
           project_id as projectId,
           workspace_id as workspaceId,
           client_id as clientId,
           label,
           expires_at as expiresAt,
           include_drafts as includeDrafts,
           period_days as periodDays,
           revoked_at as revokedAt,
           revoked_by_user_id as revokedByUserId,
           created_by_user_id as createdByUserId,
           created_at as createdAt,
           updated_at as updatedAt
    from project_share_links
`

export function hashShareLinkToken(token: string): string {
    return createHash('sha256').update(token).digest('hex')
}

/** A token is 32 random bytes in URL-safe base64: 256 bits, 43 characters. */
export function isShareLinkToken(token: string): boolean {
    return shareLinkTokenPattern.test(token)
}

function toShareLink(row: ShareLinkDbRow): ProjectShareLink {
    return {
        id: row.id,
        kind: row.kind,
        projectId: row.projectId,
        workspaceId: row.workspaceId,
        clientId: row.clientId,
        label: row.label,
        expiresAt: row.expiresAt,
        includeDrafts: row.includeDrafts === 1,
        periodDays: row.periodDays,
        revokedAt: row.revokedAt,
        revokedByUserId: row.revokedByUserId,
        createdByUserId: row.createdByUserId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function normalizeLabel(value: string): string {
    const label = requireNonBlank(value, 'label').trim()
    if (label.length > shareLinkLabelLimit) {
        throw new DomainInvariantError(
            'invalid_input',
            `The share link label must be at most ${shareLinkLabelLimit} characters`
        )
    }
    return label
}

function normalizeExpiryDays(value: number | null): ProjectShareLinkExpiryDays | null {
    if (value === null) return null
    if (!(projectShareLinkExpiryChoices as readonly number[]).includes(value)) {
        throw new DomainInvariantError(
            'invalid_input',
            'A share link stays valid for 7, 30 or 90 days, or never expires'
        )
    }
    return value as ProjectShareLinkExpiryDays
}

function normalizePeriodDays(
    value: number | null | undefined
): ProjectShareReportPeriodDays | null {
    if (value === null || value === undefined) return null
    if (!(projectShareReportPeriodChoices as readonly number[]).includes(value)) {
        throw new DomainInvariantError('invalid_input', 'A report covers 7, 30 or 90 days')
    }
    return value as ProjectShareReportPeriodDays
}

function constantTimeEqual(left: string, right: string): boolean {
    const leftBytes = Buffer.from(left, 'utf8')
    const rightBytes = Buffer.from(right, 'utf8')
    if (leftBytes.byteLength !== rightBytes.byteLength) return false
    return timingSafeEqual(leftBytes, rightBytes)
}

/** The platform a channel publishes to, derived the way the Studio derives it. */
function platformOf(state: PublicationEditorState): string | null {
    const execution = state.profile.profile.execution
    return execution.kind === 'built_in' ? execution.contractId : null
}

/**
 * The same derivation from a stored profile document, for the rows a share
 * page reads in bulk. The mark a page draws beside a channel is the channel's
 * identity, not its publisher's: a channel published by hand still carries
 * its platform's mark, and a publisher kind is an analytics concept that
 * must not decide what brand a client sees.
 */
function platformFromProfileJson(profileJson: string | null): string | null {
    if (profileJson === null) return null
    try {
        const profile = JSON.parse(profileJson) as {
            readonly execution?: { readonly kind?: string; readonly contractId?: string }
        }
        const execution = profile.execution
        return execution?.kind === 'built_in' && typeof execution.contractId === 'string'
            ? execution.contractId
            : null
    } catch {
        return null
    }
}

/** The destination's own headline, read through the profile's declared binding. */
function readHeadline(state: PublicationEditorState): string | null {
    const binding = state.profile.profile.fieldBindings.find(field => field.semantic === 'headline')
    if (binding === undefined) return null
    const value = readJsonPointer(state.draft.content, binding.path)
    return typeof value === 'string' && value.trim() !== '' ? value : null
}

/** The post's own source text, for a destination that carries no own version. */
function readPostBody(state: PublicationEditorState): string | null {
    const text = state.post.sourceContent.body?.text
    return text !== undefined && text.trim() !== '' ? text : null
}

/** The states a shared page can show a publication in; anything else answers not found. */
const shareablePublicationStates = ['planned', 'scheduled', 'ready', 'published'] as const

const activeProjectPredicate = `
    not exists (
        select 1 from resource_lifecycles
        where kind = 'project'
          and resource_id = projects.id
          and state <> 'active'
    )
`

/** Placeholders for an `in (...)` list of ids starting at the given 1-based index. */
function inPlaceholders(count: number, startIndex: number): string {
    return Array.from({ length: count }, (_, index) => `?${startIndex + index}`).join(', ')
}

export function createProjectShareLinkStore(
    database: DatabaseHandle,
    options: ProjectShareLinkStoreOptions
) {
    const sql = database.sql

    const loadLinkByHashStatement = sql.statement<ShareLinkDbRow, [tokenHash: string]>(
        `${selectShareLink} where token_hash = ?1`
    )
    const loadTokenHashStatement = sql.statement<{ tokenHash: string }, [id: string]>(
        'select token_hash as tokenHash from project_share_links where id = ?1'
    )
    const loadLinkStatement = sql.statement<ShareLinkDbRow, [id: string]>(
        `${selectShareLink} where id = ?1`
    )
    const loadProjectLinksStatement = sql.statement<ShareLinkDbRow, [projectId: string]>(
        `${selectShareLink} where project_id = ?1 order by created_at desc, id`
    )
    const loadClientLinksStatement = sql.statement<
        ShareLinkDbRow,
        [workspaceId: string, clientId: string]
    >(`${selectShareLink} where workspace_id = ?1 and client_id = ?2 order by created_at desc, id`)
    const loadProjectIdentityStatement = sql.statement<ScopeProjectRow, [id: string]>(`
        select id, name, time_zone as timeZone
        from projects
        where id = ?1
    `)
    const loadActiveProjectStatement = sql.statement<ScopeProjectRow, [id: string]>(`
        select id, name, time_zone as timeZone
        from projects
        where id = ?1
          and ${activeProjectPredicate}
    `)
    const loadClientStatement = sql.statement<
        { id: string; name: string; color: number | null; workspaceName: string },
        [workspaceId: string, clientId: string]
    >(`
        select clients.id,
               clients.name,
               clients.color,
               workspaces.name as workspaceName
        from workspace_clients as clients
        inner join workspaces on workspaces.id = clients.workspace_id
        where clients.workspace_id = ?1
          and clients.id = ?2
    `)
    const loadScopeProjectsStatement = sql.statement<
        ScopeProjectRow,
        [workspaceId: string, clientId: string]
    >(`
        select id, name, time_zone as timeZone
        from projects
        where workspace_id = ?1
          and client_id = ?2
          and ${activeProjectPredicate}
        order by name, id
    `)
    const insertLinkStatement = sql.statement<
        { changes: number },
        [
            id: string,
            kind: string,
            projectId: string | null,
            workspaceId: string | null,
            clientId: string | null,
            label: string,
            tokenHash: string,
            expiresAt: number | null,
            includeDrafts: number,
            periodDays: number | null,
            createdByUserId: string,
            createdAt: number,
        ]
    >(`
        insert into project_share_links (
            id, kind, project_id, workspace_id, client_id, label, token_hash,
            expires_at, include_drafts, period_days,
            created_by_user_id, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?12)
    `)
    const revokeLinkStatement = sql.statement<
        { changes: number },
        [revokedAt: number, revokedByUserId: string, updatedAt: number, id: string]
    >(`
        update project_share_links
        set revoked_at = ?1,
            revoked_by_user_id = ?2,
            updated_at = ?3
        where id = ?4
          and revoked_at is null
    `)

    const calendarEntriesStatement = (projectIds: readonly string[]) =>
        sql.statement<
            CalendarEntryRow,
            [...projectIds: string[], from: number, to: number, includeDrafts: number]
        >(
            String.raw`
            select publications.id as publicationId,
                   publications.post_id as postId,
                   publications.project_id as projectId,
                   projects.name as projectName,
                   posts.title as title,
                   channels.name as channelName,
                   profile.profile_json as profileJson,
                   publications.state as state,
                   publications.scheduled_at as scheduledAt,
                   projects.time_zone as timeZone
            from publications
            inner join posts
                on posts.id = publications.post_id
               and posts.project_id = publications.project_id
               and posts.deleted_at is null
            inner join projects on projects.id = publications.project_id
            inner join project_channel_contexts as channels
                on channels.id = publications.channel_id
               and channels.project_id = publications.project_id
            left join channel_profile_versions as profile
                on profile.workspace_id = channels.workspace_id
               and profile.channel_id = channels.id
               and profile.id = channels.profile_version_id
            where publications.project_id in (${inPlaceholders(projectIds.length, 1)})
              and (
                  (publications.state in ('planned', 'scheduled', 'ready')
                   and publications.scheduled_at >= ?${projectIds.length + 1}
                   and publications.scheduled_at < ?${projectIds.length + 2})
                  or (publications.state = 'draft' and ?${projectIds.length + 3} = 1)
              )
            order by publications.scheduled_at is null, publications.scheduled_at, publications.id
            limit ${shareCalendarEntryLimit + 1}
            `
        )
    const publishedChannelsStatement = (projectIds: readonly string[]) =>
        sql.statement<ChannelCountRow, [...projectIds: string[], from: number, to: number]>(
            String.raw`
            select channels.id as channelId,
                   channels.name as channelName,
                   profile.profile_json as profileJson,
                   count(*) as count
            from publications
            inner join project_channel_contexts as channels
                on channels.id = publications.channel_id
               and channels.project_id = publications.project_id
            left join channel_profile_versions as profile
                on profile.workspace_id = channels.workspace_id
               and profile.channel_id = channels.id
               and profile.id = channels.profile_version_id
            where publications.project_id in (${inPlaceholders(projectIds.length, 1)})
              and ${visiblePublication}
              and publications.state = 'published'
              and publications.published_at >= ?${projectIds.length + 1}
              and publications.published_at < ?${projectIds.length + 2}
              and publications.imported_at is null
            group by channels.id, channels.name, profile.profile_json
            order by count desc, channels.name
            `
        )
    const waitingStatement = (projectIds: readonly string[]) =>
        sql.statement<WaitingRow, [...projectIds: string[], now: number]>(String.raw`
            select sum(case when state = 'failed' then 1 else 0 end) as failed,
                   sum(case when state = 'ambiguous' and delivery_mode = 'automatic' then 1 else 0 end) as ambiguous,
                   sum(case when delivery_mode = 'manual' and state = 'scheduled' and scheduled_at <= ?${projectIds.length + 1} then 1 else 0 end) as manualDue
            from publications
            where project_id in (${inPlaceholders(projectIds.length, 1)})
              and ${visiblePublication}
        `)
    const upcomingStatement = (projectIds: readonly string[]) =>
        sql.statement<UpcomingRow, [...projectIds: string[], from: number, to: number]>(
            String.raw`
            select state, count(*) as count
            from publications
            where project_id in (${inPlaceholders(projectIds.length, 1)})
              and ${visiblePublication}
              and state in ('scheduled', 'planned')
              and scheduled_at >= ?${projectIds.length + 1}
              and scheduled_at < ?${projectIds.length + 2}
            group by state
            `
        )
    const candidateStatement = (projectIds: readonly string[]) =>
        sql.statement<CandidateRow, [...projectIds: string[], from: number, to: number]>(
            String.raw`
            select publications.id as publicationId,
                   publications.post_id as postId,
                   publications.published_at as publishedAt,
                   publications.project_id as projectId,
                   posts.title as title,
                   channels.name as channelName,
                   publishers.kind as provider
            from publications
            inner join posts
                on posts.id = publications.post_id
               and posts.project_id = publications.project_id
               and posts.deleted_at is null
            inner join project_channel_contexts as channels
                on channels.id = publications.channel_id
               and channels.project_id = publications.project_id
            left join project_publisher_contexts as publishers
                on publishers.project_id = publications.project_id
               and publishers.channel_id = publications.channel_id
            where publications.project_id in (${inPlaceholders(projectIds.length, 1)})
              and publications.state = 'published'
              and publications.published_at >= ?${projectIds.length + 1}
              and publications.published_at < ?${projectIds.length + 2}
              and publications.imported_at is null
            order by publications.published_at desc, publications.id
            limit 200
            `
        )
    /** The published instants of the period, bucketed into civil days by the caller. */
    const publishedInstantsStatement = (projectIds: readonly string[]) =>
        sql.statement<
            { readonly publishedAt: number },
            [...projectIds: string[], from: number, to: number]
        >(
            String.raw`
            select publications.published_at as publishedAt
            from publications
            where publications.project_id in (${inPlaceholders(projectIds.length, 1)})
              and ${visiblePublication}
              and publications.state = 'published'
              and publications.published_at >= ?${projectIds.length + 1}
              and publications.published_at < ?${projectIds.length + 2}
              and publications.imported_at is null
            order by publications.published_at
            limit ${shareReportDayRowLimit}
            `
        )
    const latestObservationsStatement = (publicationIds: readonly string[]) =>
        sql.statement<ObservationRow, [projectId: string, provider: string, ...string[]]>(
            String.raw`
            with ranked as (
                select postdot_entity_id as postdotEntityId,
                       metric_name as metricName,
                       value,
                       availability,
                       row_number() over (
                           partition by postdot_entity_id, metric_name
                           order by fetched_at desc, id desc
                       ) as rowRank
                from provider_analytics_observations
                where project_id = ?1
                  and provider = ?2
                  and subject_type = 'content'
                  and postdot_entity_type = 'publication'
                  and postdot_entity_id in (${inPlaceholders(publicationIds.length, 3)})
            )
            select postdotEntityId, metricName, value, availability
            from ranked
            where rowRank = 1
            `
        )
    const loadMediaRepresentationStatement = sql.statement<
        MediaRepresentationRow,
        [projectId: string, assetId: string]
    >(`
        select representations.id as representationId,
               representations.asset_id as assetId,
               representations.detected_content_type as contentType,
               representations.family,
               representations.height,
               representations.width
        from media_representations as representations
        inner join media_assets
            on media_assets.project_id = representations.project_id
           and media_assets.id = representations.asset_id
        where representations.project_id = ?1
          and representations.asset_id = ?2
          and representations.state = 'ready'
          and media_assets.state <> 'deleted'
          and media_assets.archived_at is null
        order by case when representations.kind = 'original' then 0 else 1 end,
                 representations.created_at,
                 representations.id
        limit 1
    `)

    async function loadLinkByToken(token: string): Promise<ShareLinkDbRow | null> {
        if (!isShareLinkToken(token)) return null
        const tokenHash = hashShareLinkToken(token)
        const row = await loadLinkByHashStatement.get(tokenHash)
        if (row === null) return null
        // The index found the row by its hash; the comparison stays constant time
        // so no later change can leak the stored value through timing.
        const stored = await loadTokenHashStatement.get(row.id)
        if (stored === null || !constantTimeEqual(stored.tokenHash, tokenHash)) return null
        return row
    }

    /** The active projects a link reads, in a stable order; empty when none remain. */
    async function scopeProjects(row: ShareLinkDbRow): Promise<readonly ScopeProjectRow[]> {
        if (row.projectId !== null) {
            const project = await loadActiveProjectStatement.get(row.projectId)
            return project === null ? [] : [project]
        }
        return await loadScopeProjectsStatement.all(row.workspaceId!, row.clientId!)
    }

    async function identity(row: ShareLinkDbRow): Promise<ShareLinkPageIdentity | null> {
        if (row.projectId !== null) {
            const project = await loadProjectIdentityStatement.get(row.projectId)
            if (project === null) return null
            return { title: project.name, subtitle: null, color: null }
        }
        const client = await loadClientStatement.get(row.workspaceId!, row.clientId!)
        if (client === null) return null
        return { title: client.name, subtitle: client.workspaceName, color: client.color }
    }

    function toEntry(row: CalendarEntryRow): ShareCalendarEntry {
        return {
            publicationId: row.publicationId,
            postId: row.postId,
            projectId: row.projectId,
            projectName: row.projectName,
            title: row.title,
            channelName: row.channelName,
            platform: platformFromProfileJson(row.profileJson),
            state:
                row.state === 'draft' ? 'draft' : row.state === 'planned' ? 'planned' : 'scheduled',
            scheduledAt: row.scheduledAt,
            timeZone: row.timeZone,
        }
    }

    function groupDays(entries: readonly ShareCalendarEntry[]): readonly ShareCalendarDay[] {
        const days = new Map<
            string,
            {
                dateKey: string
                projectId: string
                projectName: string
                timeZone: string
                instant: number
                entries: ShareCalendarEntry[]
            }
        >()
        for (const entry of entries) {
            if (entry.scheduledAt === null) continue
            const dateKey = weeklyDigestLocalDate(entry.scheduledAt, entry.timeZone)
            const key = `${entry.projectId}:${dateKey}`
            const existing = days.get(key)
            if (existing === undefined) {
                days.set(key, {
                    dateKey,
                    projectId: entry.projectId,
                    projectName: entry.projectName,
                    timeZone: entry.timeZone,
                    instant: entry.scheduledAt,
                    entries: [entry],
                })
            } else {
                existing.entries.push(entry)
            }
        }
        return [...days.values()]
    }

    async function insertAudit(
        projectId: string,
        subjectId: string,
        action: string,
        entityId: string,
        metadataJson: string,
        createdAt: number
    ): Promise<void> {
        const actor = await options.loadActor(projectId, subjectId)
        if (actor === null) return
        await options.insertAuditEvent({
            id: options.createId(),
            projectId,
            actorId: actor.id,
            action,
            entityType: 'project',
            entityId,
            metadataJson,
            createdAt,
        })
    }

    /**
     * The report's top posts and its engagement total, projected with the
     * digest's own core functions. The link token is the capability for these
     * reads, so the observations are read scoped to the link's projects
     * without a member subject, the same way a review link reads the
     * publication it shares.
     */
    async function topPostsFor(rows: readonly CandidateRow[]): Promise<{
        readonly topPosts: readonly WeeklyDigestTopPost[]
        readonly interactions: number
    }> {
        const byProjectProvider = new Map<string, Map<string, CandidateRow[]>>()
        for (const row of rows) {
            if (row.provider === null) continue
            const byProvider =
                byProjectProvider.get(row.projectId) ?? new Map<string, CandidateRow[]>()
            const list = byProvider.get(row.provider) ?? []
            list.push(row)
            byProvider.set(row.provider, list)
            byProjectProvider.set(row.projectId, byProvider)
        }
        const metrics = new Map<string, { metricName: string; value: number | null }[]>()
        let interactions = 0
        for (const [projectId, byProvider] of byProjectProvider) {
            for (const [provider, providerRows] of byProvider) {
                const ids = [...new Set(providerRows.map(row => row.publicationId))]
                for (let index = 0; index < ids.length; index += 100) {
                    const page = ids.slice(index, index + 100)
                    if (page.length === 0) continue
                    const observations = await latestObservationsStatement(page).all(
                        projectId,
                        provider,
                        ...page
                    )
                    for (const observation of observations) {
                        const measured =
                            observation.availability === 'measured' ? observation.value : null
                        const list = metrics.get(observation.postdotEntityId) ?? []
                        list.push({ metricName: observation.metricName, value: measured })
                        metrics.set(observation.postdotEntityId, list)
                        // The KPI strip totals the same shared engagement vocabulary
                        // the digest ranks with, never a provider's own scale.
                        if (
                            measured !== null &&
                            weeklyDigestEngagementLabel(observation.metricName) !== null
                        ) {
                            interactions += measured
                        }
                    }
                }
            }
        }
        const candidates: WeeklyDigestCandidate[] = rows.map(row => ({
            postId: row.postId,
            publicationId: row.publicationId,
            title: row.title,
            channelName: row.channelName,
            publishedAt: row.publishedAt ?? 0,
            metrics: metrics.get(row.publicationId) ?? [],
        }))
        return { topPosts: [...selectWeeklyDigestTopPosts(candidates)], interactions }
    }

    /**
     * What a best-post row shows beside its metric: the channel's platform and
     * the post's first image. Reads go through the same editor state the
     * preview uses, scoped to the link's projects by the caller's rows.
     */
    async function topPostDetails(
        topPosts: readonly WeeklyDigestTopPost[],
        rows: readonly CandidateRow[]
    ): Promise<readonly ShareReportTopPost[]> {
        const projectOf = new Map(rows.map(row => [row.publicationId, row.projectId]))
        const detailed: ShareReportTopPost[] = []
        for (const post of topPosts) {
            const projectId = projectOf.get(post.publicationId)
            if (projectId === undefined) {
                detailed.push({ ...post, projectId: null, platform: null, media: null })
                continue
            }
            const editor = await options.loadPublicationEditorState(projectId, post.publicationId)
            if (editor === null) {
                detailed.push({ ...post, projectId, platform: null, media: null })
                continue
            }
            let media: ShareLinkPublicationMedia | null = null
            for (const reference of extractTargetMediaReferences(
                editor.profile.profile,
                editor.draft.content
            )) {
                const representation = await loadMediaRepresentationStatement.get(
                    projectId,
                    reference.assetId
                )
                if (representation === null) continue
                if (
                    media === null ||
                    (representation.family === 'image' && media.family !== 'image')
                ) {
                    media = {
                        assetId: representation.assetId,
                        representationId: representation.representationId,
                        accessibilityText: reference.accessibilityText,
                        contentType: representation.contentType,
                        family: representation.family,
                        height: representation.height,
                        width: representation.width,
                    }
                }
                if (media.family === 'image') break
            }
            detailed.push({ ...post, projectId, platform: platformOf(editor), media })
        }
        return detailed
    }

    return {
        /**
         * A project calendar link. The route checks the editor role; here the
         * project must exist, be active, and the creator must resolve to one of
         * its actors, exactly like a review link.
         */
        async createProjectShareLink(
            input: CreateProjectShareLinkInput
        ): Promise<{ readonly link: ProjectShareLink; readonly token: string } | null> {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                const project = await loadActiveProjectStatement.get(projectId)
                if (project === null) return null
                const actor = await options.loadActor(projectId, subjectId)
                if (actor === null) return null
                const createdAt = requireTimestamp(options.now(), 'now')
                const expiresInDays = normalizeExpiryDays(input.expiresInDays)
                const id = requireNonBlank(options.createId(), 'share link id')
                const token = randomBytes(32).toString('base64url')
                const expiresAt =
                    expiresInDays === null ? null : createdAt + expiresInDays * 24 * 60 * 60 * 1_000
                await insertLinkStatement.run(
                    id,
                    'calendar',
                    projectId,
                    null,
                    null,
                    normalizeLabel(input.label),
                    hashShareLinkToken(token),
                    expiresAt,
                    input.includeDrafts ? 1 : 0,
                    null,
                    subjectId,
                    createdAt
                )
                const row = await loadLinkStatement.get(id)
                if (row === null) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not load share link ${id} after creation`
                    )
                }
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId,
                    actorId: actor.id,
                    action: 'project.share_link_created',
                    entityType: 'project',
                    entityId: projectId,
                    metadataJson: JSON.stringify({
                        shareLinkId: id,
                        kind: 'calendar',
                        label: row.label,
                        expiresAt,
                        includeDrafts: row.includeDrafts === 1,
                    }),
                    createdAt,
                })
                return { link: toShareLink(row), token }
            }, 'immediate')
        },

        /**
         * A client-group link, calendar or report. The route checks the
         * workspace manager role; here the client must belong to the workspace.
         * The audit event lands on each in-scope project where the creator
         * resolves to an actor; a workspace manager who is not a member of a
         * project leaves no event there rather than inventing an actor.
         */
        async createClientShareLink(
            input: CreateClientShareLinkInput
        ): Promise<{ readonly link: ProjectShareLink; readonly token: string } | null> {
            return database.sql.transaction(async () => {
                const workspaceId = requireNonBlank(input.workspaceId, 'workspaceId')
                const clientId = requireNonBlank(input.clientId, 'clientId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                const client = await loadClientStatement.get(workspaceId, clientId)
                if (client === null) return null
                const kind = input.kind
                const periodDays = normalizePeriodDays(input.periodDays)
                if (kind === 'report' && periodDays === null) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        'A report link needs a period of 7, 30 or 90 days'
                    )
                }
                if (kind === 'calendar' && periodDays !== null) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        'A calendar link carries no report period'
                    )
                }
                const createdAt = requireTimestamp(options.now(), 'now')
                const expiresInDays = normalizeExpiryDays(input.expiresInDays)
                const id = requireNonBlank(options.createId(), 'share link id')
                const token = randomBytes(32).toString('base64url')
                const expiresAt =
                    expiresInDays === null ? null : createdAt + expiresInDays * 24 * 60 * 60 * 1_000
                await insertLinkStatement.run(
                    id,
                    kind,
                    null,
                    workspaceId,
                    clientId,
                    normalizeLabel(input.label),
                    hashShareLinkToken(token),
                    expiresAt,
                    kind === 'calendar' && input.includeDrafts ? 1 : 0,
                    periodDays,
                    subjectId,
                    createdAt
                )
                const row = await loadLinkStatement.get(id)
                if (row === null) {
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not load share link ${id} after creation`
                    )
                }
                const projects = await loadScopeProjectsStatement.all(workspaceId, clientId)
                for (const project of projects) {
                    await insertAudit(
                        project.id,
                        subjectId,
                        'project.share_link_created',
                        project.id,
                        JSON.stringify({
                            shareLinkId: id,
                            kind,
                            label: row.label,
                            clientId,
                            expiresAt,
                            periodDays,
                        }),
                        createdAt
                    )
                }
                return { link: toShareLink(row), token }
            }, 'immediate')
        },

        async listProjectShareLinks(
            projectId: string,
            subjectId: string
        ): Promise<readonly ProjectShareLink[] | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                if ((await options.loadActor(normalizedProjectId, subjectId)) === null) return null
                const rows = await loadProjectLinksStatement.all(normalizedProjectId)
                return rows.map(toShareLink)
            }, 'deferred')
        },

        async listClientShareLinks(
            workspaceId: string,
            clientId: string
        ): Promise<readonly ProjectShareLink[]> {
            const rows = await loadClientLinksStatement.all(
                requireNonBlank(workspaceId, 'workspaceId'),
                requireNonBlank(clientId, 'clientId')
            )
            return rows.map(toShareLink)
        },

        async revokeProjectShareLink(input: {
            readonly projectId: string
            readonly shareLinkId: string
            readonly subjectId: string
        }): Promise<ProjectShareLink | null> {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const shareLinkId = requireNonBlank(input.shareLinkId, 'shareLinkId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                const actor = await options.loadActor(projectId, subjectId)
                if (actor === null) return null
                const row = await loadLinkStatement.get(shareLinkId)
                if (row === null || row.projectId !== projectId) return null
                const revokedAt = requireTimestamp(options.now(), 'now')
                const result = await revokeLinkStatement.run(
                    revokedAt,
                    subjectId,
                    revokedAt,
                    shareLinkId
                )
                if (result.changes !== 1) {
                    throw new DomainInvariantError(
                        'invalid_transition',
                        'Only a link that is still active can be revoked'
                    )
                }
                await options.insertAuditEvent({
                    id: options.createId(),
                    projectId,
                    actorId: actor.id,
                    action: 'project.share_link_revoked',
                    entityType: 'project',
                    entityId: projectId,
                    metadataJson: JSON.stringify({ shareLinkId, label: row.label }),
                    createdAt: revokedAt,
                })
                return {
                    ...toShareLink(row),
                    revokedAt,
                    revokedByUserId: subjectId,
                    updatedAt: revokedAt,
                }
            }, 'immediate')
        },

        async revokeClientShareLink(input: {
            readonly workspaceId: string
            readonly clientId: string
            readonly shareLinkId: string
            readonly subjectId: string
        }): Promise<ProjectShareLink | null> {
            return database.sql.transaction(async () => {
                const workspaceId = requireNonBlank(input.workspaceId, 'workspaceId')
                const clientId = requireNonBlank(input.clientId, 'clientId')
                const shareLinkId = requireNonBlank(input.shareLinkId, 'shareLinkId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                const row = await loadLinkStatement.get(shareLinkId)
                if (row === null || row.workspaceId !== workspaceId || row.clientId !== clientId) {
                    return null
                }
                const revokedAt = requireTimestamp(options.now(), 'now')
                const result = await revokeLinkStatement.run(
                    revokedAt,
                    subjectId,
                    revokedAt,
                    shareLinkId
                )
                if (result.changes !== 1) {
                    throw new DomainInvariantError(
                        'invalid_transition',
                        'Only a link that is still active can be revoked'
                    )
                }
                const projects = await loadScopeProjectsStatement.all(workspaceId, clientId)
                for (const project of projects) {
                    await insertAudit(
                        project.id,
                        subjectId,
                        'project.share_link_revoked',
                        project.id,
                        JSON.stringify({ shareLinkId, label: row.label, clientId }),
                        revokedAt
                    )
                }
                return {
                    ...toShareLink(row),
                    revokedAt,
                    revokedByUserId: subjectId,
                    updatedAt: revokedAt,
                }
            }, 'immediate')
        },

        /**
         * The link's scope and creator, for the public page's right recheck:
         * the page refuses the link when the creator no longer holds the right
         * that created it, without loading any content first.
         */
        async loadProjectShareLinkScope(token: string): Promise<{
            readonly kind: ProjectShareLinkKind
            readonly projectId: string | null
            readonly workspaceId: string | null
            readonly createdByUserId: string
            readonly state: ReturnType<typeof projectShareLinkState>
            /** The first scope project's zone, for civil window alignment; UTC when empty. */
            readonly timeZone: string
        } | null> {
            const row = await loadLinkByToken(token)
            if (row === null) return null
            const now = requireTimestamp(options.now(), 'now')
            const projects = await scopeProjects(row)
            return {
                kind: row.kind,
                projectId: row.projectId,
                workspaceId: row.workspaceId,
                createdByUserId: row.createdByUserId,
                state: projectShareLinkState(toShareLink(row), now),
                timeZone: projects[0]?.timeZone ?? 'UTC',
            }
        },

        /**
         * What the public page may show for one token: the calendar window, the
         * report, or the reason the link no longer leads anywhere. The creator's
         * current right is rechecked by the page route, not here.
         */
        async loadProjectShareLinkView(input: {
            readonly token: string
            readonly from: number
            readonly to: number
        }): Promise<ProjectShareLinkView | null> {
            const row = await loadLinkByToken(input.token)
            if (row === null) return null
            const pageIdentity = await identity(row)
            if (pageIdentity === null) return null
            const now = requireTimestamp(options.now(), 'now')
            const state = projectShareLinkState(toShareLink(row), now)
            if (state === 'revoked') return { state: 'revoked', identity: pageIdentity }
            if (state === 'expired') return { state: 'expired', identity: pageIdentity }
            const projects = await scopeProjects(row)
            const projectIds = projects.map(project => project.id)
            if (row.kind === 'calendar') {
                const from = requireTimestamp(input.from, 'from')
                const to = requireTimestamp(input.to, 'to')
                const rows =
                    projectIds.length === 0
                        ? []
                        : await calendarEntriesStatement(projectIds).all(
                              ...projectIds,
                              from,
                              to,
                              row.includeDrafts
                          )
                const entries = rows.slice(0, shareCalendarEntryLimit).map(toEntry)
                const dated = entries.filter(entry => entry.scheduledAt !== null)
                const drafts = entries.filter(entry => entry.scheduledAt === null)
                return {
                    state: 'calendar',
                    identity: pageIdentity,
                    linkId: row.id,
                    label: row.label,
                    includeDrafts: row.includeDrafts === 1,
                    expiresAt: row.expiresAt,
                    timeZone: projects[0]?.timeZone ?? 'UTC',
                    window: { from, to },
                    projects: projects.map(project => ({
                        projectId: project.id,
                        projectName: project.name,
                    })),
                    days: groupDays(dated),
                    drafts,
                }
            }
            // Report: the chosen period ending now, projected like the weekly digest.
            const periodDays = row.periodDays ?? 7
            const to = now
            const from = to - periodDays * 24 * 60 * 60 * 1_000
            const upcomingTo = to + shareReportUpcomingDays * 24 * 60 * 60 * 1_000
            if (projectIds.length === 0) {
                return {
                    state: 'report',
                    identity: pageIdentity,
                    linkId: row.id,
                    label: row.label,
                    expiresAt: row.expiresAt,
                    timeZone: 'UTC',
                    period: { from, to, days: periodDays },
                    projects: [],
                    published: { total: 0, channels: [] },
                    interactions: 0,
                    perDay: [],
                    waiting: { failed: 0, ambiguous: 0, manualDue: 0 },
                    planned: { scheduled: 0, toConfirm: 0 },
                    topPosts: [],
                }
            }
            const timeZone = projects[0]?.timeZone ?? 'UTC'
            const channelRows = await publishedChannelsStatement(projectIds).all(
                ...projectIds,
                from,
                to
            )
            const waiting = (await waitingStatement(projectIds).get(...projectIds, now)) ?? {
                failed: null,
                ambiguous: null,
                manualDue: null,
            }
            const upcoming = await upcomingStatement(projectIds).all(...projectIds, to, upcomingTo)
            const candidateRows = await candidateStatement(projectIds).all(...projectIds, from, to)
            const { topPosts, interactions } = await topPostsFor(candidateRows)
            const detailedTopPosts = await topPostDetails(topPosts, candidateRows)
            const instantRows = await publishedInstantsStatement(projectIds).all(
                ...projectIds,
                from,
                to
            )
            const perDay = new Map<string, number>()
            for (const instant of instantRows) {
                if (instant.publishedAt === null) continue
                const dateKey = weeklyDigestLocalDate(instant.publishedAt, timeZone)
                perDay.set(dateKey, (perDay.get(dateKey) ?? 0) + 1)
            }
            return {
                state: 'report',
                identity: pageIdentity,
                linkId: row.id,
                label: row.label,
                expiresAt: row.expiresAt,
                timeZone,
                period: { from, to, days: periodDays },
                projects: projects.map(project => ({
                    projectId: project.id,
                    projectName: project.name,
                })),
                published: {
                    total: channelRows.reduce((total, channel) => total + Number(channel.count), 0),
                    channels: channelRows.map(channel => ({
                        channelName: channel.channelName,
                        platform: platformFromProfileJson(channel.profileJson),
                        count: Number(channel.count),
                    })),
                },
                interactions,
                perDay: [...perDay.entries()]
                    .map(([dateKey, count]) => ({ dateKey, count }))
                    .sort((left, right) => left.dateKey.localeCompare(right.dateKey)),
                waiting: {
                    failed: Number(waiting.failed ?? 0),
                    ambiguous: Number(waiting.ambiguous ?? 0),
                    manualDue: Number(waiting.manualDue ?? 0),
                },
                planned: {
                    scheduled: Number(
                        upcoming.find(upcomingRow => upcomingRow.state === 'scheduled')?.count ?? 0
                    ),
                    toConfirm: Number(
                        upcoming.find(upcomingRow => upcomingRow.state === 'planned')?.count ?? 0
                    ),
                },
                topPosts: detailedTopPosts,
            }
        },

        /**
         * The platform-true preview behind one calendar entry or report post.
         * A publication outside the link's scope answers not found, so the
         * token never becomes a read primitive over other projects.
         */
        async loadProjectShareLinkPublicationView(input: {
            readonly token: string
            readonly publicationId: string
        }): Promise<ShareLinkPublicationView | null> {
            const row = await loadLinkByToken(input.token)
            if (row === null) return null
            const pageIdentity = await identity(row)
            const now = requireTimestamp(options.now(), 'now')
            const state = projectShareLinkState(toShareLink(row), now)
            if (state === 'revoked') return { state: 'revoked', identity: pageIdentity }
            if (state === 'expired') return { state: 'expired', identity: pageIdentity }
            if (pageIdentity === null) return { state: 'notFound', identity: null }
            const publicationId = requireNonBlank(input.publicationId, 'publicationId')
            const projects = await scopeProjects(row)
            for (const scopeProject of projects) {
                const editor = await options.loadPublicationEditorState(
                    scopeProject.id,
                    publicationId
                )
                if (editor === null) continue
                const publicationState = editor.publication.state
                const allowed =
                    (shareablePublicationStates as readonly string[]).includes(publicationState) ||
                    (publicationState === 'draft' && row.includeDrafts === 1)
                if (!allowed) return { state: 'notFound', identity: pageIdentity }
                const body =
                    readPrimaryTargetText(editor.profile.profile, editor.draft.content) ??
                    readPostBody(editor) ??
                    ''
                const media: ShareLinkPublicationMedia[] = []
                for (const reference of extractTargetMediaReferences(
                    editor.profile.profile,
                    editor.draft.content
                )) {
                    const representation = await loadMediaRepresentationStatement.get(
                        scopeProject.id,
                        reference.assetId
                    )
                    if (representation === null) continue
                    media.push({
                        assetId: representation.assetId,
                        representationId: representation.representationId,
                        accessibilityText: reference.accessibilityText,
                        contentType: representation.contentType,
                        family: representation.family,
                        height: representation.height,
                        width: representation.width,
                    })
                }
                return {
                    state: 'ready',
                    identity: pageIdentity,
                    projectId: scopeProject.id,
                    postTitle: editor.post.title ?? '',
                    channelName: editor.channel.name,
                    platform: platformOf(editor),
                    headline: readHeadline(editor),
                    body,
                    media,
                    scheduledAt: editor.publication.scheduledAt,
                    publicationState,
                    projectName: scopeProject.name,
                    timeZone: scopeProject.timeZone,
                }
            }
            return { state: 'notFound', identity: pageIdentity }
        },
    }
}
