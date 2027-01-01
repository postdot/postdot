import {
    DomainInvariantError,
    createWeeklyDigestSchedule,
    isWeeklyDigestPayload,
    nextWeeklyDigestInstant,
    requireNonBlank,
    requireTimestamp,
    selectWeeklyDigestTopPosts,
    weeklyDigestDefaultHour,
    weeklyDigestDefaultWeekday,
    weeklyDigestNextRange,
    weeklyDigestRange,
    weeklyDigestWeekStart,
    type ExternalEffectOutcome,
    type ExpiredClaimRecovery,
    type PersistedEffectOutcome,
    type PersonalNotificationChannel,
    type WeeklyDigestCandidate,
    type WeeklyDigestSchedule,
    type WeeklyDigestSnapshot,
} from '@postdot/core'

import { createAccessStore } from './access-store'
import type { DatabaseHandle } from './client'
import { defineTransaction } from './client'
import type {
    PersonalDeliveryState,
    PersonalNotificationDelivery,
} from './personal-notification-store'
import { createProviderAnalyticsStore, maximumKnownContentLimit } from './provider-analytics-store'
import { chunksOf } from './sql/sequential'
import { visiblePublication } from './visible-publication'

/**
 * The weekly digest's own durable outbox (ADR-038, ADR-039).
 *
 * A digest is planned per member, project and week rather than projected from a project fact, so
 * it carries a week key instead of a source event. The unique index over
 * (user_id, channel, project_id, week_start) is the idempotency fence: planning the same week
 * again changes nothing, which is what makes a restart safe.
 */

export interface WeeklyDigestSettings {
    readonly schedule: WeeklyDigestSchedule
    /** The schedule was chosen by the member; false means the documented default applies. */
    readonly chosen: boolean
}

export interface WeeklyDigestChannelSubscription {
    readonly channel: PersonalNotificationChannel
    readonly configuration: Readonly<Record<string, string>>
    readonly secretId: string | null
}

export interface WeeklyDigestSubscriber {
    readonly userId: string
    readonly schedule: WeeklyDigestSchedule
    readonly channels: readonly WeeklyDigestChannelSubscription[]
}

export interface WeeklyDigestReadableProject {
    readonly projectId: string
    readonly projectName: string
}

export interface WeeklyDigestPlanInput {
    readonly userId: string
    readonly channel: PersonalNotificationChannel
    readonly projectId: string
    readonly weekStart: string
    readonly configuration: Readonly<Record<string, string>>
    readonly secretId: string | null
    readonly payload: string
    readonly now: number
}

export interface WeeklyDigestEnqueued {
    readonly userId: string
    readonly channel: PersonalNotificationChannel
    readonly projectId: string
    readonly weekStart: string
}

export interface WeeklyDigestStoreOptions {
    readonly channelIds: readonly string[]
    readonly emailChannelId: string
    readonly createId?: () => string
    readonly now?: () => number
}

interface ScheduleRow {
    readonly weekday: number
    readonly hour: number
    readonly timeZone: string
}

interface SubscriptionRow {
    readonly userId: string
    readonly channel: PersonalNotificationChannel
    readonly configurationJson: string | null
    readonly secretId: string | null
    readonly weekday: number | null
    readonly hour: number | null
    readonly timeZone: string | null
    readonly verified: number
}

interface DeliveryRow {
    readonly id: string
    readonly userId: string
    readonly channel: PersonalNotificationChannel
    readonly projectId: string
    readonly weekStart: string
    readonly secretId: string | null
    readonly configurationJson: string
    readonly payloadJson: string
    readonly state: PersonalDeliveryState
    readonly attemptCount: number
    readonly nextAttemptAt: number
    readonly leaseToken: string | null
    readonly leaseExpiresAt: number | null
    readonly effectStartedAt: number | null
    readonly deliveredAt: number | null
    readonly failedAt: number | null
    readonly ambiguousAt: number | null
    readonly externalId: string | null
    readonly lastError: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface ChannelCountRow {
    readonly channelId: string
    readonly channelName: string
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
}

const digestTitle = 'Weekly digest'
const digestBody = 'Your project’s week in publishing and performance.'
const digestUrlPath = (projectId: string) =>
    `/dashboard/projects/${encodeURIComponent(projectId)}/performance`

export function createWeeklyDigestStore(
    database: DatabaseHandle,
    options: WeeklyDigestStoreOptions
) {
    const sql = database.sql
    const createId = options.createId ?? (() => crypto.randomUUID())
    const now = options.now ?? Date.now
    const access = createAccessStore(database)
    const providerAnalytics = createProviderAnalyticsStore(database)
    const channelIds = options.channelIds.map(channel => requireNonBlank(channel, 'channel'))
    const emailChannelId = requireNonBlank(options.emailChannelId, 'emailChannelId')

    const loadScheduleStatement = sql.statement<ScheduleRow, [string]>(
        'select weekday, hour, time_zone as timeZone from user_weekly_digest_schedules where user_id = ?1'
    )
    const upsertScheduleStatement = sql.statement<
        void,
        [userId: string, weekday: number, hour: number, timeZone: string, ts: number]
    >(`
        insert into user_weekly_digest_schedules (user_id, weekday, hour, time_zone, created_at, updated_at)
        values (?1, ?2, ?3, ?4, ?5, ?5)
        on conflict(user_id) do update set
            weekday = excluded.weekday,
            hour = excluded.hour,
            time_zone = excluded.time_zone,
            updated_at = excluded.updated_at
    `)
    const listSubscriptionStatement = sql.statement<SubscriptionRow, []>(String.raw`
        select preferences.user_id as userId,
               preferences.channel,
               configs.configuration_json as configurationJson,
               configs.secret_id as secretId,
               schedules.weekday,
               schedules.hour,
               schedules.time_zone as timeZone,
               account.email_verified as verified
        from user_notification_preferences as preferences
        inner join "user" as account
            on account.id = preferences.user_id
           and coalesce(account.banned, 0) = 0
        left join user_weekly_digest_schedules as schedules
            on schedules.user_id = preferences.user_id
        left join user_notification_channel_configs as configs
            on configs.user_id = preferences.user_id
           and configs.channel = preferences.channel
        where preferences.event_kind = 'weekly_digest'
          and preferences.enabled = 1
        order by preferences.user_id, preferences.channel
    `)
    const publishedChannelsStatement = sql.statement<ChannelCountRow, [string, number, number]>(
        String.raw`
        select channels.id as channelId,
               channels.name as channelName,
               count(*) as count
        from publications
        inner join project_channel_contexts as channels
            on channels.id = publications.channel_id
           and channels.project_id = publications.project_id
        where publications.project_id = ?1
          and ${visiblePublication}
          and publications.state = 'published'
          and publications.published_at >= ?2
          and publications.published_at < ?3
          and publications.imported_at is null
        group by channels.id, channels.name
        order by count desc, channels.name
    `
    )
    const waitingStatement = sql.statement<WaitingRow, [string, number]>(String.raw`
        select sum(case when state = 'failed' then 1 else 0 end) as failed,
               sum(case when state = 'ambiguous' and delivery_mode = 'automatic' then 1 else 0 end) as ambiguous,
               sum(case when delivery_mode = 'manual' and state = 'scheduled' and scheduled_at <= ?2 then 1 else 0 end) as manualDue
        from publications
        where project_id = ?1
          and ${visiblePublication}
    `)
    const upcomingStatement = sql.statement<UpcomingRow, [string, number, number]>(String.raw`
        select state, count(*) as count
        from publications
        where project_id = ?1
          and ${visiblePublication}
          and state in ('scheduled', 'planned')
          and scheduled_at >= ?2
          and scheduled_at < ?3
        group by state
    `)
    const candidateStatement = sql.statement<CandidateRow, [string, number, number]>(String.raw`
        select publications.id as publicationId,
               publications.post_id as postId,
               publications.published_at as publishedAt,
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
        where publications.project_id = ?1
          and publications.state = 'published'
          and publications.published_at >= ?2
          and publications.published_at < ?3
          and publications.imported_at is null
        order by publications.published_at desc, publications.id
        limit 200
    `)
    const insertDeliveryStatement = sql.statement<
        { readonly changes: number },
        [
            id: string,
            userId: string,
            channel: string,
            projectId: string,
            weekStart: string,
            secretId: string | null,
            configurationJson: string,
            payloadJson: string,
            ts: number,
        ]
    >(`
        insert into user_weekly_digest_deliveries (
            id, user_id, channel, project_id, week_start, secret_id, configuration_json,
            payload_json, next_attempt_at, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?9, ?9)
        on conflict(user_id, channel, project_id, week_start) do nothing
    `)
    const deliveryColumns = `
        d.id, d.user_id as userId, d.channel, d.project_id as projectId,
        d.week_start as weekStart, d.secret_id as secretId,
        d.configuration_json as configurationJson, d.payload_json as payloadJson,
        d.state, d.attempt_count as attemptCount, d.next_attempt_at as nextAttemptAt,
        d.lease_token as leaseToken, d.lease_expires_at as leaseExpiresAt,
        d.effect_started_at as effectStartedAt, d.delivered_at as deliveredAt,
        d.failed_at as failedAt, d.ambiguous_at as ambiguousAt, d.external_id as externalId,
        d.last_error as lastError, d.created_at as createdAt, d.updated_at as updatedAt
    `
    const lifecycleActivePredicate = `
        not exists (select 1 from resource_lifecycles where kind = 'project' and resource_id = project_id and state <> 'active')
    `
    const expiredDeliveryStatement = sql.statement<
        {
            readonly id: string
            readonly effectStartedAt: number | null
            readonly createdAt: number
        },
        [number]
    >(`
        select id, effect_started_at as effectStartedAt, created_at as createdAt
        from user_weekly_digest_deliveries
        where state = 'running' and lease_expires_at <= ?1
          and ${lifecycleActivePredicate}
        order by lease_expires_at, id
    `)
    const requeueExpiredStatement = sql.statement<
        { readonly changes: number },
        [number, number, string]
    >(`
        update user_weekly_digest_deliveries
        set state = 'pending', lease_token = null, lease_expires_at = null,
            next_attempt_at = ?1, updated_at = ?2
        where id = ?3 and state = 'running'
    `)
    const markExpiredAmbiguousStatement = sql.statement<
        { readonly changes: number },
        [number, number, string, string]
    >(`
        update user_weekly_digest_deliveries
        set state = 'ambiguous', lease_token = null, lease_expires_at = null,
            ambiguous_at = ?1, last_error = ?3, updated_at = ?2
        where id = ?4 and state = 'running'
    `)
    const claimDeliveryStatement = sql.statement<
        { readonly changes: number },
        [claimToken: string, leaseExpiresAt: number, now: number]
    >(`
        update user_weekly_digest_deliveries
        set state = 'running', lease_token = ?1, lease_expires_at = ?2,
            attempt_count = attempt_count + 1, updated_at = ?3
        where id = (
            select d.id
            from user_weekly_digest_deliveries d
            where d.state = 'pending'
              and not exists (select 1 from resource_lifecycles where kind = 'project' and resource_id = d.project_id and state <> 'active')
              and d.next_attempt_at <= ?3
            order by d.next_attempt_at, d.created_at, d.id
            limit 1
        )
          and state = 'pending'
    `)
    const loadClaimedDeliveryStatement = sql.statement<DeliveryRow, [string]>(
        `select ${deliveryColumns} from user_weekly_digest_deliveries d where d.lease_token = ?1 and d.state = 'running'`
    )
    const startDeliveryEffectStatement = sql.statement<
        { readonly changes: number },
        [number, string, string]
    >(`
        update user_weekly_digest_deliveries
        set effect_started_at = coalesce(effect_started_at, ?1), updated_at = ?1
        where id = ?2 and state = 'running' and lease_token = ?3
    `)
    const loadCompletionDeliveryStatement = sql.statement<DeliveryRow, [string, string]>(
        `select ${deliveryColumns} from user_weekly_digest_deliveries d where d.id = ?1 and d.state = 'running' and d.lease_token = ?2`
    )
    const completePublishedStatement = sql.statement<
        { readonly changes: number },
        [number, string | null, string, string]
    >(`
        update user_weekly_digest_deliveries
        set state = 'delivered', delivered_at = ?1, external_id = ?2,
            lease_token = null, lease_expires_at = null, last_error = null, updated_at = ?1
        where id = ?3 and state = 'running' and lease_token = ?4
    `)
    const completeRetryableStatement = sql.statement<
        { readonly changes: number },
        [number, number, string, string, string]
    >(`
        update user_weekly_digest_deliveries
        set state = 'pending', next_attempt_at = ?1, lease_token = null,
            lease_expires_at = null, effect_started_at = null, last_error = ?3, updated_at = ?2
        where id = ?4 and state = 'running' and lease_token = ?5
    `)
    const completeFailedStatement = sql.statement<
        { readonly changes: number },
        [number, string, string, string]
    >(`
        update user_weekly_digest_deliveries
        set state = 'failed', failed_at = ?1, lease_token = null,
            lease_expires_at = null, last_error = ?2, updated_at = ?1
        where id = ?3 and state = 'running' and lease_token = ?4
    `)
    const completeAmbiguousStatement = sql.statement<
        { readonly changes: number },
        [number, string, string, string]
    >(`
        update user_weekly_digest_deliveries
        set state = 'ambiguous', ambiguous_at = ?1, lease_token = null,
            lease_expires_at = null, last_error = ?2, updated_at = ?1
        where id = ?3 and state = 'running' and lease_token = ?4
    `)
    const getNextDeliveryAtStatement = sql.statement<{ readonly nextAttemptAt: number | null }, []>(
        `
        select min(case when state = 'running' then lease_expires_at else next_attempt_at end) as nextAttemptAt
        from user_weekly_digest_deliveries
        where state in ('pending', 'running')
          and ${lifecycleActivePredicate}
    `
    )

    const recoverExpiredTransaction = defineTransaction(
        database,
        async (at: number): Promise<ExpiredClaimRecovery> => {
            const requeuedJobIds: string[] = []
            const ambiguousJobIds: string[] = []
            for (const delivery of await expiredDeliveryStatement.all(at)) {
                const recoveredAt = Math.max(at, delivery.createdAt)
                if (delivery.effectStartedAt === null) {
                    if (
                        (await requeueExpiredStatement.run(recoveredAt, recoveredAt, delivery.id))
                            .changes === 1
                    )
                        requeuedJobIds.push(delivery.id)
                    continue
                }
                if (
                    (
                        await markExpiredAmbiguousStatement.run(
                            Math.max(recoveredAt, delivery.effectStartedAt),
                            Math.max(recoveredAt, delivery.effectStartedAt),
                            'The digest delivery lease expired after the external-effect boundary',
                            delivery.id
                        )
                    ).changes === 1
                )
                    ambiguousJobIds.push(delivery.id)
            }
            return { requeuedJobIds, ambiguousJobIds }
        }
    )

    async function listReadableProjects(userId: string): Promise<WeeklyDigestReadableProject[]> {
        const memberships = await access.listProjectMembershipsForUser(
            requireNonBlank(userId, 'userId'),
            { joined: true }
        )
        const readable = new Set(
            memberships
                .filter(
                    membership =>
                        membership.role === 'owner' ||
                        membership.role === 'editor' ||
                        membership.role === 'viewer'
                )
                .map(membership => membership.projectId)
        )
        if (readable.size === 0) return []
        // An archived project sends nothing: its week is history, not work (ADR-094).
        const projects = await sql
            .statement<{ readonly id: string; readonly name: string }, []>(`
                select id, name from projects
                where not exists (
                    select 1 from resource_lifecycles
                    where kind = 'project'
                      and resource_id = projects.id
                      and state <> 'active'
                )
                order by name, id
            `)
            .all()
        return projects
            .filter(project => readable.has(project.id))
            .map(project => ({ projectId: project.id, projectName: project.name }))
    }

    /**
     * The week's posts with their provider observations, read through the shared analytics store
     * one provider at a time so no shared code acquires a provider name (ADR-091).
     */
    async function topPosts(
        projectId: string,
        userId: string,
        rows: readonly CandidateRow[]
    ): Promise<WeeklyDigestSnapshot['topPosts']> {
        const byProvider = new Map<string, CandidateRow[]>()
        for (const row of rows) {
            if (row.provider === null) continue
            const list = byProvider.get(row.provider) ?? []
            list.push(row)
            byProvider.set(row.provider, list)
        }
        const metrics = new Map<string, { metricName: string; value: number | null }[]>()
        for (const [provider, providerRows] of byProvider) {
            const ids = [...new Set(providerRows.map(row => row.publicationId))]
            for (const publicationIds of chunksOf(ids, maximumKnownContentLimit)) {
                const page = await providerAnalytics.listLatestContentObservations({
                    projectId,
                    subjectId: userId,
                    provider,
                    publicationIds,
                })
                if (page === null) continue
                for (const observation of page.observations) {
                    if (observation.postdotEntityId === null) continue
                    const list = metrics.get(observation.postdotEntityId) ?? []
                    list.push({
                        metricName: observation.metricName,
                        value: observation.availability === 'measured' ? observation.value : null,
                    })
                    metrics.set(observation.postdotEntityId, list)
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
        return [...selectWeeklyDigestTopPosts(candidates)]
    }

    async function readSnapshot(input: {
        readonly projectId: string
        readonly userId: string
        readonly at: number
        readonly timeZone: string
    }): Promise<WeeklyDigestSnapshot | null> {
        const projectId = requireNonBlank(input.projectId, 'projectId')
        const userId = requireNonBlank(input.userId, 'userId')
        const at = requireTimestamp(input.at, 'at')
        const projects = await listReadableProjects(userId)
        const project = projects.find(candidate => candidate.projectId === projectId)
        if (project === undefined) return null

        const week = weeklyDigestRange(at)
        const nextWeek = weeklyDigestNextRange(at)
        const channels = await publishedChannelsStatement.all(projectId, week.from, week.to)
        const published = channels.map(row => ({
            channelId: row.channelId,
            channelName: row.channelName,
            count: Number(row.count),
        }))
        const waiting = (await waitingStatement.get(projectId, at)) ?? {
            failed: null,
            ambiguous: null,
            manualDue: null,
        }
        const upcoming = await upcomingStatement.all(projectId, nextWeek.from, nextWeek.to)
        const candidates = await candidateStatement.all(projectId, week.from, week.to)

        return {
            projectId,
            projectName: project.projectName,
            weekStart: weeklyDigestWeekStart(at, input.timeZone),
            week,
            nextWeek,
            published: {
                total: published.reduce((total, channel) => total + channel.count, 0),
                channels: published,
            },
            waiting: {
                failed: Number(waiting.failed ?? 0),
                ambiguous: Number(waiting.ambiguous ?? 0),
                manualDue: Number(waiting.manualDue ?? 0),
            },
            planned: {
                scheduled: Number(upcoming.find(row => row.state === 'scheduled')?.count ?? 0),
                toConfirm: Number(upcoming.find(row => row.state === 'planned')?.count ?? 0),
            },
            topPosts: await topPosts(projectId, userId, candidates),
        }
    }

    async function listSubscribers(): Promise<readonly WeeklyDigestSubscriber[]> {
        const rows = await listSubscriptionStatement.all()
        const byUser = new Map<
            string,
            { schedule: WeeklyDigestSchedule; channels: WeeklyDigestChannelSubscription[] }
        >()
        for (const row of rows) {
            if (!channelIds.includes(row.channel)) continue
            if (row.channel === emailChannelId) {
                if (row.verified !== 1) continue
            } else if (row.configurationJson === null) {
                continue
            }
            const schedule = createWeeklyDigestSchedule({
                weekday: Number(row.weekday ?? weeklyDigestDefaultWeekday),
                hour: Number(row.hour ?? weeklyDigestDefaultHour),
                timeZone: row.timeZone ?? 'UTC',
            })
            const channel: WeeklyDigestChannelSubscription = {
                channel: row.channel,
                configuration:
                    row.channel === emailChannelId ? {} : parseStringRecord(row.configurationJson),
                secretId: row.channel === emailChannelId ? null : row.secretId,
            }
            const existing = byUser.get(row.userId)
            if (existing === undefined) {
                byUser.set(row.userId, { schedule, channels: [channel] })
            } else {
                existing.channels.push(channel)
            }
        }
        return [...byUser].map(([userId, subscriber]) => ({
            userId,
            schedule: subscriber.schedule,
            channels: subscriber.channels,
        }))
    }

    return {
        async getSettings(userId: string): Promise<WeeklyDigestSettings> {
            const row = await loadScheduleStatement.get(requireNonBlank(userId, 'userId'))
            if (row === null) return { schedule: defaultSchedule(), chosen: false }
            return {
                schedule: createWeeklyDigestSchedule({
                    weekday: Number(row.weekday),
                    hour: Number(row.hour),
                    timeZone: row.timeZone,
                }),
                chosen: true,
            }
        },
        async setSchedule(
            userId: string,
            schedule: WeeklyDigestSchedule
        ): Promise<WeeklyDigestSettings> {
            const id = requireNonBlank(userId, 'userId')
            const valid = createWeeklyDigestSchedule(schedule)
            await upsertScheduleStatement.run(
                id,
                valid.weekday,
                valid.hour,
                valid.timeZone,
                requireTimestamp(now(), 'now')
            )
            return { schedule: valid, chosen: true }
        },
        listSubscribers,
        /** The next instant any subscriber's schedule fires, strictly after `at`. */
        async getNextDigestAt(at: number): Promise<number | null> {
            let next: number | null = null
            for (const subscriber of await listSubscribers()) {
                const instant = nextWeeklyDigestInstant(at, subscriber.schedule)
                if (next === null || instant < next) next = instant
            }
            return next
        },
        listReadableProjects,
        readSnapshot,
        async enqueue(input: WeeklyDigestPlanInput): Promise<WeeklyDigestEnqueued | null> {
            const ts = requireTimestamp(input.now, 'now')
            const result = await insertDeliveryStatement.run(
                createId(),
                requireNonBlank(input.userId, 'userId'),
                requireNonBlank(input.channel, 'channel'),
                requireNonBlank(input.projectId, 'projectId'),
                requireNonBlank(input.weekStart, 'weekStart'),
                input.secretId,
                JSON.stringify(input.configuration),
                requireNonBlank(input.payload, 'payload'),
                ts
            )
            return result.changes === 1
                ? {
                      userId: input.userId,
                      channel: input.channel,
                      projectId: input.projectId,
                      weekStart: input.weekStart,
                  }
                : null
        },
        async recoverExpiredClaims(at: number): Promise<ExpiredClaimRecovery> {
            return recoverExpiredTransaction.immediate(requireTimestamp(at, 'now'))
        },
        async claimNextDueJob(input: {
            readonly actorId: string
            readonly claimToken: string
            readonly now: number
            readonly leaseExpiresAt: number
        }): Promise<PersonalNotificationDelivery | null> {
            requireNonBlank(input.actorId, 'actorId')
            const claimToken = requireNonBlank(input.claimToken, 'claimToken')
            const timestamp = requireTimestamp(input.now, 'now')
            const leaseExpiresAt = requireTimestamp(input.leaseExpiresAt, 'leaseExpiresAt')
            if (leaseExpiresAt <= timestamp) {
                throw new DomainInvariantError('invalid_time', 'leaseExpiresAt must be after now')
            }
            await claimDeliveryStatement.run(claimToken, leaseExpiresAt, timestamp)
            const row = await loadClaimedDeliveryStatement.get(claimToken)
            return row === null ? null : toDelivery(row)
        },
        async startExternalEffect(
            deliveryId: string,
            claimToken: string,
            at: number
        ): Promise<boolean> {
            return (
                (
                    await startDeliveryEffectStatement.run(
                        requireTimestamp(at, 'effectStartedAt'),
                        requireNonBlank(deliveryId, 'deliveryId'),
                        requireNonBlank(claimToken, 'claimToken')
                    )
                ).changes === 1
            )
        },
        async completeExternalEffect(input: {
            readonly jobId: string
            readonly claimToken: string
            readonly completedAt: number
            readonly outcome: ExternalEffectOutcome
            readonly retryAt?: number | null
        }): Promise<PersistedEffectOutcome | null> {
            const id = requireNonBlank(input.jobId, 'jobId')
            const claimToken = requireNonBlank(input.claimToken, 'claimToken')
            const existing = await loadCompletionDeliveryStatement.get(id, claimToken)
            if (existing === null) return null
            const completedAt = Math.max(
                requireTimestamp(input.completedAt, 'completedAt'),
                existing.createdAt
            )
            if (existing.effectStartedAt === null || completedAt < existing.effectStartedAt) {
                throw new DomainInvariantError(
                    'invalid_time',
                    'Completion cannot predate the external-effect boundary'
                )
            }
            if (input.outcome.type === 'published') {
                return (
                    await completePublishedStatement.run(
                        completedAt,
                        input.outcome.externalId ?? null,
                        id,
                        claimToken
                    )
                ).changes === 1
                    ? 'published'
                    : null
            }
            if (
                input.outcome.type === 'retryable_failure' &&
                input.retryAt !== null &&
                input.retryAt !== undefined
            ) {
                const errorMessage = requireNonBlank(input.outcome.errorMessage, 'errorMessage')
                const retryAt = Math.max(requireTimestamp(input.retryAt, 'retryAt'), completedAt)
                return (
                    await completeRetryableStatement.run(
                        retryAt,
                        completedAt,
                        errorMessage,
                        id,
                        claimToken
                    )
                ).changes === 1
                    ? 'retry_scheduled'
                    : null
            }
            if (input.outcome.type === 'ambiguous') {
                const errorMessage = requireNonBlank(input.outcome.errorMessage, 'errorMessage')
                return (
                    await completeAmbiguousStatement.run(completedAt, errorMessage, id, claimToken)
                ).changes === 1
                    ? 'ambiguous'
                    : null
            }
            const errorMessage = requireNonBlank(input.outcome.errorMessage, 'errorMessage')
            return (await completeFailedStatement.run(completedAt, errorMessage, id, claimToken))
                .changes === 1
                ? 'failed'
                : null
        },
        async getNextAttemptAt(): Promise<number | null> {
            return (await getNextDeliveryAtStatement.get())?.nextAttemptAt ?? null
        },
    }
}

export type WeeklyDigestStore = ReturnType<typeof createWeeklyDigestStore>

function defaultSchedule(): WeeklyDigestSchedule {
    return { weekday: weeklyDigestDefaultWeekday, hour: weeklyDigestDefaultHour, timeZone: 'UTC' }
}

function parseStringRecord(value: string | null): Record<string, string> {
    if (value === null) return {}
    const parsed = JSON.parse(value) as unknown
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw new DomainInvariantError('invalid_input', 'notification configuration is invalid')
    }
    const result: Record<string, string> = {}
    for (const [key, entry] of Object.entries(parsed)) {
        if (typeof entry === 'string') result[key] = entry
    }
    return result
}

function toDelivery(row: DeliveryRow): PersonalNotificationDelivery {
    const payload = JSON.parse(row.payloadJson) as unknown
    if (!isWeeklyDigestPayload(payload)) {
        throw new DomainInvariantError('invalid_input', 'weekly digest payload is invalid')
    }
    return {
        id: row.id,
        attempts: row.attemptCount,
        userId: row.userId,
        channel: row.channel,
        eventKind: 'weekly_digest',
        sourceEventId: `weekly-digest:${row.projectId}:${row.weekStart}`,
        projectId: row.projectId,
        secretId: row.secretId,
        configuration: parseStringRecord(row.configurationJson),
        context: { postTitle: null, channelName: null, digest: payload },
        severity: 'success',
        subject: { type: 'project', id: row.projectId },
        title: digestTitle,
        body: digestBody,
        urlPath: digestUrlPath(row.projectId),
        state: row.state,
        nextAttemptAt: row.nextAttemptAt,
        leaseToken: row.leaseToken,
        leaseExpiresAt: row.leaseExpiresAt,
        effectStartedAt: row.effectStartedAt,
        deliveredAt: row.deliveredAt,
        failedAt: row.failedAt,
        ambiguousAt: row.ambiguousAt,
        externalId: row.externalId,
        lastError: row.lastError,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}
