import {
    bestTimeEngagement,
    bestTimeWindowDays,
    requireNonBlank,
    requireProjectTimeZone,
    requireTimestamp,
    scoreBestTimeMatrix,
    scoreBestTimeSlots,
    type BestTimeMatrix,
    type BestTimeMatrixBucketHours,
    type BestTimePublication,
    type BestTimeResult,
    type WeeklyDigestCandidateMetric,
} from '@postdot/core'

import type { DatabaseHandle } from './client'
import { chunksOf } from './sql/sequential'

const dayMs = 24 * 60 * 60 * 1000

export interface BestTimeStoreOptions {
    readonly now?: () => number
}

export interface ChannelBestTimeInput {
    readonly projectId: string
    readonly channelId: string
    readonly subjectId: string
}

export interface ChannelBestTime {
    readonly timeZone: string
    readonly result: BestTimeResult
}

export interface ChannelBestTimeMatrixInput {
    readonly projectId: string
    readonly channelId: string
    readonly subjectId: string
    /** Forces a grid width; absent pools from the measured sample. */
    readonly bucketHours?: BestTimeMatrixBucketHours
}

export interface ChannelBestTimeMatrix {
    readonly timeZone: string
    readonly matrix: BestTimeMatrix
}

interface ProjectAccessRow {
    readonly timeZone: string
}

interface ChannelRow {
    readonly id: string
}

interface PublicationRow {
    readonly id: string
    readonly publishedAt: number
}

interface ObservationRow {
    readonly publicationId: string
    readonly metricName: string
    readonly value: number | null
    readonly availability: string
}

/**
 * The best-time hint for one channel: the weekday x hour slots its own published
 * posts did best in, scored from the engagement providers already collected.
 * Compute on read with a bounded query: the window is 180 days and only the
 * latest observation per (publication, metric) is read.
 */
export function createBestTimeStore(database: DatabaseHandle, options: BestTimeStoreOptions = {}) {
    const sql = database.sql
    const now = options.now ?? Date.now

    // The same live-grant rule as the other analytics reads: a direct or team grant
    // admits the subject, an actor row left behind by a revoked grant does not.
    const projectAccessStatement = sql.statement<
        ProjectAccessRow,
        [projectId: string, subjectId: string]
    >(
        String.raw`
        select projects.time_zone as timeZone
        from projects
        where projects.id = ?1
          and (
              exists (
                  select 1
                  from project_user_grants as grants
                  where grants.project_id = projects.id
                    and grants.user_id = ?2
              )
              or exists (
                  select 1
                  from workspaces
                  inner join project_team_grants as team_grants
                      on team_grants.project_id = projects.id
                  inner join team
                      on team.id = team_grants.team_id
                     and team.organization_id = workspaces.organization_id
                  inner join team_member
                      on team_member.team_id = team.id
                     and team_member.user_id = ?2
                  inner join member
                      on member.organization_id = workspaces.organization_id
                     and member.user_id = team_member.user_id
                  where workspaces.id = projects.workspace_id
              )
          )
        limit 1
    `
    )

    const channelStatement = sql.statement<ChannelRow, [projectId: string, channelId: string]>(
        String.raw`
        select channels.id
        from project_channel_contexts as channels
        where channels.project_id = ?1
          and channels.id = ?2
        limit 1
    `
    )

    const publicationsStatement = sql.statement<
        PublicationRow,
        [projectId: string, channelId: string, from: number, to: number]
    >(
        String.raw`
        select publications.id,
               publications.published_at as publishedAt
        from publications
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        where publications.project_id = ?1
          and publications.channel_id = ?2
          and publications.state = 'published'
          and publications.published_at is not null
          and publications.published_at >= ?3
          and publications.published_at <= ?4
          and posts.deleted_at is null
        order by publications.published_at desc
        limit 500
    `
    )

    const latestObservationsStatement = (publicationIds: readonly string[]) =>
        sql.statement<ObservationRow, [string, ...string[]]>(
            String.raw`
            with ranked as (
                select postdot_entity_id as publicationId,
                       metric_name as metricName,
                       value,
                       availability,
                       row_number() over (
                           partition by postdot_entity_id, metric_name
                           order by fetched_at desc, id desc
                       ) as rowRank
                from provider_analytics_observations
                where project_id = ?1
                  and subject_type = 'content'
                  and postdot_entity_type = 'publication'
                  and postdot_entity_id in (${publicationIds.map((_, index) => `?${index + 2}`).join(', ')})
            )
            select publicationId, metricName, value, availability
            from ranked
            where rowRank = 1
        `
        )

    /**
     * The measured posts of the window for one channel, or null when the project or
     * channel is not visible. One read serves the three-slot hint and the matrix, so the
     * two cannot disagree about which posts were measured.
     */
    async function readMeasuredPublications(input: {
        projectId: string
        channelId: string
        subjectId: string
    }): Promise<{ timeZone: string; publications: BestTimePublication[] } | null> {
        const projectId = requireNonBlank(input.projectId, 'projectId')
        const channelId = requireNonBlank(input.channelId, 'channelId')
        const subjectId = requireNonBlank(input.subjectId, 'subjectId')
        const at = requireTimestamp(now(), 'now')
        const project = await projectAccessStatement.get(projectId, subjectId)
        if (project === null) return null
        const channel = await channelStatement.get(projectId, channelId)
        if (channel === null) return null
        const timeZone = requireProjectTimeZone(project.timeZone)
        const from = at - bestTimeWindowDays * dayMs
        const rows = await publicationsStatement.all(projectId, channelId, from, at)
        const metrics = new Map<string, WeeklyDigestCandidateMetric[]>()
        for (const chunk of chunksOf(rows.map(row => row.id))) {
            const observations = await latestObservationsStatement(chunk).all(projectId, ...chunk)
            for (const observation of observations) {
                const list = metrics.get(observation.publicationId) ?? []
                list.push({
                    metricName: observation.metricName,
                    value: observation.availability === 'measured' ? observation.value : null,
                })
                metrics.set(observation.publicationId, list)
            }
        }
        return {
            timeZone,
            publications: rows.map(row => ({
                publishedAt: row.publishedAt,
                engagement: bestTimeEngagement(metrics.get(row.id) ?? []),
            })),
        }
    }

    return {
        /**
         * The best-time hint for one channel, or null when the project or channel
         * is not visible to the subject.
         */
        async getChannelBestTime(input: ChannelBestTimeInput): Promise<ChannelBestTime | null> {
            return database.sql.transaction(async () => {
                const measured = await readMeasuredPublications(input)
                if (measured === null) return null
                return {
                    timeZone: measured.timeZone,
                    result: scoreBestTimeSlots(
                        measured.publications,
                        measured.timeZone,
                        requireTimestamp(now(), 'now')
                    ),
                }
            })
        },

        /**
         * The weekday x hour response matrix for one channel. Same posts, same window and
         * same scoring rule as the hint; the matrix states every cell it can score and the
         * grid width it pooled, which the three-slot hint has no shape to carry.
         */
        async getChannelBestTimeMatrix(
            input: ChannelBestTimeMatrixInput
        ): Promise<ChannelBestTimeMatrix | null> {
            return database.sql.transaction(async () => {
                const measured = await readMeasuredPublications(input)
                if (measured === null) return null
                return {
                    timeZone: measured.timeZone,
                    matrix: scoreBestTimeMatrix(
                        measured.publications,
                        measured.timeZone,
                        requireTimestamp(now(), 'now'),
                        { bucketHours: input.bucketHours }
                    ),
                }
            })
        },
    }
}

export type BestTimeStore = ReturnType<typeof createBestTimeStore>
