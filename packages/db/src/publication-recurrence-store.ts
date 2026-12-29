import {
    DomainInvariantError,
    nextRecurrenceInstants,
    pickRecurrenceVariantIndex,
    requireNonBlank,
    requireTimestamp,
    type Publication,
    type PublicationRecurrenceCadence,
    type TargetContent,
} from '@postdot/core'

import { defineTransaction, recordDatabaseCommitProject, type DatabaseHandle } from './client'
import { contentHash, isRecord } from './manual-store/content-codec'
import { toActor, toPublication } from './manual-store/mappers'
import type { ActorRow, PublicationRow } from './manual-store/rows'
import { publicationColumns } from './manual-store/sql-fragments'

export const recurrenceMinIntervalDays = 7
export const recurrenceMaxIntervalDays = 365
const recurrenceVariantMaxLength = 10_000

export interface SetPublicationRecurrenceInput {
    readonly projectId: string
    readonly publicationId: string
    readonly subjectId: string
    readonly enabled: boolean
    /** Legacy interval spelling; ignored when `cadence` is given. */
    readonly intervalDays?: number
    readonly cadence?: PublicationRecurrenceCadence
    readonly maxRuns?: number | null
    readonly endsAt?: number | null
    /** Pause (true) or resume (false) the chain; omitted keeps the current state. */
    readonly paused?: boolean
    /** Replacement texts for successors: omitted keeps, empty clears, otherwise 2 to 5. */
    readonly variants?: readonly string[]
    readonly rotation?: 'ordered' | 'shuffle'
}

/** The cadence a stored row carries, or null when repetition is not configured. */
function recurrenceCadenceOf(row: {
    readonly recurrenceCadenceKind?: string | null
    readonly recurrenceWeekday?: number | null
    readonly recurrenceTime?: string | null
    readonly recurrenceIntervalDays?: number | null
}): PublicationRecurrenceCadence | null {
    if (row.recurrenceCadenceKind === 'weekday') {
        return {
            kind: 'weekday',
            weekday: row.recurrenceWeekday ?? 1,
            time: row.recurrenceTime ?? '09:00',
        }
    }
    return row.recurrenceIntervalDays == null
        ? null
        : { kind: 'interval', intervalDays: row.recurrenceIntervalDays }
}

function parseRecurrenceVariants(value: string | null | undefined): readonly string[] {
    if (value === null || value === undefined || value === '') return []
    try {
        const parsed: unknown = JSON.parse(value)
        return Array.isArray(parsed)
            ? parsed.filter((item): item is string => typeof item === 'string')
            : []
    } catch {
        return []
    }
}

/** Replace every string equal to `from` in a parsed JSON value; returns the new value and whether it changed. */
function replaceTextDeep(
    value: unknown,
    from: string,
    to: string
): { readonly value: unknown; readonly changed: boolean } {
    if (typeof value === 'string') {
        return value === from ? { value: to, changed: true } : { value, changed: false }
    }
    if (Array.isArray(value)) {
        let changed = false
        const next = value.map(item => {
            const result = replaceTextDeep(item, from, to)
            if (result.changed) changed = true
            return result.value
        })
        return { value: changed ? next : value, changed }
    }
    if (isRecord(value)) {
        let changed = false
        const next: Record<string, unknown> = {}
        for (const [key, item] of Object.entries(value)) {
            const result = replaceTextDeep(item, from, to)
            if (result.changed) changed = true
            next[key] = result.value
        }
        return { value: changed ? next : value, changed }
    }
    return { value, changed: false }
}

function bodyTextOf(value: unknown): string | null {
    if (!isRecord(value) || !isRecord(value.body)) return null
    return typeof value.body.text === 'string' && value.body.text !== '' ? value.body.text : null
}

interface AuditEventInsert {
    readonly id: string
    readonly projectId: string
    readonly actorId: string
    readonly action: string
    readonly entityType: string
    readonly entityId: string
    readonly metadataJson: string | null
    readonly createdAt: number
}

export interface PublicationRecurrenceStoreOptions {
    readonly now: () => number
    readonly createId: () => string
    readonly loadActor: (projectId: string, subjectId: string) => Promise<ActorRow | null>
    readonly loadPublication: (
        projectId: string,
        publicationId: string
    ) => Promise<PublicationRow | null>
    readonly insertAuditEvent: (input: AuditEventInsert) => Promise<unknown>
}

interface SourcePublicationRow {
    readonly id: string
    readonly postId: string
    readonly channelId: string
    readonly targetRevisionId: string | null
    readonly deliveryMode: Publication['deliveryMode']
    readonly reviewState: Publication['reviewState']
    readonly confirmedDestinationRevision: number
    readonly scheduledByActorId: string | null
    readonly createdByActorId: string
    readonly publishedByActorId: string | null
    readonly lastAssessedProfileVersionId: string | null
    readonly profileAssessmentIssuesJson: string
    readonly recurrenceIntervalDays: number | null
    readonly recurrenceMaxRuns: number | null
    readonly recurrenceRunCount: number
    readonly recurrenceActive: number
    readonly recurrenceAnchorAt: number | null
    readonly recurrenceCadenceKind: string
    readonly recurrenceWeekday: number | null
    readonly recurrenceTime: string | null
    readonly recurrenceEndsAt: number | null
    readonly recurrencePausedAt: number | null
    readonly recurrenceVariantsJson: string
    readonly recurrenceRotation: string
    readonly recurrenceLastVariantIndex: number | null
    readonly scheduledAt: number | null
}

interface TargetRevisionRow {
    readonly id: string
    readonly sequence: number
    readonly profileVersionId: string
    readonly sourceRevision: number
    readonly deliveryMode: Publication['deliveryMode']
    readonly mediaReferenceCount: number
    readonly contentJson: string
    readonly contentHash: string
    readonly profileHash: string
    readonly schemaHash: string
    readonly validationIssuesJson: string
    readonly createdByActorId: string
    readonly utmParamsJson: string | null
}

interface RevisionMediaRow {
    readonly assetId: string
    readonly representationId: string
    readonly position: number
    readonly contentPath: string
    readonly role: string | null
    readonly accessibilityText: string | null
    readonly threadPosition: number | null
}

interface WorkingDraftRow {
    readonly profileVersionId: string
    readonly sourceRevision: number
    readonly baseSourceContent: string
    readonly contentJson: string
    readonly reviewState: Publication['reviewState']
    readonly validationIssuesJson: string
    readonly lastAssessedProfileVersionId: string | null
    readonly revision: number
    readonly updatedByActorId: string
}

export interface SpawnNextRecurrenceInput {
    readonly projectId: string
    readonly publicationId: string
    readonly publishedAt: number
    /** The occurrence missed its time and was stopped: the series goes on after `publishedAt`. */
    readonly missed?: boolean
    readonly createId: () => string
    readonly insertAuditEvent?: (input: AuditEventInsert) => Promise<unknown>
}

/**
 * Spawns the next occurrence of a published recurring publication.
 *
 * Must run inside the transaction that published the source occurrence. The
 * source row is deactivated with a compare-and-set first, so a retried or
 * racing completion finds `recurrence_active = 0` and spawns nothing. The new
 * occurrence copies the source target revision, its media, tags and working
 * draft, and receives a pending job when its delivery is automatic. With
 * text variants configured, the successor carries the next variant in place
 * of the text just published; a paused source passes its pause to the
 * successor, which then stays out of every due list until it is resumed.
 */
export async function spawnNextRecurrence(
    database: DatabaseHandle,
    input: SpawnNextRecurrenceInput
): Promise<string | null> {
    const sql = database.sql
    const state = input.missed === true ? 'failed' : 'published'
    const source = await sql
        .statement<SourcePublicationRow, [string, string, string]>(
            `select id,
                    post_id as postId,
                    channel_id as channelId,
                    target_revision_id as targetRevisionId,
                    delivery_mode as deliveryMode,
                    review_state as reviewState,
                    confirmed_destination_revision as confirmedDestinationRevision,
                    scheduled_by_actor_id as scheduledByActorId,
                    created_by_actor_id as createdByActorId,
                    published_by_actor_id as publishedByActorId,
                    last_assessed_profile_version_id as lastAssessedProfileVersionId,
                    profile_assessment_issues_json as profileAssessmentIssuesJson,
                    recurrence_interval_days as recurrenceIntervalDays,
                    recurrence_max_runs as recurrenceMaxRuns,
                    recurrence_run_count as recurrenceRunCount,
                    recurrence_active as recurrenceActive,
                    recurrence_anchor_at as recurrenceAnchorAt,
                    recurrence_cadence_kind as recurrenceCadenceKind,
                    recurrence_weekday as recurrenceWeekday,
                    recurrence_time as recurrenceTime,
                    recurrence_ends_at as recurrenceEndsAt,
                    recurrence_paused_at as recurrencePausedAt,
                    recurrence_variants_json as recurrenceVariantsJson,
                    recurrence_rotation as recurrenceRotation,
                    recurrence_last_variant_index as recurrenceLastVariantIndex,
                    scheduled_at as scheduledAt
             from publications
             where project_id = ?1 and id = ?2 and state = ?3`
        )
        .get(input.projectId, input.publicationId, state)
    const cadence = source === null ? null : recurrenceCadenceOf(source)
    if (source === null || cadence === null || !source.recurrenceActive) return null

    const targetRevision =
        source.targetRevisionId === null
            ? null
            : await sql
                  .statement<TargetRevisionRow, [string, string, string]>(
                      `select id, sequence, profile_version_id as profileVersionId,
                              source_revision as sourceRevision, delivery_mode as deliveryMode,
                              media_reference_count as mediaReferenceCount,
                              content_json as contentJson, content_hash as contentHash,
                              profile_hash as profileHash, schema_hash as schemaHash,
                              validation_issues_json as validationIssuesJson,
                              created_by_actor_id as createdByActorId,
                              utm_params_json as utmParamsJson
                       from publication_target_revisions
                       where project_id = ?1 and id = ?2 and publication_id = ?3`
                  )
                  .get(input.projectId, source.targetRevisionId, source.id)
    if (targetRevision === null) return null

    const draft = await sql
        .statement<WorkingDraftRow, [string, string]>(
            `select profile_version_id as profileVersionId, source_revision as sourceRevision,
                    base_source_content as baseSourceContent, content_json as contentJson,
                    review_state as reviewState, validation_issues_json as validationIssuesJson,
                    last_assessed_profile_version_id as lastAssessedProfileVersionId,
                    revision, updated_by_actor_id as updatedByActorId
             from publication_working_drafts
             where project_id = ?1 and publication_id = ?2`
        )
        .get(input.projectId, source.id)

    const projectRow = await sql
        .statement<{ readonly timeZone: string }, [string]>(
            'select time_zone as timeZone from projects where id = ?1'
        )
        .get(input.projectId)

    // Claim the spawn: exactly one completion wins the deactivation.
    const claimed = await sql
        .statement<{ changes: number }, [number, string, string, string]>(
            `update publications
             set recurrence_active = 0, updated_at = ?1
             where project_id = ?2 and id = ?3 and state = ?4 and recurrence_active = 1`
        )
        .run(input.publishedAt, input.projectId, source.id, state)
    if (claimed.changes !== 1) return null

    const runCount = source.recurrenceRunCount + 1
    // A move that chose "this occurrence only" anchored the chain at the time
    // before the move (migration 0069); the successor keeps that cadence.
    // A missed occurrence keeps the hour it was planned at, and dates already gone are skipped.
    const anchorAt =
        source.recurrenceAnchorAt ??
        (input.missed === true ? source.scheduledAt : null) ??
        input.publishedAt
    const scheduledAt = nextRecurrenceInstants({
        cadence,
        anchorAt,
        // A moved occurrence can already occupy or outlive the next slot.
        afterAt: Math.max(input.publishedAt, anchorAt),
        timeZone: projectRow?.timeZone ?? 'UTC',
        count: 1,
        runCount: source.recurrenceRunCount,
        maxRuns: source.recurrenceMaxRuns,
        endsAt: source.recurrenceEndsAt,
    })[0]
    if (scheduledAt === undefined) return null

    // The successor carries the next text variant when variants are configured.
    const variants = parseRecurrenceVariants(source.recurrenceVariantsJson)
    const pickedIndex =
        variants.length >= 2
            ? pickRecurrenceVariantIndex({
                  variantCount: variants.length,
                  rotation: source.recurrenceRotation === 'shuffle' ? 'shuffle' : 'ordered',
                  lastVariantIndex: source.recurrenceLastVariantIndex,
              })
            : null
    const variantText = pickedIndex === null ? null : variants[pickedIndex]!
    let nextContentJson = targetRevision.contentJson
    let nextContentHash = targetRevision.contentHash
    let nextBaseSourceContent = draft?.baseSourceContent ?? null
    let nextDraftContentJson = draft?.contentJson ?? null
    let variantApplied = false
    if (variantText !== null && variantText !== '') {
        let parsedDraftBase: unknown = null
        try {
            parsedDraftBase = draft === null ? null : JSON.parse(draft.baseSourceContent)
        } catch {
            parsedDraftBase = null
        }
        let parsedTarget: unknown = null
        try {
            parsedTarget = JSON.parse(targetRevision.contentJson)
        } catch {
            parsedTarget = null
        }
        const sourceText =
            bodyTextOf(parsedDraftBase) ??
            (isRecord(parsedTarget) && typeof parsedTarget.body === 'string'
                ? parsedTarget.body
                : null)
        if (sourceText !== null && sourceText !== variantText) {
            if (parsedTarget !== null) {
                const replaced = replaceTextDeep(parsedTarget, sourceText, variantText)
                if (replaced.changed) {
                    variantApplied = true
                    nextContentJson = JSON.stringify(replaced.value)
                    nextContentHash = contentHash(replaced.value as TargetContent)
                }
            }
            if (draft !== null && isRecord(parsedDraftBase) && isRecord(parsedDraftBase.body)) {
                parsedDraftBase.body = { ...parsedDraftBase.body, text: variantText }
                nextBaseSourceContent = JSON.stringify(parsedDraftBase)
                try {
                    const parsedDraftContent: unknown = JSON.parse(draft.contentJson)
                    const replacedDraft = replaceTextDeep(
                        parsedDraftContent,
                        sourceText,
                        variantText
                    )
                    if (replacedDraft.changed) {
                        nextDraftContentJson = JSON.stringify(replacedDraft.value)
                    }
                } catch {
                    // The base source text already carries the variant; the draft
                    // content is rebuilt from it on the next assessment.
                }
            }
        }
        if (!variantApplied) {
            // The successor may already carry the picked text (its target was
            // built from the variant, or the source text already equals it).
            try {
                const parsedNext: unknown = JSON.parse(nextContentJson)
                const deliveredText =
                    isRecord(parsedNext) && typeof parsedNext.body === 'string'
                        ? parsedNext.body
                        : bodyTextOf(parsedNext)
                if (deliveredText === variantText) variantApplied = true
            } catch {
                // Target content that is not valid JSON cannot prove the variant landed.
            }
        }
    }
    const nextLastVariantIndex =
        pickedIndex !== null && variantApplied ? pickedIndex : source.recurrenceLastVariantIndex

    const scheduledByActorId =
        source.publishedByActorId ?? source.scheduledByActorId ?? source.createdByActorId
    const nextPublicationId = input.createId()
    const nextTargetRevisionId = input.createId()

    await sql
        .statement(
            `insert into publications (
                id, project_id, post_id, channel_id, confirmed_destination_revision,
                target_revision_id, delivery_mode, review_state, state, scheduled_at,
                created_by_actor_id, scheduled_by_actor_id, state_changed_by_actor_id,
                last_assessed_profile_version_id, profile_assessment_issues_json,
                recurrence_interval_days, recurrence_max_runs, recurrence_run_count,
                recurrence_active, recurrence_cadence_kind, recurrence_weekday,
                recurrence_time, recurrence_ends_at, recurrence_paused_at,
                recurrence_variants_json, recurrence_rotation,
                recurrence_last_variant_index, created_at, updated_at
             ) values (?, ?, ?, ?, ?, ?, ?, ?, 'scheduled', ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
            nextPublicationId,
            input.projectId,
            source.postId,
            source.channelId,
            source.confirmedDestinationRevision,
            nextTargetRevisionId,
            source.deliveryMode,
            source.reviewState,
            scheduledAt,
            source.createdByActorId,
            scheduledByActorId,
            scheduledByActorId,
            source.lastAssessedProfileVersionId,
            source.profileAssessmentIssuesJson,
            cadence.kind === 'interval' ? cadence.intervalDays : null,
            source.recurrenceMaxRuns,
            runCount,
            cadence.kind,
            cadence.kind === 'weekday' ? cadence.weekday : null,
            cadence.kind === 'weekday' ? cadence.time : null,
            source.recurrenceEndsAt,
            source.recurrencePausedAt,
            source.recurrenceVariantsJson,
            source.recurrenceRotation,
            nextLastVariantIndex,
            input.publishedAt,
            input.publishedAt
        )

    // The next occurrence carries the source revision's frozen tracking
    // params verbatim: recurrence is the same approved payload series, and
    // a rename or toggle since the source published must not rewrite it.
    await sql
        .statement(
            `insert into publication_target_revisions (
                id, project_id, publication_id, sequence, profile_version_id, source_revision,
                delivery_mode, media_reference_count, content_json, content_hash, profile_hash,
                schema_hash, validation_issues_json, created_by_actor_id, created_at,
                utm_params_json
             ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
            nextTargetRevisionId,
            input.projectId,
            nextPublicationId,
            targetRevision.sequence,
            targetRevision.profileVersionId,
            targetRevision.sourceRevision,
            targetRevision.deliveryMode,
            targetRevision.mediaReferenceCount,
            nextContentJson,
            nextContentHash,
            targetRevision.profileHash,
            targetRevision.schemaHash,
            targetRevision.validationIssuesJson,
            targetRevision.createdByActorId,
            input.publishedAt,
            targetRevision.utmParamsJson
        )

    const media = await sql
        .statement<RevisionMediaRow, [string, string]>(
            `select asset_id as assetId, representation_id as representationId,
                    position, content_path as contentPath, role, accessibility_text as accessibilityText,
                    thread_position as threadPosition
             from publication_revision_media
             where project_id = ?1 and target_revision_id = ?2
             order by position`
        )
        .all(input.projectId, targetRevision.id)
    for (const item of media) {
        await sql
            .statement(
                `insert into publication_revision_media (
                    id, project_id, target_revision_id, asset_id, representation_id, position,
                    content_path, role, accessibility_text, thread_position, created_at
                 ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                input.createId(),
                input.projectId,
                nextTargetRevisionId,
                item.assetId,
                item.representationId,
                item.position,
                item.contentPath,
                item.role,
                item.accessibilityText,
                item.threadPosition,
                input.publishedAt
            )
    }

    if (draft !== null && nextBaseSourceContent !== null && nextDraftContentJson !== null) {
        await sql
            .statement(
                `insert into publication_working_drafts (
                    id, project_id, publication_id, profile_version_id, source_revision,
                    base_source_content, content_json, review_state, validation_issues_json,
                    last_assessed_profile_version_id, revision, updated_by_actor_id,
                    created_at, updated_at
                 ) values (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
            )
            .run(
                input.createId(),
                input.projectId,
                nextPublicationId,
                draft.profileVersionId,
                draft.sourceRevision,
                nextBaseSourceContent,
                nextDraftContentJson,
                draft.reviewState,
                draft.validationIssuesJson,
                draft.lastAssessedProfileVersionId,
                draft.revision,
                draft.updatedByActorId,
                input.publishedAt,
                input.publishedAt
            )
    }

    const tags = await sql
        .statement<{ readonly tagId: string }, [string, string]>(
            'select tag_id as tagId from publication_tags where project_id = ?1 and publication_id = ?2'
        )
        .all(input.projectId, source.id)
    for (const tag of tags) {
        await sql
            .statement(
                'insert into publication_tags (project_id, publication_id, tag_id, created_at) values (?, ?, ?, ?)'
            )
            .run(input.projectId, nextPublicationId, tag.tagId, input.publishedAt)
    }

    if (source.deliveryMode === 'automatic') {
        await sql
            .statement(
                `insert into jobs (
                    id, project_id, publication_id, state, run_at, created_at, updated_at
                 ) values (?, ?, ?, 'pending', ?, ?, ?)`
            )
            .run(
                input.createId(),
                input.projectId,
                nextPublicationId,
                scheduledAt,
                input.publishedAt,
                input.publishedAt
            )
    }

    if (input.insertAuditEvent !== undefined) {
        recordDatabaseCommitProject(database, input.projectId)
        await input.insertAuditEvent({
            id: input.createId(),
            projectId: input.projectId,
            actorId: scheduledByActorId,
            action: 'publication.recurrence_spawned',
            entityType: 'publication',
            entityId: nextPublicationId,
            metadataJson: JSON.stringify({
                sourcePublicationId: source.id,
                scheduledAt,
                intervalDays: cadence.kind === 'interval' ? cadence.intervalDays : null,
                cadence,
                maxRuns: source.recurrenceMaxRuns,
                endsAt: source.recurrenceEndsAt,
                runCount,
                variantIndex: nextLastVariantIndex,
            }),
            createdAt: input.publishedAt,
        })
    }
    return nextPublicationId
}

export function createPublicationRecurrenceStore(
    database: DatabaseHandle,
    options: PublicationRecurrenceStoreOptions
) {
    const sql = database.sql
    const setRecurrenceStatement = sql.statement<
        { changes: number },
        [
            intervalDays: number | null,
            maxRuns: number | null,
            runCount: number,
            active: number,
            cadenceKind: string,
            weekday: number | null,
            time: string | null,
            endsAt: number | null,
            pausedAt: number | null,
            variantsJson: string,
            rotation: string,
            lastVariantIndex: number | null,
            scheduledAt: number | null,
            updatedAt: number,
            projectId: string,
            publicationId: string,
            expectedUpdatedAt: number,
        ]
    >(
        `update publications
         set recurrence_interval_days = ?1,
             recurrence_max_runs = ?2,
             recurrence_run_count = ?3,
             recurrence_active = ?4,
             recurrence_cadence_kind = ?5,
             recurrence_weekday = ?6,
             recurrence_time = ?7,
             recurrence_ends_at = ?8,
             recurrence_paused_at = ?9,
             recurrence_variants_json = ?10,
             recurrence_rotation = ?11,
             recurrence_last_variant_index = ?12,
             scheduled_at = ?13,
             updated_at = ?14
         where project_id = ?15
           and id = ?16
           and updated_at = ?17`
    )
    const loadActiveJobStatement = sql.statement<
        { readonly id: string; readonly state: 'pending' | 'running' },
        [projectId: string, publicationId: string]
    >(`
        select id, state
        from jobs
        where project_id = ?1
          and publication_id = ?2
          and state in ('pending', 'running')
        limit 1
    `)
    const updatePendingJobStatement = sql.statement<
        { changes: number },
        [runAt: number, updatedAt: number, projectId: string, jobId: string, publicationId: string]
    >(`
        update jobs
        set run_at = ?1,
            updated_at = ?2
        where project_id = ?3
          and id = ?4
          and publication_id = ?5
          and state = 'pending'
    `)
    const loadPublicationStatement = sql.statement<PublicationRow, [string, string]>(
        `select ${publicationColumns} from publications where project_id = ?1 and id = ?2`
    )

    const setPublicationRecurrenceTransaction = defineTransaction(
        database,
        async (input: SetPublicationRecurrenceInput): Promise<Publication | null> => {
            const actorRow = await options.loadActor(input.projectId, input.subjectId)
            if (actorRow === null) return null
            const row = await options.loadPublication(input.projectId, input.publicationId)
            if (row === null) return null

            // Disabling clears the pause. On a scheduled occurrence that
            // would release its slot with no resume recompute: a past slot
            // delivers stale, a future slot delivers on the old cadence.
            // Resume first (which recomputes the slot), or cancel the
            // occurrence to stop its delivery.
            if (!input.enabled && row.state === 'scheduled' && row.recurrencePausedAt != null)
                throw new DomainInvariantError(
                    'invalid_transition',
                    'This occurrence is paused and still scheduled. Resume it before disabling recurrence, or cancel this occurrence to stop its delivery.'
                )

            const timestamp = requireTimestamp(options.now(), 'now')
            const preservedRunCount = row.recurrenceRunCount ?? 0
            let intervalDays: number | null = null
            let maxRuns: number | null = null
            let cadenceKind = 'interval'
            let weekday: number | null = null
            let time: string | null = null
            let endsAt: number | null = null
            let pausedAt: number | null = null
            let variants: readonly string[] = []
            let rotation: 'ordered' | 'shuffle' = 'ordered'
            let lastVariantIndex: number | null = null
            let scheduledAt: number | null = row.scheduledAt ?? null
            let cadence: PublicationRecurrenceCadence | null = null
            let activeJob: { readonly id: string; readonly state: 'pending' | 'running' } | null =
                null
            let resumeScheduledAt: number | null = null
            if (input.enabled) {
                const suppliedCadence: PublicationRecurrenceCadence | undefined =
                    input.cadence ??
                    (input.intervalDays === undefined
                        ? undefined
                        : { kind: 'interval', intervalDays: input.intervalDays })
                if (suppliedCadence !== undefined) {
                    if (suppliedCadence.kind === 'interval') {
                        if (
                            !Number.isSafeInteger(suppliedCadence.intervalDays) ||
                            suppliedCadence.intervalDays < recurrenceMinIntervalDays ||
                            suppliedCadence.intervalDays > recurrenceMaxIntervalDays
                        )
                            throw new DomainInvariantError(
                                'invalid_input',
                                `intervalDays must be an integer between ${recurrenceMinIntervalDays} and ${recurrenceMaxIntervalDays}`
                            )
                    } else {
                        if (
                            !Number.isSafeInteger(suppliedCadence.weekday) ||
                            suppliedCadence.weekday < 0 ||
                            suppliedCadence.weekday > 6 ||
                            !/^([01]\d|2[0-3]):[0-5]\d$/.test(suppliedCadence.time)
                        )
                            throw new DomainInvariantError(
                                'invalid_input',
                                'weekday must be between 0 and 6 and time must be HH:mm'
                            )
                    }
                    cadence = suppliedCadence
                } else {
                    cadence = recurrenceCadenceOf(row)
                }
                if (cadence === null)
                    throw new DomainInvariantError(
                        'invalid_input',
                        `intervalDays must be an integer between ${recurrenceMinIntervalDays} and ${recurrenceMaxIntervalDays}`
                    )
                if (['published', 'publishing', 'cancelled'].includes(row.state))
                    throw new DomainInvariantError(
                        'invalid_transition',
                        'Recurrence can only be enabled before this publication is published'
                    )
                cadenceKind = cadence.kind
                if (cadence.kind === 'interval') {
                    intervalDays = cadence.intervalDays
                } else {
                    weekday = cadence.weekday
                    time = cadence.time
                }
                if (input.maxRuns !== undefined) {
                    if (
                        input.maxRuns !== null &&
                        (!Number.isSafeInteger(input.maxRuns) || input.maxRuns < 1)
                    )
                        throw new DomainInvariantError(
                            'invalid_input',
                            'maxRuns must be a positive integer or null'
                        )
                    if (input.maxRuns !== null && input.maxRuns <= preservedRunCount)
                        throw new DomainInvariantError(
                            'invalid_input',
                            'maxRuns must exceed the runs already completed in this chain'
                        )
                    maxRuns = input.maxRuns
                } else {
                    maxRuns = row.recurrenceMaxRuns ?? null
                }
                endsAt = input.endsAt === undefined ? (row.recurrenceEndsAt ?? null) : input.endsAt
                if (endsAt !== null && (!Number.isSafeInteger(endsAt) || endsAt <= timestamp))
                    throw new DomainInvariantError(
                        'invalid_input',
                        'endsAt must be a future timestamp or null'
                    )
                if (input.variants === undefined) {
                    variants = parseRecurrenceVariants(row.recurrenceVariantsJson)
                } else {
                    const trimmed = input.variants.map(variant => variant.trim())
                    if (
                        (trimmed.length !== 0 && trimmed.length < 2) ||
                        trimmed.length > 5 ||
                        trimmed.some(
                            variant => variant === '' || variant.length > recurrenceVariantMaxLength
                        )
                    )
                        throw new DomainInvariantError(
                            'invalid_input',
                            'variants must be empty or between 2 and 5 nonblank texts'
                        )
                    variants = trimmed
                }
                if (
                    input.rotation !== undefined &&
                    input.rotation !== 'ordered' &&
                    input.rotation !== 'shuffle'
                )
                    throw new DomainInvariantError(
                        'invalid_input',
                        'rotation must be ordered or shuffle'
                    )
                rotation =
                    input.rotation ?? (row.recurrenceRotation === 'shuffle' ? 'shuffle' : 'ordered')
                lastVariantIndex = row.recurrenceLastVariantIndex ?? null
                const wasPaused = row.recurrencePausedAt != null
                pausedAt =
                    input.paused === undefined
                        ? (row.recurrencePausedAt ?? null)
                        : input.paused
                          ? (row.recurrencePausedAt ?? timestamp)
                          : null
                if (input.paused !== undefined) {
                    activeJob = await loadActiveJobStatement.get(
                        input.projectId,
                        input.publicationId
                    )
                    if (input.paused && activeJob?.state === 'running')
                        throw new DomainInvariantError(
                            'invalid_transition',
                            `Cannot pause publication ${input.publicationId} while its job is running`
                        )
                }
                if (input.paused === false && wasPaused && scheduledAt !== null) {
                    // Resume moves this occurrence, it does not spawn a
                    // successor: the current run already counts against
                    // maxRuns, so no successor budget is consumed here.
                    if (activeJob?.state === 'running')
                        throw new DomainInvariantError(
                            'invalid_transition',
                            `Cannot resume publication ${input.publicationId} while its job is running`
                        )
                    if (maxRuns !== null && preservedRunCount + 1 > maxRuns)
                        throw new DomainInvariantError(
                            'invalid_input',
                            'Recurrence has no occurrence left to resume; extend or clear its limits to resume'
                        )
                    const storedCadence = recurrenceCadenceOf(row)
                    const cadenceUnchanged =
                        storedCadence !== null &&
                        storedCadence.kind === cadence.kind &&
                        ((storedCadence.kind === 'interval' &&
                            cadence.kind === 'interval' &&
                            storedCadence.intervalDays === cadence.intervalDays) ||
                            (storedCadence.kind === 'weekday' &&
                                cadence.kind === 'weekday' &&
                                storedCadence.weekday === cadence.weekday &&
                                storedCadence.time === cadence.time))
                    const preserveFuture =
                        cadenceUnchanged &&
                        scheduledAt > timestamp &&
                        (endsAt === null || scheduledAt <= endsAt)
                    if (!preserveFuture) {
                        // Slots missed while paused are skipped: the resumed
                        // occurrence takes the first cadence instant after
                        // now, with no successor budget subtracted.
                        const projectRow = await sql
                            .statement<{ readonly timeZone: string }, [string]>(
                                'select time_zone as timeZone from projects where id = ?1'
                            )
                            .get(input.projectId)
                        const candidate = nextRecurrenceInstants({
                            cadence,
                            anchorAt: row.recurrenceAnchorAt ?? scheduledAt,
                            afterAt: timestamp,
                            timeZone: projectRow?.timeZone ?? 'UTC',
                            count: 1,
                            runCount: 0,
                            maxRuns: null,
                            endsAt: null,
                        })[0]
                        if (candidate === undefined || (endsAt !== null && candidate > endsAt))
                            throw new DomainInvariantError(
                                'invalid_input',
                                'Recurrence has no occurrence left to resume; extend or clear its limits to resume'
                            )
                        scheduledAt = candidate
                    }
                    resumeScheduledAt = scheduledAt
                }
            }

            const actor = toActor(actorRow)
            const result = await setRecurrenceStatement.run(
                intervalDays,
                maxRuns,
                preservedRunCount,
                input.enabled ? 1 : 0,
                cadenceKind,
                weekday,
                time,
                endsAt,
                pausedAt,
                JSON.stringify(variants),
                rotation,
                lastVariantIndex,
                scheduledAt,
                timestamp,
                input.projectId,
                input.publicationId,
                row.updatedAt
            )
            if (result.changes !== 1)
                throw new DomainInvariantError(
                    'claim_mismatch',
                    'Publication settings changed; reload and try again'
                )

            if (resumeScheduledAt !== null && activeJob?.state === 'pending') {
                const synced = await updatePendingJobStatement.run(
                    resumeScheduledAt,
                    timestamp,
                    input.projectId,
                    activeJob.id,
                    input.publicationId
                )
                if (synced.changes !== 1)
                    throw new DomainInvariantError(
                        'claim_mismatch',
                        `Could not reschedule job ${activeJob.id}`
                    )
            }

            await options.insertAuditEvent({
                id: options.createId(),
                projectId: input.projectId,
                actorId: actor.id,
                action: 'publication.recurrence_set',
                entityType: 'publication',
                entityId: input.publicationId,
                metadataJson: JSON.stringify({
                    enabled: input.enabled,
                    intervalDays,
                    cadence,
                    maxRuns,
                    endsAt,
                    paused: pausedAt !== null,
                    variantsCount: variants.length,
                    rotation,
                }),
                createdAt: timestamp,
            })

            const updated = await loadPublicationStatement.get(input.projectId, input.publicationId)
            return updated === null ? null : toPublication(updated)
        }
    )

    return {
        async setPublicationRecurrence(
            input: SetPublicationRecurrenceInput
        ): Promise<Publication | null> {
            return setPublicationRecurrenceTransaction.immediate({
                ...input,
                projectId: requireNonBlank(input.projectId, 'projectId'),
                publicationId: requireNonBlank(input.publicationId, 'publicationId'),
                subjectId: requireNonBlank(input.subjectId, 'subjectId'),
            })
        },
    }
}
