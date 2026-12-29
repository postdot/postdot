import { Buffer } from 'node:buffer'

import {
    DomainInvariantError,
    providerAnalyticsAvailabilityStates,
    providerAnalyticsContractVersion,
    providerAnalyticsFreshnessStates,
    providerAnalyticsPostdotEntityTypes,
    providerAnalyticsSubjectTypes,
    requireNonBlank,
    requireTimestamp,
    type ProviderAnalyticsAvailability,
    type ProviderAnalyticsFreshness,
    type ProviderAnalyticsPostdotEntityType,
    type ProviderAnalyticsObservation,
    type ProviderAnalyticsObservationInput,
    type ProviderAnalyticsSubjectType,
} from '@postdot/core'

import { defineTransaction, type DatabaseHandle } from './client'
import { liveProjectGrantVisibility } from './live-project-grant'

const defaultObservationLimit = 100
const maximumObservationLimit = 500
export const maximumKnownContentLimit = 25

export interface ProviderAnalyticsStoreOptions {
    readonly createId?: () => string
}

export interface RecordProviderAnalyticsObservationsInput {
    readonly projectId: string
    readonly subjectId: string
    readonly observations: readonly ProviderAnalyticsObservationInput[]
}

export interface RecordProviderAnalyticsObservationsResult {
    readonly contractVersion: typeof providerAnalyticsContractVersion
    readonly inserted: number
    readonly duplicates: number
    readonly observations: readonly ProviderAnalyticsObservation[]
}

export interface ListProviderAnalyticsObservationsInput {
    readonly from?: number
    readonly to?: number
    readonly metricName?: string | null
    readonly postdotEntityType?: ProviderAnalyticsPostdotEntityType | null
    readonly cursor?: string | null
    readonly projectId: string
    readonly subjectId: string
    readonly provider: string
    readonly subjectType?: ProviderAnalyticsSubjectType | null
    readonly providerSubjectId?: string | null
    readonly postdotEntityId?: string | null
    readonly limit?: number
}

export interface ProviderAnalyticsObservationPage {
    readonly contractVersion: typeof providerAnalyticsContractVersion
    readonly projectId: string
    readonly provider: string
    readonly observations: readonly ProviderAnalyticsObservation[]
    readonly limit: number
    readonly hasMore: boolean
    readonly nextCursor?: string | null
}

export interface ListKnownProviderContentInput {
    readonly projectId: string
    readonly subjectId: string
    readonly provider: string
    readonly channelId: string
    readonly publicationIds?: readonly string[]
    readonly limit?: number
}

export interface ListLatestProviderContentObservationsInput {
    readonly projectId: string
    readonly subjectId: string
    readonly provider: string
    readonly publicationIds: readonly string[]
}

export interface KnownProviderContent {
    readonly channelId: string
    readonly postdotEntityType: 'publication'
    readonly postdotEntityId: string
    readonly providerSubjectId: string
    readonly providerSubjectLabel: string | null
}

interface ProjectAccessRow {
    readonly id: string
}

interface ObservationRow {
    readonly id: string
    readonly projectId: string
    readonly provider: string
    readonly subjectType: ProviderAnalyticsSubjectType
    readonly providerSubjectId: string
    readonly providerSubjectLabel: string | null
    readonly providerContentRevisionId: string | null
    readonly postdotEntityType: ProviderAnalyticsPostdotEntityType | null
    readonly postdotEntityId: string | null
    readonly metricName: string
    readonly value: number | null
    readonly unit: string
    readonly aggregation: string
    readonly reportingPeriodStart: number | null
    readonly reportingPeriodEnd: number | null
    readonly observedAt: number | null
    readonly fetchedAt: number
    readonly availability: ProviderAnalyticsAvailability
    readonly freshness: ProviderAnalyticsFreshness
    readonly provenance: string
}

interface KnownProviderContentRow {
    readonly channelId: string
    readonly postdotEntityId: string
    readonly providerSubjectId: string
}

export function createProviderAnalyticsStore(
    database: DatabaseHandle,
    options: ProviderAnalyticsStoreOptions = {}
) {
    const sql = database.sql
    const createId = options.createId ?? (() => crypto.randomUUID())

    // A live direct or team grant admits the subject; an actor row left behind by a
    // revoked grant does not, and a grant needs no actor row yet. Internal callers
    // (the collector's grant-first subjects, the weekly digest's members) hold grants.
    const projectAccessStatement = sql.statement<
        ProjectAccessRow,
        [projectId: string, subjectId: string]
    >(
        String.raw`
        select projects.id
        from projects
        where projects.id = ?1
          and ${liveProjectGrantVisibility()}
        limit 1
    `
    )
    const insertObservationStatement = sql.statement<
        void,
        [
            id: string,
            projectId: string,
            provider: string,
            subjectType: string,
            providerSubjectId: string,
            providerSubjectLabel: string | null,
            providerContentRevisionId: string | null,
            postdotEntityType: string | null,
            postdotEntityId: string | null,
            metricName: string,
            value: number | null,
            unit: string,
            aggregation: string,
            reportingPeriodStart: number | null,
            reportingPeriodEnd: number | null,
            observedAt: number | null,
            fetchedAt: number,
            availability: string,
            freshness: string,
            provenance: string,
        ]
    >(
        String.raw`
        insert into provider_analytics_observations (
            id,
            project_id,
            provider,
            subject_type,
            provider_subject_id,
            provider_subject_label,
            provider_content_revision_id,
            postdot_entity_type,
            postdot_entity_id,
            metric_name,
            value,
            unit,
            aggregation,
            reporting_period_start,
            reporting_period_end,
            observed_at,
            fetched_at,
            availability,
            freshness,
            provenance
        ) values (
            ?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10,
            ?11, ?12, ?13, ?14, ?15, ?16, ?17, ?18, ?19, ?20
        )
        on conflict do nothing
    `
    )
    const observationKeyStatement = sql.statement<
        ObservationRow,
        [
            projectId: string,
            provider: string,
            subjectType: string,
            providerSubjectId: string,
            metricName: string,
            fetchedAt: number,
        ]
    >(
        String.raw`
        select id,
               project_id as projectId,
               provider,
               subject_type as subjectType,
               provider_subject_id as providerSubjectId,
               provider_subject_label as providerSubjectLabel,
               provider_content_revision_id as providerContentRevisionId,
               postdot_entity_type as postdotEntityType,
               postdot_entity_id as postdotEntityId,
               metric_name as metricName,
               value,
               unit,
               aggregation,
               reporting_period_start as reportingPeriodStart,
               reporting_period_end as reportingPeriodEnd,
               observed_at as observedAt,
               fetched_at as fetchedAt,
               availability,
               freshness,
               provenance
        from provider_analytics_observations
        where project_id = ?1
          and provider = ?2
          and subject_type = ?3
          and provider_subject_id = ?4
          and metric_name = ?5
          and fetched_at = ?6
        limit 1
    `
    )
    const visibleObservation = `not (
              postdot_entity_type = 'publication'
              and exists (
                  select 1
                  from publications
                  inner join posts
                      on posts.project_id = publications.project_id
                     and posts.id = publications.post_id
                  where publications.project_id = provider_analytics_observations.project_id
                    and publications.id = provider_analytics_observations.postdot_entity_id
                    and posts.deleted_at is not null
              )
          )`
    const listObservationsStatement = sql.statement<
        ObservationRow,
        [
            projectId: string,
            provider: string,
            subjectType: string | null,
            providerSubjectId: string | null,
            postdotEntityId: string | null,
            limit: number,
            metricName: string | null,
            entityType: string | null,
            beforeAt: number | null,
            beforeId: string | null,
            from: number | null,
            to: number | null,
        ]
    >(
        String.raw`
        select id,
               project_id as projectId,
               provider,
               subject_type as subjectType,
               provider_subject_id as providerSubjectId,
               provider_subject_label as providerSubjectLabel,
               provider_content_revision_id as providerContentRevisionId,
               postdot_entity_type as postdotEntityType,
               postdot_entity_id as postdotEntityId,
               metric_name as metricName,
               value,
               unit,
               aggregation,
               reporting_period_start as reportingPeriodStart,
               reporting_period_end as reportingPeriodEnd,
               observed_at as observedAt,
               fetched_at as fetchedAt,
               availability,
               freshness,
               provenance
        from provider_analytics_observations
        where project_id = ?1
          and provider = ?2
          and (cast(?3 as text) is null or subject_type = ?3)
          and (cast(?4 as text) is null or provider_subject_id = ?4)
          and (cast(?5 as text) is null or postdot_entity_id = ?5)
          and (cast(?7 as text) is null or metric_name = ?7)
          and (cast(?8 as text) is null or postdot_entity_type = ?8)
          and (cast(?9 as bigint) is null or fetched_at < ?9 or (fetched_at = ?9 and id < ?10))
          and (cast(?11 as bigint) is null or fetched_at >= ?11)
          and (cast(?12 as bigint) is null or fetched_at < ?12)
          and ${visibleObservation}
        order by fetched_at desc, id desc
        limit ?6
    `
    )
    const listLatestContentObservationsStatement = (publicationIds: readonly string[]) =>
        sql.statement<ObservationRow, [string, string, ...string[]]>(
            String.raw`
            with ranked as (
                select id,
                       project_id as projectId,
                       provider,
                       subject_type as subjectType,
                       provider_subject_id as providerSubjectId,
                       provider_subject_label as providerSubjectLabel,
                       provider_content_revision_id as providerContentRevisionId,
                       postdot_entity_type as postdotEntityType,
                       postdot_entity_id as postdotEntityId,
                       metric_name as metricName,
                       value,
                       unit,
                       aggregation,
                       reporting_period_start as reportingPeriodStart,
                       reporting_period_end as reportingPeriodEnd,
                       observed_at as observedAt,
                       fetched_at as fetchedAt,
                       availability,
                       freshness,
                       provenance,
                       row_number() over (
                           partition by postdot_entity_id, metric_name
                           order by fetched_at desc, id desc
                       ) as rowRank
                from provider_analytics_observations
                where project_id = ?1
                  and provider = ?2
                  and subject_type = 'content'
                  and postdot_entity_type = 'publication'
                  and ${visibleObservation}
                  and postdot_entity_id in (${publicationIds.map((_, index) => `?${index + 3}`).join(', ')})
            )
            select id,
                   projectId,
                   provider,
                   subjectType,
                   providerSubjectId,
                   providerSubjectLabel,
                   providerContentRevisionId,
                   postdotEntityType,
                   postdotEntityId,
                   metricName,
                   value,
                   unit,
                   aggregation,
                   reportingPeriodStart,
                   reportingPeriodEnd,
                   observedAt,
                   fetchedAt,
                   availability,
                   freshness,
                   provenance
            from ranked
            where rowRank = 1
            order by fetchedAt desc, id desc
            limit ${maximumObservationLimit + 1}
        `
        )
    const listKnownContentStatement = sql.statement<
        KnownProviderContentRow,
        [projectId: string, channelId: string, provider: string, limit: number]
    >(
        String.raw`
        select publications.channel_id as channelId,
               publications.id as postdotEntityId,
               publications.external_id as providerSubjectId
        from publications
        inner join project_publisher_contexts as publishers
            on publishers.project_id = publications.project_id
           and publishers.channel_id = publications.channel_id
           and publishers.kind = ?3
        where publications.project_id = ?1
          and publications.channel_id = ?2
          and publications.external_id is not null
          and not exists (
              select 1 from posts
              where posts.project_id = publications.project_id
                and posts.id = publications.post_id
                and posts.deleted_at is not null
          )
        order by publications.published_at desc,
                 publications.created_at desc,
                 publications.id desc
        limit ?4
    `
    )
    const listSelectedKnownContentStatement = (publicationIds: readonly string[]) =>
        sql.statement<KnownProviderContentRow, [string, string, string, ...string[]]>(
            String.raw`
            select publications.channel_id as channelId,
                   publications.id as postdotEntityId,
                   publications.external_id as providerSubjectId
            from publications
            inner join project_publisher_contexts as publishers
                on publishers.project_id = publications.project_id
               and publishers.channel_id = publications.channel_id
               and publishers.kind = ?3
            where publications.project_id = ?1
              and publications.channel_id = ?2
              and publications.external_id is not null
              and not exists (
                  select 1 from posts
                  where posts.project_id = publications.project_id
                    and posts.id = publications.post_id
                    and posts.deleted_at is not null
              )
              and publications.id in (${publicationIds.map((_, index) => `?${index + 4}`).join(', ')})
            order by publications.published_at desc,
                     publications.created_at desc,
                     publications.id desc
        `
        )

    const recordObservationsTransaction = defineTransaction(
        database,
        async (
            input: RecordProviderAnalyticsObservationsInput,
            normalizedProjectId: string
        ): Promise<RecordProviderAnalyticsObservationsResult> => {
            let inserted = 0
            let duplicates = 0
            const observations: ProviderAnalyticsObservation[] = []

            for (const observation of input.observations) {
                const normalized = normalizeObservation(observation, normalizedProjectId)
                const result = await insertObservationStatement.run(
                    createId(),
                    normalized.projectId,
                    normalized.provider,
                    normalized.subjectType,
                    normalized.providerSubjectId,
                    normalized.providerSubjectLabel,
                    normalized.providerContentRevisionId,
                    normalized.postdotEntityType,
                    normalized.postdotEntityId,
                    normalized.metricName,
                    normalized.value,
                    normalized.unit,
                    normalized.aggregation,
                    normalized.reportingPeriodStart,
                    normalized.reportingPeriodEnd,
                    normalized.observedAt,
                    normalized.fetchedAt,
                    normalized.availability,
                    normalized.freshness,
                    normalized.provenance
                )
                if (result.changes === 0) duplicates += 1
                else inserted += 1

                const persisted = await observationKeyStatement.get(
                    normalized.projectId,
                    normalized.provider,
                    normalized.subjectType,
                    normalized.providerSubjectId,
                    normalized.metricName,
                    normalized.fetchedAt
                )
                if (persisted !== null) observations.push(toObservation(persisted))
            }

            return {
                contractVersion: providerAnalyticsContractVersion,
                inserted,
                duplicates,
                observations,
            }
        }
    )

    return {
        async recordObservations(
            input: RecordProviderAnalyticsObservationsInput
        ): Promise<RecordProviderAnalyticsObservationsResult | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            if ((await projectAccessStatement.get(projectId, subjectId)) === null) return null

            return recordObservationsTransaction.immediate(input, projectId)
        },

        async listObservations(
            input: ListProviderAnalyticsObservationsInput
        ): Promise<ProviderAnalyticsObservationPage | null> {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                if ((await projectAccessStatement.get(projectId, subjectId)) === null) return null

                const provider = requireNonBlank(input.provider, 'provider')
                const subjectType = normalizeOptionalSubjectType(input.subjectType)
                const providerSubjectId = normalizeOptionalText(
                    input.providerSubjectId,
                    'providerSubjectId'
                )
                const postdotEntityId = normalizeOptionalText(
                    input.postdotEntityId,
                    'postdotEntityId'
                )
                const limit = normalizeLimit(input.limit)
                const cursor = decodeObservationCursor(input.cursor)
                const metricName = normalizeOptionalText(input.metricName, 'metricName')
                const entityType = normalizeOptionalEntityType(input.postdotEntityType)
                const rows = await listObservationsStatement.all(
                    projectId,
                    provider,
                    subjectType,
                    providerSubjectId,
                    postdotEntityId,
                    limit + 1,
                    metricName,
                    entityType,
                    cursor?.[0] ?? null,
                    cursor?.[1] ?? null,
                    input.from === undefined ? null : requireTimestamp(input.from, 'from'),
                    input.to === undefined ? null : requireTimestamp(input.to, 'to')
                )

                return {
                    contractVersion: providerAnalyticsContractVersion,
                    projectId,
                    provider,
                    observations: rows.slice(0, limit).map(toObservation),
                    limit,
                    hasMore: rows.length > limit,
                    nextCursor:
                        rows.length > limit ? encodeObservationCursor(rows[limit - 1]!) : null,
                }
            }, 'deferred')
        },

        async listLatestContentObservations(
            input: ListLatestProviderContentObservationsInput
        ): Promise<ProviderAnalyticsObservationPage | null> {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                if ((await projectAccessStatement.get(projectId, subjectId)) === null) return null

                const provider = requireNonBlank(input.provider, 'provider')
                const publicationIds = normalizeLatestPublicationIds(input.publicationIds)
                const rows = await listLatestContentObservationsStatement(publicationIds).all(
                    projectId,
                    provider,
                    ...publicationIds
                )

                return {
                    contractVersion: providerAnalyticsContractVersion,
                    projectId,
                    provider,
                    observations: rows.slice(0, maximumObservationLimit).map(toObservation),
                    limit: maximumObservationLimit,
                    hasMore: rows.length > maximumObservationLimit,
                }
            }, 'deferred')
        },

        async listKnownProviderContent(
            input: ListKnownProviderContentInput
        ): Promise<KnownProviderContent[] | null> {
            return database.sql.transaction(async () => {
                const projectId = requireNonBlank(input.projectId, 'projectId')
                const subjectId = requireNonBlank(input.subjectId, 'subjectId')
                if ((await projectAccessStatement.get(projectId, subjectId)) === null) return null

                const channelId = requireNonBlank(input.channelId, 'channelId')
                const provider = requireNonBlank(input.provider, 'provider')
                const limit = normalizeKnownContentLimit(input.limit)
                const publicationIds = normalizePublicationIds(input.publicationIds)
                const rows =
                    publicationIds.length === 0
                        ? await listKnownContentStatement.all(projectId, channelId, provider, limit)
                        : await listSelectedKnownContentStatement(publicationIds).all(
                              projectId,
                              channelId,
                              provider,
                              ...publicationIds
                          )

                return rows.slice(0, limit).map(row => ({
                    channelId: row.channelId,
                    postdotEntityType: 'publication',
                    postdotEntityId: row.postdotEntityId,
                    providerSubjectId: row.providerSubjectId,
                    providerSubjectLabel: null,
                }))
            }, 'deferred')
        },
    }
}

export type ProviderAnalyticsStore = ReturnType<typeof createProviderAnalyticsStore>

function normalizeObservation(
    input: ProviderAnalyticsObservationInput,
    projectId: string
): ProviderAnalyticsObservationInput {
    if (input.projectId !== projectId) {
        throw new DomainInvariantError(
            'project_mismatch',
            `Observation must belong to project ${projectId}`
        )
    }

    const provider = requireNonBlank(input.provider, 'provider')
    const providerSubjectId = requireNonBlank(input.providerSubjectId, 'providerSubjectId')
    const metricName = requireNonBlank(input.metricName, 'metricName')
    const unit = requireNonBlank(input.unit, 'unit')
    const aggregation = requireNonBlank(input.aggregation, 'aggregation')
    const provenance = requireNonBlank(input.provenance, 'provenance')
    if (!providerAnalyticsSubjectTypes.includes(input.subjectType)) {
        throw new DomainInvariantError('invalid_input', 'subjectType is invalid')
    }
    if (!providerAnalyticsAvailabilityStates.includes(input.availability)) {
        throw new DomainInvariantError('invalid_input', 'availability is invalid')
    }
    if (!providerAnalyticsFreshnessStates.includes(input.freshness)) {
        throw new DomainInvariantError('invalid_input', 'freshness is invalid')
    }

    const providerSubjectLabel = normalizeOptionalText(
        input.providerSubjectLabel,
        'providerSubjectLabel'
    )
    const providerContentRevisionId = normalizeOptionalText(
        input.providerContentRevisionId,
        'providerContentRevisionId'
    )
    const postdotEntityType = normalizeOptionalEntityType(input.postdotEntityType)
    const postdotEntityId = normalizeOptionalText(input.postdotEntityId, 'postdotEntityId')
    if ((postdotEntityType === null) !== (postdotEntityId === null)) {
        throw new DomainInvariantError(
            'invalid_input',
            'postdotEntityType and postdotEntityId must be provided together'
        )
    }

    const value = input.value === null ? null : input.value
    if (value !== null && (!Number.isFinite(value) || value < 0)) {
        throw new DomainInvariantError('invalid_input', 'observation value must be non-negative')
    }
    if ((input.availability === 'measured') !== (value !== null)) {
        throw new DomainInvariantError(
            'invalid_input',
            'measured observations require a value and unavailable observations must not have one'
        )
    }

    const reportingPeriodStart = normalizeOptionalTimestamp(
        input.reportingPeriodStart,
        'reportingPeriodStart'
    )
    const reportingPeriodEnd = normalizeOptionalTimestamp(
        input.reportingPeriodEnd,
        'reportingPeriodEnd'
    )
    if (
        (reportingPeriodStart === null) !== (reportingPeriodEnd === null) ||
        (reportingPeriodStart !== null &&
            reportingPeriodEnd !== null &&
            reportingPeriodEnd <= reportingPeriodStart)
    ) {
        throw new DomainInvariantError(
            'invalid_time',
            'reportingPeriodStart and reportingPeriodEnd must describe a non-empty period'
        )
    }

    return {
        projectId,
        provider,
        subjectType: input.subjectType,
        providerSubjectId,
        providerSubjectLabel,
        providerContentRevisionId,
        postdotEntityType,
        postdotEntityId,
        metricName,
        value,
        unit,
        aggregation,
        reportingPeriodStart,
        reportingPeriodEnd,
        observedAt: normalizeOptionalTimestamp(input.observedAt, 'observedAt'),
        fetchedAt: requireTimestamp(input.fetchedAt, 'fetchedAt'),
        availability: input.availability,
        freshness: input.freshness,
        provenance,
    }
}

function normalizeOptionalText(value: string | null | undefined, field: string): string | null {
    if (value === undefined || value === null) return null
    return requireNonBlank(value, field)
}

function normalizeOptionalTimestamp(
    value: number | null | undefined,
    field: string
): number | null {
    if (value === undefined || value === null) return null
    return requireTimestamp(value, field)
}

function normalizeOptionalSubjectType(
    value: ProviderAnalyticsSubjectType | null | undefined
): ProviderAnalyticsSubjectType | null {
    if (value === undefined || value === null) return null
    if (!providerAnalyticsSubjectTypes.includes(value)) {
        throw new DomainInvariantError('invalid_input', 'subjectType is invalid')
    }
    return value
}

function normalizeOptionalEntityType(
    value: ProviderAnalyticsPostdotEntityType | null | undefined
): ProviderAnalyticsPostdotEntityType | null {
    if (value === undefined || value === null) return null
    if (!providerAnalyticsPostdotEntityTypes.includes(value)) {
        throw new DomainInvariantError('invalid_input', 'postdotEntityType is invalid')
    }
    return value
}

function normalizeLimit(value: number | undefined): number {
    if (value === undefined) return defaultObservationLimit
    if (!Number.isSafeInteger(value) || value < 1 || value > maximumObservationLimit) {
        throw new DomainInvariantError(
            'invalid_input',
            `limit must be between 1 and ${maximumObservationLimit}`
        )
    }
    return value
}

function normalizeKnownContentLimit(value: number | undefined): number {
    if (value === undefined) return maximumKnownContentLimit
    if (!Number.isSafeInteger(value) || value < 1 || value > maximumKnownContentLimit) {
        throw new DomainInvariantError(
            'invalid_input',
            `known content limit must be between 1 and ${maximumKnownContentLimit}`
        )
    }
    return value
}

function normalizePublicationIds(value: readonly string[] | undefined): string[] {
    if (value === undefined) return []
    const ids = [...new Set(value.map(id => requireNonBlank(id, 'publicationId')))]
    if (ids.length > maximumKnownContentLimit) {
        throw new DomainInvariantError(
            'invalid_input',
            `at most ${maximumKnownContentLimit} publicationIds may be collected at once`
        )
    }
    return ids
}

function normalizeLatestPublicationIds(value: readonly string[] | undefined): string[] {
    if (!Array.isArray(value) || value.length === 0) {
        throw new DomainInvariantError(
            'invalid_input',
            'publicationIds must contain between 1 and ' + maximumKnownContentLimit + ' ids'
        )
    }
    if (value.length > maximumKnownContentLimit) {
        throw new DomainInvariantError(
            'invalid_input',
            'publicationIds must contain between 1 and ' + maximumKnownContentLimit + ' ids'
        )
    }

    const ids = value.map(id => {
        if (typeof id !== 'string') {
            throw new DomainInvariantError('invalid_input', 'publicationIds must be strings')
        }
        return requireNonBlank(id, 'publicationId')
    })
    if (new Set(ids).size !== ids.length) {
        throw new DomainInvariantError('invalid_input', 'publicationIds must be distinct')
    }

    return ids
}

function toObservation(row: ObservationRow): ProviderAnalyticsObservation {
    return {
        id: row.id,
        projectId: row.projectId,
        provider: row.provider,
        subjectType: row.subjectType,
        providerSubjectId: row.providerSubjectId,
        providerSubjectLabel: row.providerSubjectLabel,
        providerContentRevisionId: row.providerContentRevisionId,
        postdotEntityType: row.postdotEntityType,
        postdotEntityId: row.postdotEntityId,
        metricName: row.metricName,
        value: row.value,
        unit: row.unit,
        aggregation: row.aggregation,
        reportingPeriodStart: row.reportingPeriodStart,
        reportingPeriodEnd: row.reportingPeriodEnd,
        observedAt: row.observedAt,
        fetchedAt: row.fetchedAt,
        availability: row.availability,
        freshness: row.freshness,
        provenance: row.provenance,
    }
}

function encodeObservationCursor(row: Pick<ObservationRow, 'fetchedAt' | 'id'>): string {
    return Buffer.from(JSON.stringify([row.fetchedAt, row.id])).toString('base64url')
}
function decodeObservationCursor(
    value: string | null | undefined
): readonly [number, string] | null {
    if (value == null) return null
    try {
        if (!value || value.length > 2048 || !/^[A-Za-z0-9_-]+$/.test(value))
            throw new Error('Invalid cursor')
        const parsed: unknown = JSON.parse(Buffer.from(value, 'base64url').toString())
        if (
            !Array.isArray(parsed) ||
            parsed.length !== 2 ||
            !Number.isSafeInteger(parsed[0]) ||
            parsed[0] < 0 ||
            typeof parsed[1] !== 'string' ||
            !parsed[1].trim()
        )
            throw new Error('Invalid cursor')
        return [parsed[0], parsed[1]]
    } catch {
        throw new DomainInvariantError('invalid_input', 'Invalid provider analytics cursor')
    }
}
