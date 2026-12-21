import { randomUUID } from 'node:crypto'

import type { DatabaseHandle } from './client'

/**
 * AI media generation jobs (migration 0097): one row per generation request,
 * following the `project_exports` leased-job pattern. The row is the unit of
 * spend and the audit record, so it is never deleted while its cost matters.
 *
 * Unlike an export, submitting twice spends money twice off-platform. The
 * lease therefore covers submission itself: `markSubmitting` writes
 * `effect_started_at` in the same update that takes the lease, before any
 * provider call. A job recovered after a crash with that fence set and no
 * external id is parked as `submit_ambiguous` by
 * `recoverInterruptedSubmissions`, never blindly submitted again; a job still
 * `queued`, or claimed without the fence, is safe to submit.
 *
 * The monthly image cap lives on `installation_assistant_config` beside the
 * token caps (0093). A null cap means unlimited. The billable count for a
 * month is every image job past the fence, whatever status it reached, and
 * `reserveImageJob` checks it atomically with the fence so concurrent starts
 * cannot race past it. One job per idempotency key replays instead of
 * spending twice when a durable call is retried after a crash.
 */

export const mediaGenerationModalities = ['image', 'video', 'audio'] as const
export type MediaGenerationModality = (typeof mediaGenerationModalities)[number]

export const mediaGenerationJobStatuses = [
    'queued',
    'submitting',
    'running',
    'submit_ambiguous',
    'completed',
    'failed',
    'cancelled',
] as const
export type MediaGenerationJobStatus = (typeof mediaGenerationJobStatuses)[number]

export interface MediaGenerationJob {
    readonly id: string
    readonly projectId: string
    readonly userId: string | null
    readonly modality: MediaGenerationModality
    readonly status: MediaGenerationJobStatus
    readonly providerConnectionId: string | null
    readonly modelId: string | null
    readonly prompt: string
    readonly parametersJson: string
    readonly effectStartedAt: number | null
    readonly externalJobId: string | null
    readonly idempotencyKey: string | null
    readonly mediaAssetId: string | null
    readonly estimatedCostMicros: number | null
    readonly errorMessage: string | null
    readonly leaseOwner: string | null
    readonly leaseExpiresAt: number | null
    readonly createdAt: number
    readonly updatedAt: number
    readonly completedAt: number | null
}

export interface CreateMediaGenerationJobInput {
    readonly projectId: string
    readonly userId?: string | null
    readonly modality?: MediaGenerationModality
    readonly providerConnectionId?: string | null
    readonly modelId?: string | null
    readonly prompt: string
    readonly parameters?: Readonly<Record<string, unknown>>
    readonly estimatedCostMicros?: number | null
    /** Durable caller key (`call-<callId>`); one job per key, enforced by index. */
    readonly idempotencyKey?: string | null
    readonly at?: number
}

/**
 * Outcome of the atomic cap check + idempotency lookup + fence: the caller may
 * spend only on `reserved`; `existing` replays or refuses by the row's status.
 */
export type ReserveMediaGenerationJobResult =
    | { readonly kind: 'reserved'; readonly job: MediaGenerationJob }
    | { readonly kind: 'existing'; readonly job: MediaGenerationJob }
    | { readonly kind: 'cap_exceeded'; readonly count: number; readonly cap: number }

export interface MediaGenerationMonthlyCapStatus {
    /** Start of the calendar month (UTC, epoch ms) the count covers. */
    readonly monthStart: number
    /** Image jobs that passed the submission fence this month (money may have been spent). */
    readonly count: number
    /** Installation cap for the month; null means unlimited. */
    readonly cap: number | null
    readonly allowed: boolean
}

interface JobRow {
    readonly id: string
    readonly project_id: string
    readonly user_id: string | null
    readonly modality: MediaGenerationModality
    readonly status: MediaGenerationJobStatus
    readonly provider_connection_id: string | null
    readonly model_id: string | null
    readonly prompt: string
    readonly parameters_json: string
    readonly effect_started_at: number | null
    readonly external_job_id: string | null
    readonly idempotency_key: string | null
    readonly media_asset_id: string | null
    readonly estimated_cost_micros: number | null
    readonly error_message: string | null
    readonly lease_owner: string | null
    readonly lease_expires_at: number | null
    readonly created_at: number
    readonly updated_at: number
    readonly completed_at: number | null
}

const jobColumns = `"id", "project_id", "user_id", "modality", "status", "provider_connection_id",
    "model_id", "prompt", "parameters_json", "effect_started_at", "external_job_id", "idempotency_key",
    "media_asset_id", "estimated_cost_micros", "error_message", "lease_owner",
    "lease_expires_at", "created_at", "updated_at", "completed_at"`

function toJob(row: JobRow): MediaGenerationJob {
    return {
        id: row.id,
        projectId: row.project_id,
        userId: row.user_id,
        modality: row.modality,
        status: row.status,
        providerConnectionId: row.provider_connection_id,
        modelId: row.model_id,
        prompt: row.prompt,
        parametersJson: row.parameters_json,
        effectStartedAt: row.effect_started_at === null ? null : Number(row.effect_started_at),
        externalJobId: row.external_job_id,
        idempotencyKey: row.idempotency_key,
        mediaAssetId: row.media_asset_id,
        estimatedCostMicros:
            row.estimated_cost_micros === null ? null : Number(row.estimated_cost_micros),
        errorMessage: row.error_message,
        leaseOwner: row.lease_owner,
        leaseExpiresAt: row.lease_expires_at === null ? null : Number(row.lease_expires_at),
        createdAt: Number(row.created_at),
        updatedAt: Number(row.updated_at),
        completedAt: row.completed_at === null ? null : Number(row.completed_at),
    }
}

function monthStartOf(timestamp: number): number {
    const date = new Date(timestamp)
    return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), 1)
}

export const submitAmbiguousMessage =
    'The provider submission was interrupted and may have been charged. Postdot will not submit it again automatically.'

export function createMediaGenerationStore(
    database: DatabaseHandle,
    options: { readonly now?: () => number; readonly createId?: () => string } = {}
) {
    const { sql } = database
    const now = options.now ?? Date.now
    const createId = options.createId ?? randomUUID

    async function load(id: string): Promise<MediaGenerationJob | null> {
        const row = await sql
            .statement<JobRow>(`select ${jobColumns} from "media_generation_jobs" where "id" = ?1`)
            .get(id)
        return row === null ? null : toJob(row)
    }

    return {
        /** Records one generation request as queued; nothing is spent yet. */
        async createJob(input: CreateMediaGenerationJobInput): Promise<MediaGenerationJob> {
            const at = input.at ?? now()
            const id = createId()
            await sql
                .statement(
                    `insert into "media_generation_jobs"
                        ("id", "project_id", "user_id", "modality", "prompt", "parameters_json",
                         "provider_connection_id", "model_id", "estimated_cost_micros",
                         "idempotency_key", "created_at", "updated_at")
                     values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?11)`
                )
                .run(
                    id,
                    input.projectId,
                    input.userId ?? null,
                    input.modality ?? 'image',
                    input.prompt,
                    JSON.stringify(input.parameters ?? {}),
                    input.providerConnectionId ?? null,
                    input.modelId ?? null,
                    input.estimatedCostMicros ?? null,
                    input.idempotencyKey ?? null,
                    at
                )
            const job = await load(id)
            if (job === null) throw new Error('generation job row vanished after its insert')
            return job
        },

        async getJob(projectId: string, jobId: string): Promise<MediaGenerationJob | null> {
            const row = await sql
                .statement<JobRow>(
                    `select ${jobColumns} from "media_generation_jobs"
                     where "project_id" = ?1 and "id" = ?2`
                )
                .get(projectId, jobId)
            return row === null ? null : toJob(row)
        },

        /** Newest first, so a project sees its latest generations at the top. */
        async listJobs(projectId: string, limit = 20): Promise<readonly MediaGenerationJob[]> {
            const rows = await sql
                .statement<JobRow>(
                    `select ${jobColumns} from "media_generation_jobs" where "project_id" = ?1
                     order by "created_at" desc limit ?2`
                )
                .all(projectId, limit)
            return rows.map(toJob)
        },

        /**
         * Takes the lease and writes the submission fence in one update, before
         * the provider is called. Only a queued row can be fenced; a row that is
         * already in flight keeps its first fence, so a retry never re-submits.
         */
        async markSubmitting(input: {
            readonly id: string
            readonly leaseOwner: string
            readonly at: number
            readonly leaseExpiresAt: number
        }): Promise<boolean> {
            const result = await sql
                .statement(
                    `update "media_generation_jobs"
                     set "status" = 'submitting', "effect_started_at" = ?2, "lease_owner" = ?3,
                         "lease_expires_at" = ?4, "updated_at" = ?2, "error_message" = null
                     where "id" = ?1 and "status" = 'queued'`
                )
                .run(input.id, input.at, input.leaseOwner, input.leaseExpiresAt)
            return result.changes > 0
        },

        /** Moves a fenced submission to running once the provider accepted it. */
        async markRunning(input: {
            readonly id: string
            readonly externalJobId?: string | null
            readonly at: number
        }): Promise<boolean> {
            const result = await sql
                .statement(
                    `update "media_generation_jobs"
                     set "status" = 'running', "external_job_id" = coalesce(?2, "external_job_id"),
                         "updated_at" = ?3
                     where "id" = ?1 and "status" = 'submitting'`
                )
                .run(input.id, input.externalJobId ?? null, input.at)
            return result.changes > 0
        },

        /**
         * Fenced completion: only a job still submitting or running can complete,
         * and the row must name the asset it produced.
         */
        async completeJob(input: {
            readonly id: string
            readonly mediaAssetId: string
            readonly at: number
        }): Promise<boolean> {
            const result = await sql
                .statement(
                    `update "media_generation_jobs"
                     set "status" = 'completed', "media_asset_id" = ?2, "completed_at" = ?3,
                         "updated_at" = ?3, "error_message" = null, "lease_owner" = null,
                         "lease_expires_at" = null
                     where "id" = ?1 and "status" in ('submitting', 'running')`
                )
                .run(input.id, input.mediaAssetId, input.at)
            return result.changes > 0
        },

        /** Fenced failure: a job that already completed or was parked stays as it is. */
        async failJob(input: {
            readonly id: string
            readonly errorMessage: string
            readonly at: number
        }): Promise<boolean> {
            const result = await sql
                .statement(
                    `update "media_generation_jobs"
                     set "status" = 'failed', "error_message" = ?2, "completed_at" = ?3,
                         "updated_at" = ?3, "lease_owner" = null, "lease_expires_at" = null
                     where "id" = ?1 and "status" in ('submitting', 'running')`
                )
                .run(input.id, input.errorMessage.slice(0, 500), input.at)
            return result.changes > 0
        },

        /** Cancels a job that has not finished; a completed job keeps its asset record. */
        async cancelJob(input: { readonly id: string; readonly at: number }): Promise<boolean> {
            const result = await sql
                .statement(
                    `update "media_generation_jobs"
                     set "status" = 'cancelled', "completed_at" = ?2, "updated_at" = ?2,
                         "lease_owner" = null, "lease_expires_at" = null
                     where "id" = ?1 and "status" in ('queued', 'submitting', 'running')`
                )
                .run(input.id, input.at)
            return result.changes > 0
        },

        /**
         * Recovery sweep for interrupted submissions. A submitting row whose
         * lease has lapsed already passed the fence, so the provider may have
         * been charged: park it as `submit_ambiguous` instead of submitting
         * again. A submitting row without the fence never reached the provider
         * and goes back to queued. Returns the ids parked as ambiguous.
         */
        async recoverInterruptedSubmissions(input: {
            readonly at: number
            /** When set, only this modality is swept (the video runner's 10s tick). */
            readonly modality?: MediaGenerationModality
        }): Promise<readonly string[]> {
            const modalityFilter = input.modality === undefined ? '' : ' and "modality" = ?3'
            const parkSql = `
                    update "media_generation_jobs"
                    set "status" = 'submit_ambiguous', "error_message" = ?2, "updated_at" = ?1,
                        "lease_owner" = null, "lease_expires_at" = null
                    where "status" = 'submitting' and "effect_started_at" is not null
                      and ("lease_expires_at" is null or "lease_expires_at" <= ?1)${modalityFilter}
                    returning "id"
                `
            const parked =
                input.modality === undefined
                    ? await sql
                          .statement<{ readonly id: string }, [number, string]>(parkSql)
                          .all(input.at, submitAmbiguousMessage)
                    : await sql
                          .statement<{ readonly id: string }, [number, string, string]>(parkSql)
                          .all(input.at, submitAmbiguousMessage, input.modality)
            await sql
                .statement(
                    `update "media_generation_jobs"
                     set "status" = 'queued', "updated_at" = ?1,
                         "lease_owner" = null, "lease_expires_at" = null
                     where "status" = 'submitting' and "effect_started_at" is null
                       and ("lease_expires_at" is null or "lease_expires_at" <= ?1)${input.modality === undefined ? '' : ' and "modality" = ?2'}`
                )
                .run(
                    ...(input.modality === undefined
                        ? ([input.at] as const)
                        : ([input.at, input.modality] as const))
                )
            return parked.map(row => row.id)
        },

        /**
         * This month's billable count against the installation cap: image jobs
         * whose submission fence is set, whatever status they reached after it.
         * A fenced failure may still have been charged by the provider, so it
         * counts; a job cancelled before the fence never spent and does not.
         */
        async monthlyCapStatus(options?: {
            readonly at?: number
        }): Promise<MediaGenerationMonthlyCapStatus> {
            const at = options?.at ?? now()
            const monthStart = monthStartOf(at)
            const start = new Date(monthStart)
            const nextMonthStart = Date.UTC(start.getUTCFullYear(), start.getUTCMonth() + 1, 1)
            const counted = await sql
                .statement<{ readonly count: number }, [number, number]>(`
                    select count(*) as "count" from "media_generation_jobs"
                    where "created_at" >= ?1 and "created_at" < ?2
                      and "modality" = 'image' and "effect_started_at" is not null
                `)
                .get(monthStart, nextMonthStart)
            const capRow = await sql
                .statement<{ readonly cap: number | null }, []>(`
                    select "monthly_image_generation_cap" as "cap"
                    from "installation_assistant_config" where "id" = 'default'
                `)
                .get()
            const cap =
                capRow?.cap === null || capRow?.cap === undefined ? null : Number(capRow.cap)
            const count = Number(counted?.count ?? 0)
            return { monthStart, count, cap, allowed: cap === null || count < cap }
        },

        /** The one job a durable call key owns, whichever project it sits in. */
        async getJobByIdempotencyKey(key: string): Promise<MediaGenerationJob | null> {
            const row = await sql
                .statement<JobRow>(
                    `select ${jobColumns} from "media_generation_jobs" where "idempotency_key" = ?1`
                )
                .get(key)
            return row === null ? null : toJob(row)
        },

        /**
         * Cap check, idempotency lookup and submission fence in one immediate
         * transaction, so concurrent starts cannot race past the monthly cap
         * and a retried durable call can never fence (or spend) twice. A
         * queued row found by key is fenced here and reported `reserved`; a
         * row past the fence is reported `existing` for the caller to replay
         * or refuse by status.
         */
        async reserveImageJob(input: {
            readonly projectId: string
            readonly userId?: string | null
            readonly providerConnectionId?: string | null
            readonly modelId?: string | null
            readonly prompt: string
            readonly parameters?: Readonly<Record<string, unknown>>
            readonly estimatedCostMicros?: number | null
            readonly idempotencyKey: string | null
            readonly leaseOwner: string
            readonly at: number
            readonly leaseExpiresAt: number
        }): Promise<ReserveMediaGenerationJobResult> {
            return sql.transaction(async () => {
                const fence = async (jobId: string) => {
                    await sql
                        .statement(
                            `update "media_generation_jobs"
                             set "status" = 'submitting', "effect_started_at" = ?2,
                                 "lease_owner" = ?3, "lease_expires_at" = ?4, "updated_at" = ?2,
                                 "error_message" = null
                             where "id" = ?1 and "status" = 'queued'`
                        )
                        .run(jobId, input.at, input.leaseOwner, input.leaseExpiresAt)
                }
                const loadById = async (jobId: string) => {
                    const row = await sql
                        .statement<JobRow>(
                            `select ${jobColumns} from "media_generation_jobs" where "id" = ?1`
                        )
                        .get(jobId)
                    if (row === null) throw new Error('generation job row vanished in reserve')
                    return toJob(row)
                }

                const monthStart = monthStartOf(input.at)
                const startDate = new Date(monthStart)
                const nextMonthStart = Date.UTC(
                    startDate.getUTCFullYear(),
                    startDate.getUTCMonth() + 1,
                    1
                )
                const counted = await sql
                    .statement<{ readonly count: number }, [number, number]>(`
                        select count(*) as "count" from "media_generation_jobs"
                        where "created_at" >= ?1 and "created_at" < ?2
                          and "modality" = 'image' and "effect_started_at" is not null
                    `)
                    .get(monthStart, nextMonthStart)
                const capRow = await sql
                    .statement<{ readonly cap: number | null }, []>(`
                        select "monthly_image_generation_cap" as "cap"
                        from "installation_assistant_config" where "id" = 'default'
                    `)
                    .get()
                const cap =
                    capRow?.cap === null || capRow?.cap === undefined ? null : Number(capRow.cap)
                const count = Number(counted?.count ?? 0)

                if (input.idempotencyKey !== null) {
                    const existing = await sql
                        .statement<JobRow>(
                            `select ${jobColumns} from "media_generation_jobs"
                             where "idempotency_key" = ?1`
                        )
                        .get(input.idempotencyKey)
                    if (existing !== null) {
                        if (existing.status !== 'queued')
                            return { kind: 'existing', job: toJob(existing) }
                        if (cap !== null && count >= cap)
                            return { kind: 'cap_exceeded', count, cap }
                        await fence(existing.id)
                        return { kind: 'reserved', job: await loadById(existing.id) }
                    }
                }

                if (cap !== null && count >= cap) return { kind: 'cap_exceeded', count, cap }

                const id = createId()
                await sql
                    .statement(
                        `insert into "media_generation_jobs"
                            ("id", "project_id", "user_id", "modality", "prompt", "parameters_json",
                             "provider_connection_id", "model_id", "estimated_cost_micros",
                             "idempotency_key", "created_at", "updated_at")
                         values (?1, ?2, ?3, 'image', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`
                    )
                    .run(
                        id,
                        input.projectId,
                        input.userId ?? null,
                        input.prompt,
                        JSON.stringify(input.parameters ?? {}),
                        input.providerConnectionId ?? null,
                        input.modelId ?? null,
                        input.estimatedCostMicros ?? null,
                        input.idempotencyKey,
                        input.at
                    )
                await fence(id)
                return { kind: 'reserved', job: await loadById(id) }
            }, 'immediate')
        },

        /**
         * Records one video request as queued, replaying the row a durable
         * call key already owns. Unlike images the job is not fenced here: the
         * leased runner fences submission when it claims the row, because a
         * video submit is followed by minutes of polling, not one call.
         */
        async reserveVideoJob(input: {
            readonly projectId: string
            readonly userId?: string | null
            readonly providerConnectionId?: string | null
            readonly modelId?: string | null
            readonly prompt: string
            readonly parameters?: Readonly<Record<string, unknown>>
            readonly estimatedCostMicros?: number | null
            readonly idempotencyKey: string | null
            readonly at: number
        }): Promise<
            | { readonly kind: 'reserved'; readonly job: MediaGenerationJob }
            | { readonly kind: 'existing'; readonly job: MediaGenerationJob }
        > {
            return sql.transaction(async () => {
                const loadById = async (jobId: string) => {
                    const row = await sql
                        .statement<JobRow>(
                            `select ${jobColumns} from "media_generation_jobs" where "id" = ?1`
                        )
                        .get(jobId)
                    if (row === null) throw new Error('generation job row vanished in reserve')
                    return toJob(row)
                }
                if (input.idempotencyKey !== null) {
                    const existing = await sql
                        .statement<JobRow>(
                            `select ${jobColumns} from "media_generation_jobs"
                             where "idempotency_key" = ?1`
                        )
                        .get(input.idempotencyKey)
                    if (existing !== null) return { kind: 'existing', job: toJob(existing) }
                }
                const id = createId()
                await sql
                    .statement(
                        `insert into "media_generation_jobs"
                            ("id", "project_id", "user_id", "modality", "prompt", "parameters_json",
                             "provider_connection_id", "model_id", "estimated_cost_micros",
                             "idempotency_key", "created_at", "updated_at")
                         values (?1, ?2, ?3, 'video', ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?10)`
                    )
                    .run(
                        id,
                        input.projectId,
                        input.userId ?? null,
                        input.prompt,
                        JSON.stringify(input.parameters ?? {}),
                        input.providerConnectionId ?? null,
                        input.modelId ?? null,
                        input.estimatedCostMicros ?? null,
                        input.idempotencyKey,
                        input.at
                    )
                return { kind: 'reserved', job: await loadById(id) }
            }, 'immediate')
        },

        /**
         * Video jobs a runner may take, oldest first: queued rows, unfenced
         * submissions whose lease lapsed (never reached the provider), and
         * running rows whose lease lapsed (safe to resume polling). A fenced
         * submission with no external id is never listed: recovery parks it
         * as `submit_ambiguous` instead.
         */
        async claimableVideoJobs(
            limit: number,
            at: number
        ): Promise<readonly MediaGenerationJob[]> {
            const rows = await sql
                .statement<JobRow>(
                    `select ${jobColumns} from "media_generation_jobs"
                     where "modality" = 'video' and (
                         "status" = 'queued'
                         or ("status" = 'submitting' and "effect_started_at" is null
                             and ("lease_expires_at" is null or "lease_expires_at" <= ?1))
                         or ("status" = 'running'
                             and ("lease_expires_at" is null or "lease_expires_at" <= ?1))
                     )
                     order by "created_at" asc limit ?2`
                )
                .all(at, limit)
            return rows.map(toJob)
        },

        /**
         * Takes the lease for one attempt. A queued (or never-fenced) row is
         * fenced in the same update — `submit` — so the provider call that
         * follows can never be blindly repeated after a crash. A lapsed
         * running row only changes lease owner — `poll` — because resuming a
         * poll is free. Returns null when a live lease or a terminal status
         * already owns the row.
         */
        async claimVideoJob(input: {
            readonly id: string
            readonly leaseOwner: string
            readonly at: number
            readonly leaseExpiresAt: number
        }): Promise<MediaGenerationClaimAction | null> {
            return sql.transaction(async () => {
                const fence = await sql
                    .statement(
                        `update "media_generation_jobs"
                         set "status" = 'submitting', "effect_started_at" = ?2, "lease_owner" = ?3,
                             "lease_expires_at" = ?4, "updated_at" = ?2, "error_message" = null
                         where "id" = ?1 and "status" = 'queued'`
                    )
                    .run(input.id, input.at, input.leaseOwner, input.leaseExpiresAt)
                if (fence.changes > 0) return 'submit' as const
                const unfencedClaim = await sql
                    .statement(
                        `update "media_generation_jobs"
                         set "status" = 'submitting', "effect_started_at" = ?2, "lease_owner" = ?3,
                             "lease_expires_at" = ?4, "updated_at" = ?2, "error_message" = null
                         where "id" = ?1 and "status" = 'submitting' and "effect_started_at" is null
                           and ("lease_expires_at" is null or "lease_expires_at" <= ?2)`
                    )
                    .run(input.id, input.at, input.leaseOwner, input.leaseExpiresAt)
                if (unfencedClaim.changes > 0) return 'submit' as const
                const resumed = await sql
                    .statement(
                        `update "media_generation_jobs"
                         set "lease_owner" = ?3, "lease_expires_at" = ?4, "updated_at" = ?2
                         where "id" = ?1 and "status" = 'running'
                           and ("lease_expires_at" is null or "lease_expires_at" <= ?2)`
                    )
                    .run(input.id, input.at, input.leaseOwner, input.leaseExpiresAt)
                return resumed.changes > 0 ? ('poll' as const) : null
            }, 'immediate')
        },

        /**
         * Renews a live video lease. Like the export heartbeat, a lapsed lease
         * cannot be revived: the row stays reclaimable and this attempt loses
         * the right to finish it.
         */
        async heartbeatVideoJob(input: {
            readonly id: string
            readonly leaseOwner: string
            readonly at: number
            readonly leaseExpiresAt: number
        }): Promise<boolean> {
            const result = await sql
                .statement(
                    `update "media_generation_jobs" set "lease_expires_at" = ?2
                     where "id" = ?1 and "lease_owner" = ?3
                       and "status" in ('submitting', 'running')
                       and "lease_expires_at" is not null and "lease_expires_at" > ?4`
                )
                .run(input.id, input.leaseExpiresAt, input.leaseOwner, input.at)
            return result.changes > 0
        },

        /** Owner-fenced completion: a superseded attempt cannot finish the row. */
        async completeVideoJob(input: {
            readonly id: string
            readonly leaseOwner: string
            readonly mediaAssetId: string
            readonly at: number
        }): Promise<boolean> {
            const result = await sql
                .statement(
                    `update "media_generation_jobs"
                     set "status" = 'completed', "media_asset_id" = ?3, "completed_at" = ?4,
                         "updated_at" = ?4, "error_message" = null, "lease_owner" = null,
                         "lease_expires_at" = null
                     where "id" = ?1 and "lease_owner" = ?2 and "status" in ('submitting', 'running')`
                )
                .run(input.id, input.leaseOwner, input.mediaAssetId, input.at)
            return result.changes > 0
        },

        /** Owner-fenced failure: a superseded attempt cannot fail the row. */
        async failVideoJob(input: {
            readonly id: string
            readonly leaseOwner: string
            readonly errorMessage: string
            readonly at: number
        }): Promise<boolean> {
            const result = await sql
                .statement(
                    `update "media_generation_jobs"
                     set "status" = 'failed', "error_message" = ?3, "completed_at" = ?4,
                         "updated_at" = ?4, "lease_owner" = null, "lease_expires_at" = null
                     where "id" = ?1 and "lease_owner" = ?2 and "status" in ('submitting', 'running')`
                )
                .run(input.id, input.leaseOwner, input.errorMessage.slice(0, 500), input.at)
            return result.changes > 0
        },

        /**
         * Owner-fenced park for an ambiguous submission: the provider call
         * may have landed (timeout, dropped connection, unreadable reply), so
         * the job stops as `submit_ambiguous` with the may-have-been-charged
         * message instead of a plain failure a person might retry blindly.
         */
        async markVideoJobSubmitAmbiguous(input: {
            readonly id: string
            readonly leaseOwner: string
            readonly at: number
        }): Promise<boolean> {
            const result = await sql
                .statement(
                    `update "media_generation_jobs"
                     set "status" = 'submit_ambiguous', "error_message" = ?3, "updated_at" = ?4,
                         "lease_owner" = null, "lease_expires_at" = null
                     where "id" = ?1 and "lease_owner" = ?2 and "status" = 'submitting'`
                )
                .run(input.id, input.leaseOwner, submitAmbiguousMessage, input.at)
            return result.changes > 0
        },
    }
}

/** What a claimed video job needs next: submit once, or resume polling. */
export type MediaGenerationClaimAction = 'submit' | 'poll'

export type MediaGenerationStore = ReturnType<typeof createMediaGenerationStore>
