import { createHash } from 'node:crypto'

import {
    assertMediaAssetTransition,
    assertMediaRepresentationTransition,
    defaultMediaUploadContentTypes,
    defaultMediaInspectionLimits,
    DomainInvariantError,
    MediaInspectionRegistry,
    mediaFamilies,
    type MediaAsset,
    type MediaAssetState,
    type MediaGenerationProvenance,
    type MediaFamily,
    type MediaInspectionLimits,
    type MediaInspection,
    type MediaRepresentation,
    type MediaRepresentationState,
    type MediaUploadPolicy,
    type MediaUploadIntent,
    type PublicationState,
} from '@postdot/core'
import {
    MediaStoreError,
    canStripImageMetadata,
    stripImageMetadata,
    type MediaObjectMetadata,
    type MediaStore,
} from '@postdot/media'

import { defineTransaction, type DatabaseHandle } from './client'
import { createEventJournalStore } from './event-journal-store'
import {
    generateImagePreviews,
    imagePreviewProcessor,
    imagePreviewVersion,
    imagePreviewPresets,
    type ImagePreviewVariant,
} from './image-previews'
import {
    createInstallationMediaSettingsStore,
    type InstallationMediaSettingsWrite,
} from './installation-media-settings-store'
import { analyzeMp4Metadata, mp4MetadataStream, withMp4StripLock } from './mp4-metadata'
import {
    jsonContainsTextScalarSql,
    jsonExtractJsonTextSql,
    jsonExtractTextSql,
} from './sql/dialect'
import { likeCaseInsensitiveSql } from './sql/dialect'
import type { SqlDatabase, SqlDialect } from './sql/port'
import { chunksOf } from './sql/sequential'
import { createTemporaryVideoRetention } from './temporary-video-retention'

const DEFAULT_UPLOAD_INTENT_TTL_MS = 15 * 60 * 1_000
const DEFAULT_DELETION_GRACE_PERIOD_MS = 24 * 60 * 60 * 1_000
const DEFAULT_TEMPORARY_VIDEO_RETENTION_MS = 7 * 24 * 60 * 60 * 1000
const DEFAULT_MEDIA_LIST_LIMIT = 24
const MAX_MEDIA_LIST_LIMIT = 100
const MAX_MEDIA_SEARCH_LENGTH = 255

export const mediaAssetListSorts = [
    'newest',
    'oldest',
    'name_asc',
    'name_desc',
    'largest',
    'smallest',
] as const
export type MediaAssetListSort = (typeof mediaAssetListSorts)[number]

export const mediaAssetDateFilters = [
    'all',
    'last_24_hours',
    'last_7_days',
    'last_30_days',
] as const
export type MediaAssetDateFilter = (typeof mediaAssetDateFilters)[number]

export type MediaAssetFamilyFilter = 'all' | MediaFamily

export interface MediaProcessingFailure {
    readonly projectId: string
    readonly assetId: string
    readonly source: 'media' | 'storage'
    readonly code: string
    readonly message: string
    readonly error?: unknown
}

export interface MediaAssetStoreOptions {
    readonly videoPoster?: (objectKey: string) => Promise<Blob>
    readonly onVideoReady?: (projectId: string, assetId: string) => void
    readonly onProcessingFailure?: (failure: MediaProcessingFailure) => void
    readonly now?: () => number
    readonly createId?: () => string
    readonly uploadIntentTtlMs?: number
    readonly maxSourceBytes?: number
    readonly temporaryVideoRetentionMs?: number
    readonly inspectionLimits?: MediaInspectionLimits
    readonly deletionGracePeriodMs?: number
}

export class MediaSourceCapacityError extends Error {
    constructor() {
        super('The installation media budget is full. Free media storage or raise the budget.')
        this.name = 'MediaSourceCapacityError'
    }
}

export interface ReserveMediaUploadInput {
    readonly projectId: string
    readonly subjectId: string
    readonly originalFilename: string
    readonly defaultAccessibilityText?: string | null
    readonly editorState?: string | null
    readonly expectedSize?: number
    readonly contentType?: string
    /** AI provenance, set only by the generation ingest; uploads leave it null. */
    readonly generation?: MediaGenerationProvenance | null
}

export interface UploadMediaInput {
    readonly projectId: string
    readonly subjectId: string
    readonly intentId: string
    readonly source: ReadableStream<Uint8Array>
}

export interface FinalizeMediaUploadInput {
    readonly projectId: string
    readonly subjectId: string
    readonly intentId: string
}

export interface MediaAssetReference {
    readonly asset: MediaAsset
    readonly representations: readonly MediaRepresentation[]
}

export interface ListMediaAssetsInput {
    readonly projectId: string
    readonly subjectId: string
    readonly view?: 'library' | 'trash'
    readonly cursor?: string | null
    readonly limit?: number
    readonly search?: string | null
    readonly sort?: MediaAssetListSort | null
    readonly family?: MediaAssetFamilyFilter | null
    readonly date?: MediaAssetDateFilter | null
}

export interface MediaAssetListPage {
    readonly items: readonly MediaAssetReference[]
    readonly restorableAssetIds: readonly string[]
    readonly nextCursor: string | null
    readonly total: number
    readonly trashCount: number
    readonly retentionMs: number
}

export type MediaAssetUsageLocation = 'source' | 'draft' | 'target' | 'execution'

export interface MediaAssetUsageReference {
    readonly kind: 'post' | 'publication'
    readonly id: string
    readonly postId: string
    readonly publicationId: string | null
    readonly title: string | null
    readonly publicationState: PublicationState | null
    readonly scheduledAt: number | null
    readonly channelName: string | null
    readonly locations: readonly MediaAssetUsageLocation[]
}

export interface MediaAssetUsageSummary {
    readonly assetId: string
    readonly active: readonly MediaAssetUsageReference[]
    readonly history: readonly MediaAssetUsageReference[]
    /** The designs of the image editor that draw it. */
    readonly designs: readonly { readonly id: string; readonly name: string }[]
    readonly auditEventCount: number
}

export interface MediaAssetContent {
    readonly representation: MediaRepresentation
    readonly size: number
    readonly contentType: string
    readonly sha256: string
    readonly lastModified: Date
    readonly stream: ReadableStream<Uint8Array>
}

export interface MediaUploadReservation {
    readonly asset: MediaAsset
    readonly representation: MediaRepresentation
    readonly intent: MediaUploadIntent
    readonly upload: {
        readonly storeId: string
        readonly objectKey: string
        readonly maxBytes: number
        readonly expectedSize: number | null
        readonly contentType: string | null
    }
}

export type MediaUploadResult =
    | { readonly kind: 'uploaded'; readonly reservation: MediaUploadReservation }
    | { readonly kind: 'not_found' }
    | { readonly kind: 'expired' }
    | { readonly kind: 'busy' }
    | { readonly kind: 'already_complete'; readonly reservation: MediaUploadReservation }

export type FinalizeMediaUploadResult =
    | { readonly kind: 'ready'; readonly reservation: MediaUploadReservation }
    | { readonly kind: 'failed'; readonly reservation: MediaUploadReservation }
    | { readonly kind: 'pending'; readonly reservation: MediaUploadReservation }
    | { readonly kind: 'not_found' }

export type RequestMediaDeletionResult =
    | { readonly kind: 'requested'; readonly media: MediaAssetReference }
    | { readonly kind: 'already_requested'; readonly media: MediaAssetReference }
    | { readonly kind: 'blocked'; readonly reason: 'referenced' }
    | { readonly kind: 'not_found' }

export type PurgeMediaAssetResult =
    | { readonly kind: 'deleted'; readonly media: MediaAssetReference }
    | { readonly kind: 'cleanup_pending'; readonly media: MediaAssetReference }
    | {
          readonly kind: 'blocked'
          readonly reason: 'grace_period' | 'referenced' | 'backup_in_progress'
      }
    | { readonly kind: 'not_found' }

export type RestoreMediaDeletionResult =
    | { readonly kind: 'restored'; readonly media: MediaAssetReference }
    | { readonly kind: 'expired' }
    | { readonly kind: 'not_restorable' }
    | { readonly kind: 'not_found' }

export interface ReconcileMediaResult {
    readonly expiredUploads: number
    readonly missingObjects: number
    readonly deletedAssets: number
}

interface MediaAssetRow {
    readonly id: string
    readonly projectId: string
    readonly originalFilename: string
    readonly defaultAccessibilityText: string | null
    readonly editorState: string | null
    readonly state: MediaAssetState
    readonly archivedAt: number | null
    readonly deletionRequestedAt: number | null
    readonly deletionRestoreState: MediaAssetState | null
    readonly deletionRestoreFailureCode: string | null
    readonly deletionRestoreFailureMessage: string | null
    readonly deletedAt: number | null
    readonly failureCode: string | null
    readonly failureMessage: string | null
    readonly createdByActorId: string
    readonly createdAt: number
    readonly updatedAt: number
    readonly generationOrigin: string | null
    readonly generationModel: string | null
    readonly generationPrompt: string | null
    readonly generatedAt: string | null
}

interface MediaRepresentationRow {
    readonly id: string
    readonly projectId: string
    readonly assetId: string
    readonly kind: 'original' | 'derived'
    readonly sourceRepresentationId: string | null
    readonly state: MediaRepresentationState
    readonly deletionRestoreState: MediaRepresentationState | null
    readonly deletionRestoreFailureCode: string | null
    readonly deletionRestoreFailureMessage: string | null
    readonly storeId: string
    readonly objectKey: string
    readonly declaredContentType: string | null
    readonly detectedContentType: string | null
    readonly detectedFormat: string | null
    readonly family: 'image' | 'video' | 'audio' | 'document' | null
    readonly byteSize: number | null
    readonly sha256: string | null
    readonly width: number | null
    readonly height: number | null
    readonly durationMs: number | null
    readonly pageCount: number | null
    readonly isAnimated: number | null
    readonly processorId: string | null
    readonly processorVersion: string | null
    readonly recipeJson: string | null
    readonly failureCode: string | null
    readonly failureMessage: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface MediaAssetUsageRow {
    readonly kind: 'post' | 'publication'
    readonly id: string
    readonly postId: string
    readonly publicationId: string | null
    readonly title: string | null
    readonly publicationState: PublicationState | null
    readonly scheduledAt: number | null
    readonly channelName: string | null
    readonly location: MediaAssetUsageLocation
}

interface MediaUploadIntentRow {
    readonly id: string
    readonly projectId: string
    readonly assetId: string
    readonly representationId: string
    readonly state: MediaUploadIntent['state']
    readonly expectedSize: number | null
    readonly maxBytes: number
    readonly contentTypeHint: string | null
    readonly expiresAt: number
    readonly uploadStartedAt: number | null
    readonly completedAt: number | null
    readonly failureCode: string | null
    readonly failureMessage: string | null
    readonly createdAt: number
    readonly updatedAt: number
}

interface ExpiredIntentRow extends MediaUploadIntentRow {
    readonly objectKey: string
}

interface MissingRepresentationRow extends MediaRepresentationRow {
    readonly assetState: MediaAssetState
}

type MediaListStatementParams = [
    projectId: string,
    search: string | null,
    family: string | null,
    createdAfter: number | null,
    cursorKey: string | number | null,
    cursorId: string | null,
    limit: number,
]

type MediaListCountStatementParams = [
    projectId: string,
    search: string | null,
    family: string | null,
    createdAfter: number | null,
]

type MediaTrashListStatementParams = [
    projectId: string,
    trashCutoff: number,
    search: string | null,
    cursorKey: number | null,
    cursorId: string | null,
    limit: number,
]

function mediaListStatementSql(sort: MediaAssetListSort, dialect: SqlDialect): string {
    const cursorCondition = {
        newest: `
          and (
              cast(?5 as bigint) is null
              or media_assets.created_at < ?5
              or (media_assets.created_at = ?5 and media_assets.id < ?6)
          )`,
        oldest: `
          and (
              cast(?5 as bigint) is null
              or media_assets.created_at > ?5
              or (media_assets.created_at = ?5 and media_assets.id > ?6)
          )`,
        name_asc: `
          and (
              cast(?5 as text) is null
              or lower(media_assets.original_filename) > ?5
              or (lower(media_assets.original_filename) = ?5 and media_assets.id > ?6)
          )`,
        name_desc: `
          and (
              cast(?5 as text) is null
              or lower(media_assets.original_filename) < ?5
              or (lower(media_assets.original_filename) = ?5 and media_assets.id < ?6)
          )`,
        largest: `
          and (
              cast(?5 as bigint) is null
              or coalesce(original_representation.byte_size, -1) < ?5
              or (
                  coalesce(original_representation.byte_size, -1) = ?5
                  and media_assets.id < ?6
              )
          )`,
        smallest: `
          and (
              cast(?5 as bigint) is null
              or coalesce(original_representation.byte_size, -1) > ?5
              or (
                  coalesce(original_representation.byte_size, -1) = ?5
                  and media_assets.id > ?6
              )
          )`,
    }[sort]
    const orderBy = {
        newest: 'media_assets.created_at desc, media_assets.id desc',
        oldest: 'media_assets.created_at asc, media_assets.id asc',
        name_asc: 'lower(media_assets.original_filename) asc, media_assets.id asc',
        name_desc: 'lower(media_assets.original_filename) desc, media_assets.id desc',
        largest: 'coalesce(original_representation.byte_size, -1) desc, media_assets.id desc',
        smallest: 'coalesce(original_representation.byte_size, -1) asc, media_assets.id asc',
    }[sort]

    return `
        select ${mediaListAssetColumns}
        from media_assets
        left join media_representations as original_representation
            on original_representation.project_id = media_assets.project_id
           and original_representation.asset_id = media_assets.id
           and original_representation.kind = 'original'
        where media_assets.project_id = ?1
          and media_assets.state <> 'deleted'
          and media_assets.archived_at is null
          and (cast(?2 as text) is null or media_assets.original_filename ${likeCaseInsensitiveSql(dialect)} ?2 escape '\\')
          and (cast(?3 as text) is null or original_representation.family = ?3)
          and (cast(?4 as bigint) is null or media_assets.created_at >= ?4)
          ${cursorCondition}
        order by ${orderBy}
        limit ?7
    `
}

const assetColumns = `
    id,
    project_id as projectId,
    original_filename as originalFilename,
    default_accessibility_text as defaultAccessibilityText,
    state,
    archived_at as archivedAt,
    deletion_requested_at as deletionRequestedAt,
    deleted_at as deletedAt,
    failure_code as failureCode,
    failure_message as failureMessage,
    created_by_actor_id as createdByActorId,
    created_at as createdAt,
    updated_at as updatedAt
`

const mediaListAssetColumns = `
    media_assets.id,
    media_assets.project_id as projectId,
    media_assets.original_filename as originalFilename,
    media_assets.default_accessibility_text as defaultAccessibilityText,
    media_assets.editor_state as editorState,
    media_assets.state,
    media_assets.archived_at as archivedAt,
    media_assets.deletion_requested_at as deletionRequestedAt,
    media_assets.deletion_restore_state as deletionRestoreState,
    media_assets.deletion_restore_failure_code as deletionRestoreFailureCode,
    media_assets.deletion_restore_failure_message as deletionRestoreFailureMessage,
    media_assets.deleted_at as deletedAt,
    media_assets.failure_code as failureCode,
    media_assets.failure_message as failureMessage,
    media_assets.created_by_actor_id as createdByActorId,
    media_assets.created_at as createdAt,
    media_assets.updated_at as updatedAt,
    media_assets.generation_origin as generationOrigin,
    media_assets.generation_model as generationModel,
    media_assets.generation_prompt as generationPrompt,
    media_assets.generated_at as generatedAt
`

const representationColumns = `
    id,
    project_id as projectId,
    asset_id as assetId,
    kind,
    source_representation_id as sourceRepresentationId,
    state,
    deletion_restore_state as deletionRestoreState,
    deletion_restore_failure_code as deletionRestoreFailureCode,
    deletion_restore_failure_message as deletionRestoreFailureMessage,
    store_id as storeId,
    object_key as objectKey,
    declared_content_type as declaredContentType,
    detected_content_type as detectedContentType,
    detected_format as detectedFormat,
    family,
    byte_size as byteSize,
    sha256,
    width,
    height,
    duration_ms as durationMs,
    page_count as pageCount,
    is_animated as isAnimated,
    processor_id as processorId,
    processor_version as processorVersion,
    recipe_json as recipeJson,
    failure_code as failureCode,
    failure_message as failureMessage,
    created_at as createdAt,
    updated_at as updatedAt
`

const intentColumns = `
    id,
    project_id as projectId,
    asset_id as assetId,
    representation_id as representationId,
    state,
    expected_size as expectedSize,
    max_bytes as maxBytes,
    content_type_hint as contentTypeHint,
    expires_at as expiresAt,
    upload_started_at as uploadStartedAt,
    completed_at as completedAt,
    failure_code as failureCode,
    failure_message as failureMessage,
    created_at as createdAt,
    updated_at as updatedAt
`

export function createMediaAssetStore(
    database: DatabaseHandle,
    mediaStore: MediaStore,
    options: MediaAssetStoreOptions = {}
) {
    const sql = database.sql
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())
    const uploadIntentTtlMs = options.uploadIntentTtlMs ?? DEFAULT_UPLOAD_INTENT_TTL_MS
    if (options.maxSourceBytes !== undefined)
        validateDuration(options.maxSourceBytes, 'maxSourceBytes', false)
    const inspectionLimits = options.inspectionLimits ?? defaultMediaInspectionLimits
    const deletionGracePeriodMs = options.deletionGracePeriodMs ?? DEFAULT_DELETION_GRACE_PERIOD_MS
    const inspectors = new MediaInspectionRegistry()
    const initialTemporaryVideoRetentionMs =
        options.temporaryVideoRetentionMs ?? DEFAULT_TEMPORARY_VIDEO_RETENTION_MS
    validateDuration(initialTemporaryVideoRetentionMs, 'temporaryVideoRetentionMs', false)
    // The options seed the runtime settings until an administrator saves them.
    const mediaSettings = createInstallationMediaSettingsStore(database, {
        now,
        initialMaxSourceBytes: options.maxSourceBytes ?? null,
        initialTemporaryVideoRetentionMs,
    })
    const retention = createTemporaryVideoRetention(sql)

    validateDuration(uploadIntentTtlMs, 'uploadIntentTtlMs', false)
    validateDuration(deletionGracePeriodMs, 'deletionGracePeriodMs', true)
    validateInspectionLimits(inspectionLimits, mediaStore.maxObjectBytes)

    const loadProjectActorStatement = sql.statement<{ id: string }, [string, string]>(`
        select id
        from actors
        where project_id = ?1
          and subject_id = ?2
          and kind in ('human', 'agent', 'api_token')
        limit 1
    `)
    const loadAssetStatement = sql.statement<MediaAssetRow, [string, string]>(`
        select ${mediaListAssetColumns}
        from media_assets
        where project_id = ?1
          and id = ?2
    `)
    const listAssetsStatements = {
        newest: sql.statement<MediaAssetRow, MediaListStatementParams>(
            mediaListStatementSql('newest', sql.dialect)
        ),
        oldest: sql.statement<MediaAssetRow, MediaListStatementParams>(
            mediaListStatementSql('oldest', sql.dialect)
        ),
        name_asc: sql.statement<MediaAssetRow, MediaListStatementParams>(
            mediaListStatementSql('name_asc', sql.dialect)
        ),
        name_desc: sql.statement<MediaAssetRow, MediaListStatementParams>(
            mediaListStatementSql('name_desc', sql.dialect)
        ),
        largest: sql.statement<MediaAssetRow, MediaListStatementParams>(
            mediaListStatementSql('largest', sql.dialect)
        ),
        smallest: sql.statement<MediaAssetRow, MediaListStatementParams>(
            mediaListStatementSql('smallest', sql.dialect)
        ),
    } satisfies Record<MediaAssetListSort, Awaited<ReturnType<typeof sql.statement>>>
    const countAssetsStatement = sql.statement<
        { readonly total: number },
        MediaListCountStatementParams
    >(`
        select count(distinct media_assets.id) as total
        from media_assets
        left join media_representations as original_representation
            on original_representation.project_id = media_assets.project_id
           and original_representation.asset_id = media_assets.id
           and original_representation.kind = 'original'
        where media_assets.project_id = ?1
          and media_assets.state <> 'deleted'
          and media_assets.archived_at is null
          and (cast(?2 as text) is null or media_assets.original_filename ${likeCaseInsensitiveSql(sql.dialect)} ?2 escape '\\')
          and (cast(?3 as text) is null or original_representation.family = ?3)
          and (cast(?4 as bigint) is null or media_assets.created_at >= ?4)
    `)
    const listTrashAssetsStatement = sql.statement<MediaAssetRow, MediaTrashListStatementParams>(`
        select ${mediaListAssetColumns}
        from media_assets
        where media_assets.project_id = ?1
          and media_assets.state = 'deletion_requested'
          and media_assets.deletion_requested_at > ?2
          and (cast(?3 as text) is null or media_assets.original_filename ${likeCaseInsensitiveSql(sql.dialect)} ?3 escape '\\')
          and (
              cast(?4 as bigint) is null
              or media_assets.deletion_requested_at < ?4
              or (media_assets.deletion_requested_at = ?4 and media_assets.id < ?5)
          )
        order by media_assets.deletion_requested_at desc, media_assets.id desc
        limit ?6
    `)
    const countTrashAssetsStatement = sql.statement<
        { readonly total: number },
        [string, number, string | null]
    >(`
        select count(*) as total
        from media_assets
        where project_id = ?1
          and state = 'deletion_requested'
          and deletion_requested_at > ?2
          and (cast(?3 as text) is null or original_filename ${likeCaseInsensitiveSql(sql.dialect)} ?3 escape '\\')
    `)
    const loadRepresentationStatement = sql.statement<MediaRepresentationRow, [string, string]>(`
        select ${representationColumns}
        from media_representations
        where project_id = ?1
          and id = ?2
    `)
    const listRepresentationsStatement = sql.statement<MediaRepresentationRow, [string, string]>(`
        select ${representationColumns}
        from media_representations
        where project_id = ?1
          and asset_id = ?2
        order by created_at, id
    `)
    /** One batched read for a whole listing page, grouped in each asset's own order. */
    const listRepresentationsByAsset = async (
        projectId: string,
        assetIds: readonly string[]
    ): Promise<Map<string, MediaRepresentationRow[]>> => {
        const byAsset = new Map<string, MediaRepresentationRow[]>()
        for (const chunk of chunksOf(assetIds)) {
            const placeholders = chunk.map((_, index) => `?${index + 2}`).join(', ')
            const rows = await sql
                .statement<MediaRepresentationRow, [string, ...string[]]>(
                    `
        select ${representationColumns}
        from media_representations
        where project_id = ?1
          and asset_id in (${placeholders})
        order by asset_id, created_at, id
    `
                )
                .all(projectId, ...chunk)
            for (const row of rows) {
                const representations = byAsset.get(row.assetId) ?? []
                representations.push(row)
                byAsset.set(row.assetId, representations)
            }
        }
        return byAsset
    }
    const loadIntentStatement = sql.statement<MediaUploadIntentRow, [string, string]>(`
        select ${intentColumns}
        from media_upload_intents
        where project_id = ?1
          and id = ?2
    `)
    const loadReservationStatement = sql.statement<
        { readonly assetId: string; readonly representationId: string; readonly intentId: string },
        [string, string]
    >(`
        select media_upload_intents.asset_id as assetId,
               media_upload_intents.representation_id as representationId,
               media_upload_intents.id as intentId
        from media_upload_intents
        inner join media_assets
            on media_assets.project_id = media_upload_intents.project_id
           and media_assets.id = media_upload_intents.asset_id
        inner join media_representations
            on media_representations.project_id = media_upload_intents.project_id
           and media_representations.asset_id = media_upload_intents.asset_id
           and media_representations.id = media_upload_intents.representation_id
        where media_upload_intents.project_id = ?1
          and media_upload_intents.id = ?2
    `)
    const listExpiredIntentsStatement = sql.statement<ExpiredIntentRow, [number]>(`
        select media_upload_intents.id,
               media_upload_intents.project_id as projectId,
               media_upload_intents.asset_id as assetId,
               media_upload_intents.representation_id as representationId,
               media_upload_intents.state,
               media_upload_intents.expected_size as expectedSize,
               media_upload_intents.max_bytes as maxBytes,
               media_upload_intents.content_type_hint as contentTypeHint,
               media_upload_intents.expires_at as expiresAt,
               media_upload_intents.upload_started_at as uploadStartedAt,
               media_upload_intents.completed_at as completedAt,
               media_upload_intents.failure_code as failureCode,
               media_upload_intents.failure_message as failureMessage,
               media_upload_intents.created_at as createdAt,
               media_upload_intents.updated_at as updatedAt,
               media_representations.object_key as objectKey
        from media_upload_intents
        inner join media_representations
            on media_representations.project_id = media_upload_intents.project_id
           and media_representations.id = media_upload_intents.representation_id
        where media_upload_intents.state in ('pending', 'uploading', 'uploaded')
          and media_upload_intents.expires_at <= ?1
        order by media_upload_intents.expires_at, media_upload_intents.id
    `)
    const listMissingRepresentationsStatement = sql.statement<MissingRepresentationRow, []>(`
        select media_representations.id,
               media_representations.project_id as projectId,
               media_representations.asset_id as assetId,
               media_representations.kind,
               media_representations.source_representation_id as sourceRepresentationId,
               media_representations.state,
               media_representations.store_id as storeId,
               media_representations.object_key as objectKey,
               media_representations.declared_content_type as declaredContentType,
               media_representations.detected_content_type as detectedContentType,
               media_representations.detected_format as detectedFormat,
               media_representations.family,
               media_representations.byte_size as byteSize,
               media_representations.sha256,
               media_representations.width,
               media_representations.height,
               media_representations.duration_ms as durationMs,
               media_representations.page_count as pageCount,
               media_representations.is_animated as isAnimated,
               media_representations.processor_id as processorId,
               media_representations.processor_version as processorVersion,
               media_representations.recipe_json as recipeJson,
               media_representations.failure_code as failureCode,
               media_representations.failure_message as failureMessage,
               media_representations.created_at as createdAt,
               media_representations.updated_at as updatedAt,
               media_assets.state as assetState
        from media_representations
        inner join media_assets
            on media_assets.project_id = media_representations.project_id
           and media_assets.id = media_representations.asset_id
        where media_representations.state in ('stored', 'inspecting', 'ready')
    `)
    const listDeletionCandidatesStatement = sql.statement<MediaAssetRow, [number]>(`
        select ${assetColumns}
        from media_assets
        where (
            (state = 'deletion_requested' and deletion_requested_at <= ?1)
            or (state = 'deleted' and exists (
                select 1 from media_representations
                where media_representations.project_id = media_assets.project_id
                  and media_representations.asset_id = media_assets.id
                  and media_representations.state = 'deletion_requested'
            ))
        )
        order by deletion_requested_at, id
    `)
    const activeBackupFenceStatement = sql.statement<{ id: number }, [number]>(`
        select id
        from media_backup_fences
        where id = 1
          and expires_at > ?1
        limit 1
    `)
    const listSourceUsageStatement = sql.statement<MediaAssetUsageRow, [string, string]>(`
        select distinct
               'post' as kind,
               posts.id as id,
               posts.id as postId,
               null as publicationId,
               posts.title as title,
               null as publicationState,
               null as scheduledAt,
               null as channelName,
               'source' as location
        from posts
        where posts.project_id = ?1
          and ${jsonContainsTextScalarSql(sql.dialect, 'posts.source_content', '?2')}
    `)
    const listDraftUsageStatement = sql.statement<MediaAssetUsageRow, [string, string]>(`
        select distinct
               'publication' as kind,
               publications.id as id,
               publications.post_id as postId,
               publications.id as publicationId,
               posts.title as title,
               publications.state as publicationState,
               publications.scheduled_at as scheduledAt,
               channels.name as channelName,
               'draft' as location
        from (
            select project_id, publication_id, content_json from publication_working_drafts
            union all
            select project_id, publication_id, ${jsonExtractJsonTextSql(sql.dialect, 'snapshot_json', ['content'])} from publication_draft_adoptions
            union all
            select project_id, publication_id, local_content_json from publication_draft_adoptions where local_content_json is not null
        ) as drafts
        inner join publications
            on publications.project_id = drafts.project_id
           and publications.id = drafts.publication_id
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join project_channel_contexts as channels
            on channels.project_id = publications.project_id
           and channels.id = publications.channel_id
        where drafts.project_id = ?1
          and ${jsonContainsTextScalarSql(sql.dialect, 'drafts.content_json', '?2')}
    `)
    const listTargetUsageStatement = sql.statement<MediaAssetUsageRow, [string, string]>(`
        select distinct
               'publication' as kind,
               publications.id as id,
               publications.post_id as postId,
               publications.id as publicationId,
               posts.title as title,
               publications.state as publicationState,
               publications.scheduled_at as scheduledAt,
               channels.name as channelName,
               'target' as location
        from publication_revision_media as revision_media
        inner join publication_target_revisions as target_revisions
            on target_revisions.project_id = revision_media.project_id
           and target_revisions.id = revision_media.target_revision_id
        inner join publications
            on publications.project_id = target_revisions.project_id
           and publications.id = target_revisions.publication_id
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join project_channel_contexts as channels
            on channels.project_id = publications.project_id
           and channels.id = publications.channel_id
        where revision_media.project_id = ?1
          and revision_media.asset_id = ?2
        union
        select distinct
               'publication' as kind,
               publications.id as id,
               publications.post_id as postId,
               publications.id as publicationId,
               posts.title as title,
               publications.state as publicationState,
               publications.scheduled_at as scheduledAt,
               channels.name as channelName,
               'target' as location
        from publication_target_revisions as target_revisions
        inner join publications
            on publications.project_id = target_revisions.project_id
           and publications.id = target_revisions.publication_id
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join project_channel_contexts as channels
            on channels.project_id = publications.project_id
           and channels.id = publications.channel_id
        where target_revisions.project_id = ?1
          and ${jsonContainsTextScalarSql(sql.dialect, 'target_revisions.content_json', '?2')}
    `)
    const listExecutionUsageStatement = sql.statement<MediaAssetUsageRow, [string, string]>(`
        select distinct
               'publication' as kind,
               publications.id as id,
               publications.post_id as postId,
               publications.id as publicationId,
               posts.title as title,
               publications.state as publicationState,
               publications.scheduled_at as scheduledAt,
               channels.name as channelName,
               'execution' as location
        from publication_execution_revision_media as execution_media
        inner join publication_execution_revisions as execution_revisions
            on execution_revisions.project_id = execution_media.project_id
           and execution_revisions.id = execution_media.execution_revision_id
        inner join publications
            on publications.project_id = execution_revisions.project_id
           and publications.id = execution_revisions.publication_id
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join project_channel_contexts as channels
            on channels.project_id = publications.project_id
           and channels.id = publications.channel_id
        where execution_media.project_id = ?1
          and execution_media.asset_id = ?2
        union
        select distinct
               'publication' as kind,
               publications.id as id,
               publications.post_id as postId,
               publications.id as publicationId,
               posts.title as title,
               publications.state as publicationState,
               publications.scheduled_at as scheduledAt,
               channels.name as channelName,
               'execution' as location
        from publication_execution_revisions as execution_revisions
        inner join publications
            on publications.project_id = execution_revisions.project_id
           and publications.id = execution_revisions.publication_id
        inner join posts
            on posts.project_id = publications.project_id
           and posts.id = publications.post_id
        inner join project_channel_contexts as channels
            on channels.project_id = publications.project_id
           and channels.id = publications.channel_id
        where execution_revisions.project_id = ?1
          and ${jsonContainsTextScalarSql(sql.dialect, 'execution_revisions.content_json', '?2')}
    `)
    const listDesignUsageStatement = sql.statement<
        { readonly id: string; readonly name: string },
        [string, string]
    >(`
        select image_designs.id as id, image_designs.name as name
        from image_design_media
        join image_designs on image_designs.id = image_design_media.design_id
        where image_design_media.project_id = ?1 and image_design_media.asset_id = ?2
        order by image_designs.updated_at desc, image_designs.id
    `)
    const countAuditUsageStatement = sql.statement<{ count: number }, [string, string]>(`
        select count(*) as count
        from audit_events
        where project_id = ?1
          and entity_type = 'media_asset'
          and entity_id = ?2
    `)

    const allocatedSourceBytes = sql.statement<{ bytes: string }, [string]>(`
        select cast(coalesce(sum(coalesce(representation.byte_size, intent.expected_size, intent.max_bytes)), 0) as text) as bytes
        from media_representations representation
        left join media_upload_intents intent
          on intent.project_id = representation.project_id and intent.representation_id = representation.id
        where representation.store_id = ?1
          and representation.kind = 'original'
          and representation.state <> 'deleted'
          and coalesce(representation.failure_code, representation.deletion_restore_failure_code, '') <> 'storage_missing'
    `)

    const insertAssetStatement = sql.statement<
        void,
        [
            string,
            string,
            string,
            string | null,
            string,
            number,
            string | null,
            string | null,
            string | null,
            string | null,
            string | null,
        ]
    >(`
        insert into media_assets (
            id, project_id, original_filename, default_accessibility_text,
            state, created_by_actor_id, created_at, updated_at, editor_state,
            generation_origin, generation_model, generation_prompt, generated_at
        ) values (?1, ?2, ?3, ?4, 'reserved', ?5, ?6, ?6, ?7, ?8, ?9, ?10, ?11)
    `)
    const insertRepresentationStatement = sql.statement<
        void,
        [string, string, string, string, string, string | null, number]
    >(`
        insert into media_representations (
            id, project_id, asset_id, kind, state, store_id, object_key,
            declared_content_type, created_at, updated_at
        ) values (?1, ?2, ?3, 'original', 'reserved', ?4, ?5, ?6, ?7, ?7)
    `)
    const insertIntentStatement = sql.statement<
        void,
        [string, string, string, string, number | null, number, string | null, number, number]
    >(`
        insert into media_upload_intents (
            id, project_id, asset_id, representation_id, state, expected_size,
            max_bytes, content_type_hint, expires_at, created_at, updated_at
        ) values (?1, ?2, ?3, ?4, 'pending', ?5, ?6, ?7, ?8, ?9, ?9)
    `)

    const markIntentUploadingStatement = sql.statement<
        { changes: number },
        [number, string, string]
    >(`
        update media_upload_intents
        set state = 'uploading', upload_started_at = ?1, updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'pending' and expires_at > ?1
    `)
    const markIntentUploadedStatement = sql.statement<
        { changes: number },
        [number, string, string]
    >(`
        update media_upload_intents
        set state = 'uploaded', upload_started_at = coalesce(upload_started_at, ?1), updated_at = ?1
        where project_id = ?2 and id = ?3 and state in ('pending', 'uploading')
          and expires_at > ?1
    `)
    // The stored byte size is recorded with the first successful write, so
    // finalization can tell the bytes it finds from the bytes it stored when
    // the upload stripped privacy metadata before writing them.
    const markRepresentationStoredStatement = sql.statement<
        { changes: number },
        [number, string, string, number | null]
    >(`
        update media_representations
        set state = 'stored', byte_size = ?4, updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'reserved'
    `)
    const markAssetStoredStatement = sql.statement<{ changes: number }, [number, string, string]>(`
        update media_assets
        set state = 'stored', updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'reserved'
    `)
    const resetIntentStatement = sql.statement<void, [number, string, string]>(`
        update media_upload_intents
        set state = 'pending', upload_started_at = null, updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'uploading'
    `)
    const resetRepresentationStatement = sql.statement<void, [number, string, string]>(`
        update media_representations
        set state = 'reserved', byte_size = null, updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'stored'
    `)
    const resetAssetStatement = sql.statement<void, [number, string, string]>(`
        update media_assets
        set state = 'reserved', updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'stored'
    `)
    const markIntentFailedStatement = sql.statement<
        void,
        [number, string, string, string, string]
    >(`
        update media_upload_intents
        set state = 'failed', completed_at = ?1, failure_code = ?2,
            failure_message = ?3, updated_at = ?1
        where project_id = ?4 and id = ?5 and state in ('pending', 'uploading', 'uploaded')
    `)
    const markRepresentationFailedStatement = sql.statement<
        void,
        [number, string, string, string, string]
    >(`
        update media_representations
        set state = 'failed', failure_code = ?2, failure_message = ?3, updated_at = ?1
        where project_id = ?4 and id = ?5 and state in ('reserved', 'stored', 'inspecting')
    `)
    const recordFailedSourceSize = sql.statement<void, [string, string, number]>(`
        update media_representations
        set byte_size = ?3
        where project_id = ?1 and id = ?2 and state = 'failed'
    `)
    const markAssetFailedStatement = sql.statement<void, [number, string, string, string, string]>(`
        update media_assets
        set state = 'failed', failure_code = ?2, failure_message = ?3, updated_at = ?1
        where project_id = ?4 and id = ?5 and state in ('reserved', 'stored', 'inspecting')
    `)
    const markRepresentationInspectingStatement = sql.statement<void, [number, string, string]>(`
        update media_representations
        set state = 'inspecting', updated_at = ?1
        where project_id = ?2 and id = ?3 and state in ('stored', 'inspecting')
    `)
    const markAssetInspectingStatement = sql.statement<void, [number, string, string]>(`
        update media_assets
        set state = 'inspecting', updated_at = ?1
        where project_id = ?2 and id = ?3 and state in ('stored', 'inspecting')
    `)
    const markIntentInspectedStatement = sql.statement<void, [number, string, string]>(`
        update media_upload_intents
        set updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'uploaded'
    `)
    const finalizeIntentStatement = sql.statement<void, [number, string, string]>(`
        update media_upload_intents
        set state = 'consumed', completed_at = ?1, updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'uploaded'
    `)
    const finalizeRepresentationStatement = sql.statement<
        void,
        [
            number,
            string,
            string,
            string,
            number,
            string,
            number | null,
            number | null,
            number | null,
            number | null,
            number | null,
            string,
            string,
        ]
    >(`
        update media_representations
        set state = 'ready', detected_content_type = ?2, detected_format = ?3,
            family = ?4, byte_size = ?5, sha256 = ?6, width = ?7, height = ?8,
            duration_ms = ?9, page_count = ?10, is_animated = ?11,
            failure_code = null, failure_message = null, updated_at = ?1
        where project_id = ?12 and id = ?13 and state = 'inspecting'
    `)
    const finalizeAssetStatement = sql.statement<void, [number, string, string]>(`
        update media_assets
        set state = 'ready', failure_code = null, failure_message = null, updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'inspecting'
    `)
    const expireIntentStatement = sql.statement<void, [number, string, string]>(`
        update media_upload_intents
        set state = 'expired', completed_at = ?1, updated_at = ?1
        where project_id = ?2 and id = ?3 and state in ('pending', 'uploading', 'uploaded')
    `)
    const requestDeletionAssetStatement = sql.statement<void, [number, string, string]>(`
        update media_assets
        set deletion_restore_state = state,
            deletion_restore_failure_code = failure_code,
            deletion_restore_failure_message = failure_message,
            state = 'deletion_requested', deletion_requested_at = ?1,
            archived_at = ?1,
            failure_code = null, failure_message = null, updated_at = ?1
        where project_id = ?2 and id = ?3 and state <> 'deleted'
    `)
    const requestDeletionRepresentationsStatement = sql.statement<void, [number, string, string]>(`
        update media_representations
        set deletion_restore_state = state,
            deletion_restore_failure_code = failure_code,
            deletion_restore_failure_message = failure_message,
            state = 'deletion_requested', failure_code = null,
            failure_message = null, updated_at = ?1
        where project_id = ?2 and asset_id = ?3 and state <> 'deleted'
    `)
    const readDeletionRestoreSnapshotStatement = sql.statement<
        {
            readonly state: MediaAssetState | null
            readonly failureCode: string | null
            readonly failureMessage: string | null
            readonly deletionRequestedAt: number | null
        },
        [string, string]
    >(`
        select deletion_restore_state as state,
               deletion_restore_failure_code as failureCode,
               deletion_restore_failure_message as failureMessage,
               deletion_requested_at as deletionRequestedAt
        from media_assets
        where project_id = ?1 and id = ?2 and state = 'deletion_requested'
    `)
    const readRepresentationRestoreSnapshotsStatement = sql.statement<
        {
            readonly id: string
            readonly kind: 'original' | 'derived'
            readonly state: MediaRepresentationState | null
            readonly failureCode: string | null
            readonly failureMessage: string | null
        },
        [string, string]
    >(`
        select id,
               kind,
               deletion_restore_state as state,
               deletion_restore_failure_code as failureCode,
               deletion_restore_failure_message as failureMessage
        from media_representations
        where project_id = ?1 and asset_id = ?2 and state = 'deletion_requested'
    `)
    const restoreAssetStatement = sql.statement<void, [number, string, string]>(`
        update media_assets
        set state = deletion_restore_state, archived_at = null,
            deletion_requested_at = null, deleted_at = null,
            failure_code = deletion_restore_failure_code,
            failure_message = deletion_restore_failure_message,
            deletion_restore_state = null, deletion_restore_failure_code = null,
            deletion_restore_failure_message = null, updated_at = ?1
        where project_id = ?2 and id = ?3 and state = 'deletion_requested'
          and deletion_restore_state is not null
    `)
    const restoreRepresentationsStatement = sql.statement<void, [number, string, string]>(`
        update media_representations
        set state = deletion_restore_state,
            failure_code = deletion_restore_failure_code,
            failure_message = deletion_restore_failure_message,
            deletion_restore_state = null, deletion_restore_failure_code = null,
            deletion_restore_failure_message = null, updated_at = ?1
        where project_id = ?2 and asset_id = ?3 and state = 'deletion_requested'
          and deletion_restore_state is not null
    `)
    const expireAssetIntentsStatement = sql.statement<void, [number, string, string]>(`
        update media_upload_intents
        set state = 'expired', completed_at = ?1, updated_at = ?1
        where project_id = ?2 and asset_id = ?3
          and state in ('pending', 'uploading', 'uploaded')
    `)
    const claimAssetPurgeStatement = sql.statement<void, [number, string, string]>(`
        update media_assets
        set state = 'deleted', deleted_at = ?1, updated_at = ?1,
            deletion_restore_state = null,
            deletion_restore_failure_code = null,
            deletion_restore_failure_message = null
        where project_id = ?2 and id = ?3 and state = 'deletion_requested'
    `)
    const finalizeDeletedRepresentationsStatement = sql.statement<void, [number, string, string]>(`
        update media_representations
        set state = 'deleted', updated_at = ?1,
            deletion_restore_state = null,
            deletion_restore_failure_code = null,
            deletion_restore_failure_message = null
        where project_id = ?2 and asset_id = ?3 and state = 'deletion_requested'
    `)
    const markMissingRepresentationStatement = sql.statement<void, [number, string, string]>(`
        update media_representations
        set state = 'failed', failure_code = 'storage_missing',
            failure_message = 'The stored media object is no longer available', updated_at = ?1
        where project_id = ?2 and id = ?3 and state in ('stored', 'inspecting', 'ready')
    `)
    const markMissingAssetStatement = sql.statement<void, [number, string, string, string]>(`
        update media_assets
        set state = 'failed', failure_code = 'storage_missing',
            failure_message = 'A stored media representation is no longer available', updated_at = ?1
        where project_id = ?2 and id = ?3 and state in ('stored', 'inspecting', 'ready')
          and not exists (
              select 1 from media_representations
              where project_id = ?2 and asset_id = ?3
                and id <> ?4 and state = 'ready' and kind = 'original'
          )
    `)

    const reserveTransaction = defineTransaction(
        database,
        async (input: {
            readonly projectId: string
            readonly actorId: string
            readonly originalFilename: string
            readonly defaultAccessibilityText: string | null
            readonly editorState: string | null
            readonly expectedSize: number | null
            readonly contentType: string | null
            readonly generation: MediaGenerationProvenance | null
            readonly createdAt: number
            readonly expiresAt: number
        }): Promise<MediaUploadReservation> => {
            let maxBytes = mediaStore.maxObjectBytes
            const { maxSourceBytes } = await mediaSettings.read()
            if (maxSourceBytes !== null) {
                // Both database profiles serialize this check with the intent insert.
                const usage = await allocatedSourceBytes.get(mediaStore.storeId)
                const remainingBytes = maxSourceBytes - Number(usage?.bytes ?? 0)
                maxBytes = Math.min(maxBytes, remainingBytes)
                if (maxBytes <= 0 || (input.expectedSize ?? 0) > maxBytes) {
                    throw new MediaSourceCapacityError()
                }
            }
            const assetId = requireGeneratedId(createId(), 'asset id')
            const representationId = requireGeneratedId(createId(), 'representation id')
            const intentId = requireGeneratedId(createId(), 'upload intent id')
            const objectKey = `media/${assetId}/${representationId}/original`

            await insertAssetStatement.run(
                assetId,
                input.projectId,
                input.originalFilename,
                input.defaultAccessibilityText,
                input.actorId,
                input.createdAt,
                input.editorState,
                input.generation?.origin ?? null,
                input.generation?.model ?? null,
                input.generation?.prompt ?? null,
                input.generation?.generatedAt ?? null
            )
            await insertRepresentationStatement.run(
                representationId,
                input.projectId,
                assetId,
                mediaStore.storeId,
                objectKey,
                input.contentType,
                input.createdAt
            )
            await insertIntentStatement.run(
                intentId,
                input.projectId,
                assetId,
                representationId,
                input.expectedSize,
                maxBytes,
                input.contentType,
                input.expiresAt,
                input.createdAt
            )

            return buildReservation(
                await loadAsset(assetId, input.projectId),
                await loadRepresentation(representationId, input.projectId),
                await loadIntent(intentId, input.projectId),
                mediaStore.maxObjectBytes
            )
        }
    )

    const markUploadedTransaction = defineTransaction(
        database,
        async (input: {
            readonly at: number
            readonly projectId: string
            readonly reservation: MediaUploadReservation
            /** Byte size the upload wrote; omitted when the bytes were already stored. */
            readonly storedByteSize?: number
        }) => {
            const intent = await markIntentUploadedStatement.run(
                input.at,
                input.projectId,
                input.reservation.intent.id
            )
            if (intent.changes === 0) return false
            await markRepresentationStoredStatement.run(
                input.at,
                input.projectId,
                input.reservation.representation.id,
                input.storedByteSize ?? null
            )
            await markAssetStoredStatement.run(
                input.at,
                input.projectId,
                input.reservation.asset.id
            )
            return true
        }
    )
    const resetUploadingTransaction = defineTransaction(
        database,
        async (input: {
            readonly at: number
            readonly projectId: string
            readonly reservation: MediaUploadReservation
        }) => {
            await resetIntentStatement.run(input.at, input.projectId, input.reservation.intent.id)
            await resetRepresentationStatement.run(
                input.at,
                input.projectId,
                input.reservation.representation.id
            )
            await resetAssetStatement.run(input.at, input.projectId, input.reservation.asset.id)
        }
    )
    const failUploadTransaction = defineTransaction(
        database,
        async (input: {
            readonly at: number
            readonly projectId: string
            readonly reservation: MediaUploadReservation
            readonly code: string
            readonly message: string
            readonly storedByteSize?: number
        }) => {
            await markIntentFailedStatement.run(
                input.at,
                input.code,
                input.message,
                input.projectId,
                input.reservation.intent.id
            )
            await markRepresentationFailedStatement.run(
                input.at,
                input.code,
                input.message,
                input.projectId,
                input.reservation.representation.id
            )
            if (input.storedByteSize !== undefined) {
                await recordFailedSourceSize.run(
                    input.projectId,
                    input.reservation.representation.id,
                    input.storedByteSize
                )
            }
            await markAssetFailedStatement.run(
                input.at,
                input.code,
                input.message,
                input.projectId,
                input.reservation.asset.id
            )
        }
    )
    const markInspectingTransaction = defineTransaction(
        database,
        async (input: {
            readonly at: number
            readonly projectId: string
            readonly reservation: MediaUploadReservation
        }) => {
            await markIntentInspectedStatement.run(
                input.at,
                input.projectId,
                input.reservation.intent.id
            )
            await markRepresentationInspectingStatement.run(
                input.at,
                input.projectId,
                input.reservation.representation.id
            )
            await markAssetInspectingStatement.run(
                input.at,
                input.projectId,
                input.reservation.asset.id
            )
        }
    )
    const finalizeReadyTransaction = defineTransaction(
        database,
        async (input: {
            readonly at: number
            readonly projectId: string
            readonly reservation: MediaUploadReservation
            readonly inspection: {
                readonly contentType: string
                readonly format: string
                readonly family: string
                readonly width: number | null
                readonly height: number | null
                readonly durationMs: number | null
                readonly pageCount: number | null
                readonly isAnimated: boolean | null
            }
            readonly byteSize: number
            readonly sha256: string
        }) => {
            await finalizeIntentStatement.run(
                input.at,
                input.projectId,
                input.reservation.intent.id
            )
            await finalizeRepresentationStatement.run(
                input.at,
                input.inspection.contentType,
                input.inspection.format,
                input.inspection.family,
                input.byteSize,
                input.sha256,
                input.inspection.width,
                input.inspection.height,
                input.inspection.durationMs,
                input.inspection.pageCount,
                input.inspection.isAnimated === null ? null : input.inspection.isAnimated ? 1 : 0,
                input.projectId,
                input.reservation.representation.id
            )
            await finalizeAssetStatement.run(input.at, input.projectId, input.reservation.asset.id)
        }
    )
    const expireTransaction = defineTransaction(
        database,
        async (input: {
            readonly at: number
            readonly projectId: string
            readonly reservation: MediaUploadReservation
        }) => {
            await expireIntentStatement.run(input.at, input.projectId, input.reservation.intent.id)
            await markRepresentationFailedStatement.run(
                input.at,
                'upload_expired',
                'The media upload intent expired before finalization',
                input.projectId,
                input.reservation.representation.id
            )
            await recordFailedSourceSize.run(
                input.projectId,
                input.reservation.representation.id,
                0
            )
            await markAssetFailedStatement.run(
                input.at,
                'upload_expired',
                'The media upload intent expired before finalization',
                input.projectId,
                input.reservation.asset.id
            )
        }
    )
    const restoreDeletionTransaction = defineTransaction(
        database,
        async (input: {
            readonly at: number
            readonly projectId: string
            readonly assetId: string
        }): Promise<RestoreMediaDeletionResult> => {
            const snapshot = await readDeletionRestoreSnapshotStatement.get(
                input.projectId,
                input.assetId
            )
            if (snapshot === null) return { kind: 'not_found' }
            if (
                snapshot.deletionRequestedAt === null ||
                input.at >=
                    safeAdd(
                        snapshot.deletionRequestedAt,
                        deletionGracePeriodMs,
                        'deletion grace period'
                    )
            ) {
                return { kind: 'expired' }
            }
            if (snapshot.state !== 'ready') {
                return { kind: 'not_restorable' }
            }

            const representationSnapshots = await readRepresentationRestoreSnapshotsStatement.all(
                input.projectId,
                input.assetId
            )
            if (
                representationSnapshots.length === 0 ||
                !representationSnapshots.some(
                    representation =>
                        representation.kind === 'original' && representation.state === 'ready'
                ) ||
                representationSnapshots.some(
                    representation =>
                        representation.state === null ||
                        representation.state === 'deletion_requested' ||
                        representation.state === 'deleted' ||
                        representation.state === 'reserved' ||
                        representation.state === 'stored' ||
                        representation.state === 'inspecting'
                )
            ) {
                return { kind: 'not_restorable' }
            }

            assertMediaAssetTransition('deletion_requested', snapshot.state)
            for (const representation of representationSnapshots) {
                assertMediaRepresentationTransition('deletion_requested', representation.state!)
            }

            const restoredRepresentations = await restoreRepresentationsStatement.run(
                input.at,
                input.projectId,
                input.assetId
            )
            const restoredAsset = await restoreAssetStatement.run(
                input.at,
                input.projectId,
                input.assetId
            )
            if (
                restoredAsset.changes !== 1 ||
                restoredRepresentations.changes !== representationSnapshots.length
            ) {
                throw new DomainInvariantError(
                    'invalid_transition',
                    'Media deletion could not be restored consistently'
                )
            }

            await retention.keep(input.projectId, input.assetId)
            const media = await readMedia(input.projectId, input.assetId)
            return media === null ? { kind: 'not_found' } : { kind: 'restored', media }
        }
    )
    const markMissingTransaction = defineTransaction(
        database,
        async (input: {
            readonly at: number
            readonly representation: MissingRepresentationRow
        }) => {
            await markMissingRepresentationStatement.run(
                input.at,
                input.representation.projectId,
                input.representation.id
            )
            await markMissingAssetStatement.run(
                input.at,
                input.representation.projectId,
                input.representation.assetId,
                input.representation.id
            )
        }
    )

    async function loadAsset(assetId: string, projectId: string): Promise<MediaAssetRow> {
        const row = await loadAssetStatement.get(projectId, assetId)
        if (row === null)
            throw new DomainInvariantError('invalid_input', 'Media asset was not persisted')
        return row
    }

    async function loadRepresentation(
        representationId: string,
        projectId: string
    ): Promise<MediaRepresentationRow> {
        const row = await loadRepresentationStatement.get(projectId, representationId)
        if (row === null) {
            throw new DomainInvariantError(
                'invalid_input',
                'Media representation was not persisted'
            )
        }
        return row
    }

    async function loadIntent(intentId: string, projectId: string): Promise<MediaUploadIntentRow> {
        const row = await loadIntentStatement.get(projectId, intentId)
        if (row === null)
            throw new DomainInvariantError('invalid_input', 'Media upload was not persisted')
        return row
    }

    async function loadReservation(
        projectId: string,
        intentId: string
    ): Promise<MediaUploadReservation | null> {
        const relation = await loadReservationStatement.get(projectId, intentId)
        if (relation === null) return null
        return buildReservation(
            await loadAsset(relation.assetId, projectId),
            await loadRepresentation(relation.representationId, projectId),
            await loadIntent(relation.intentId, projectId),
            mediaStore.maxObjectBytes
        )
    }

    async function hasProjectAccess(projectId: string, subjectId: string): Promise<boolean> {
        return (await loadProjectActorStatement.get(projectId, subjectId)) !== null
    }

    async function readMedia(
        projectId: string,
        assetId: string
    ): Promise<MediaAssetReference | null> {
        const asset = await loadAssetStatement.get(projectId, assetId)
        if (asset === null) return null
        return {
            asset: toMediaAsset(asset),
            representations: (await listRepresentationsStatement.all(projectId, assetId)).map(
                toMediaRepresentation
            ),
        }
    }

    async function openRepresentationContent(
        media: MediaAssetReference,
        representationId: string,
        range?: { readonly start: number; readonly end: number }
    ): Promise<MediaAssetContent | null> {
        const representation = media.representations.find(
            candidate =>
                candidate.id === representationId &&
                ['ready', 'deletion_requested'].includes(candidate.state)
        )
        if (
            representation === undefined ||
            representation.storeId !== mediaStore.storeId ||
            representation.byteSize === null ||
            representation.detectedContentType === null ||
            representation.sha256 === null
        ) {
            return null
        }

        const opened = await mediaStore.open(representation.objectKey, {
            range,
            maxBytes: mediaStore.maxObjectBytes,
        })
        if (opened === null) return null
        if (opened.metadata.size !== representation.byteSize) {
            await opened.stream.cancel().catch(() => undefined)
            return null
        }

        return {
            representation,
            size: opened.metadata.size,
            contentType: representation.detectedContentType,
            sha256: representation.sha256,
            lastModified: opened.metadata.lastModified,
            stream: opened.stream,
        }
    }

    async function failFinalization(
        projectId: string,
        intentId: string,
        reservation: MediaUploadReservation,
        at: number,
        code: string,
        message: string,
        storedByteSize?: number
    ): Promise<FinalizeMediaUploadResult> {
        await failUploadTransaction.immediate({
            at,
            projectId,
            reservation,
            code: normalizeFailureCode(code),
            message,
            storedByteSize,
        })
        const failed = await loadReservation(projectId, intentId)
        return failed === null ? { kind: 'not_found' } : { kind: 'failed', reservation: failed }
    }

    async function expireReservation(
        projectId: string,
        intentId: string,
        reservation: MediaUploadReservation,
        at: number
    ): Promise<void> {
        await mediaStore.delete(reservation.representation.objectKey)
        await expireTransaction.immediate({ at, projectId, reservation })
    }

    async function missingImagePreviews(
        media: MediaAssetReference,
        repairMetadata = false
    ): Promise<ImagePreviewVariant[]> {
        const missing: ImagePreviewVariant[] = []
        for (const variant of Object.keys(imagePreviewPresets) as ImagePreviewVariant[]) {
            const candidates = media.representations.filter(
                item =>
                    item.kind === 'derived' &&
                    item.state === 'ready' &&
                    item.processorId === imagePreviewProcessor &&
                    item.processorVersion === imagePreviewVersion &&
                    item.recipeJson !== null &&
                    JSON.parse(item.recipeJson).variant === variant
            )
            let available = false
            for (const candidate of candidates) {
                if ((await mediaStore.stat(candidate.objectKey)) !== null) available = true
                else if (repairMetadata)
                    await markMissingRepresentationStatement.run(
                        requireTimestamp(now(), 'now'),
                        media.asset.projectId,
                        candidate.id
                    )
            }
            if (!available) missing.push(variant)
        }
        return missing
    }

    /**
     * Preview writes and physical purge of one asset never overlap, on this
     * server or another (ADR-097 §7): a delayed preview write must not
     * recreate a purged file.
     */
    const assetSection = <T>(assetId: string, operation: () => Promise<T>) =>
        sql.exclusive(`media-asset:${assetId}`, operation)

    function ensureImagePreviews(
        projectId: string,
        assetId: string,
        source: MediaRepresentation,
        requiredState: 'inspecting' | 'ready',
        timestamp: number
    ): Promise<boolean> {
        return assetSection(assetId, () =>
            ensureImagePreviewsExclusively(projectId, assetId, source, requiredState, timestamp)
        )
    }

    async function ensureImagePreviewsExclusively(
        projectId: string,
        assetId: string,
        source: MediaRepresentation,
        requiredState: 'inspecting' | 'ready',
        timestamp: number
    ): Promise<boolean> {
        const asset = await readMedia(projectId, assetId)
        if (asset === null || asset.asset.state !== requiredState) return false
        const missing = await missingImagePreviews(asset, true)
        if (missing.length === 0) return true
        try {
            const poster =
                source.family === 'video'
                    ? await options.videoPoster?.(source.objectKey)
                    : undefined
            if (source.family === 'video' && !poster) throw new Error('Video poster unavailable')
            await generateImagePreviews(
                mediaStore,
                source.objectKey,
                async (variant, blob, width, height, placeholder) => {
                    if ((await readMedia(projectId, assetId))?.asset.state !== requiredState) {
                        throw new Error('Image import no longer active')
                    }
                    const id = crypto.randomUUID()
                    const objectKey = `previews/${projectId}/${assetId}/${id}.webp`
                    // Register ownership before storage writes, including partially failed writes.
                    await sql
                        .statement(`insert into media_representations
                                (id, project_id, asset_id, kind, source_representation_id, state,
                                 store_id, object_key, processor_id, processor_version, recipe_json,
                                 created_at, updated_at)
                                values (?, ?, ?, 'derived', ?, 'reserved', ?, ?, ?, ?, ?, ?, ?)`)
                        .run(
                            id,
                            projectId,
                            assetId,
                            source.id,
                            mediaStore.storeId,
                            objectKey,
                            imagePreviewProcessor,
                            imagePreviewVersion,
                            JSON.stringify({ variant, placeholder }),
                            timestamp,
                            timestamp
                        )
                    try {
                        await mediaStore.put(objectKey, blob.stream(), {
                            expectedSize: blob.size,
                            contentType: 'image/webp',
                        })
                        const sha256 = createHash('sha256')
                            .update(new Uint8Array(await blob.arrayBuffer()))
                            .digest('hex')
                        await defineTransaction(database, async () => {
                            await sql
                                .statement(`update media_representations set state = 'ready',
                                    declared_content_type = 'image/webp', detected_content_type = 'image/webp',
                                    detected_format = 'webp', family = 'image', byte_size = ?, sha256 = ?,
                                    width = ?, height = ?, is_animated = 0 where id = ? and state = 'reserved'`)
                                .run(blob.size, sha256, width, height, id)
                            if (
                                source.family === 'video' &&
                                variant === missing[missing.length - 1]
                            )
                                await createEventJournalStore(database).append({
                                    projectId,
                                    actorId: asset.asset.createdByActorId,
                                    name: 'project.media_previews.updated',
                                    version: 1,
                                    subject: { type: 'project', id: projectId },
                                    payload: {},
                                    occurredAt: timestamp,
                                })
                        }).immediate()
                    } catch {
                        await sql
                            .statement(`update media_representations set state = 'failed',
                                    failure_code = 'preview_generation_failed',
                                    failure_message = 'The image preview could not be generated' where id = ? and state = 'reserved'`)
                            .run(id)
                        throw new Error('Image preview storage failed')
                    }
                },
                missing,
                poster
            )
        } catch (error) {
            if (error instanceof Error && error.name === 'AbortError') return false
            // Preview failure must not discard a verified original. Never expose codec errors.
            if (
                source.family === 'video' &&
                (await readMedia(projectId, assetId))?.asset.state === 'ready'
            ) {
                await sql
                    .statement(`insert into media_representations
                    (id, project_id, asset_id, kind, source_representation_id, state, store_id,
                     object_key, processor_id, processor_version, recipe_json, failure_code, failure_message, created_at, updated_at)
                    values (?, ?, ?, 'derived', ?, 'failed', ?, ?, 'postdot-video-poster', '1', '{}',
                    'poster_generation_failed', 'Video preview unavailable', ?, ?)`)
                    .run(
                        crypto.randomUUID(),
                        projectId,
                        assetId,
                        source.id,
                        mediaStore.storeId,
                        `previews/${projectId}/${assetId}/${crypto.randomUUID()}.webp`,
                        timestamp,
                        timestamp
                    )
            }
            console.error('[postdot-media] Preview generation failed')
            try {
                options.onProcessingFailure?.({
                    projectId,
                    assetId,
                    source: 'media',
                    code:
                        source.family === 'video' ? 'video_preview_failed' : 'image_preview_failed',
                    message:
                        source.family === 'video'
                            ? 'Video preview processing failed.'
                            : 'Image preview processing failed.',
                    error,
                })
            } catch {
                // Reporting a diagnostic problem must never break media processing.
            }
            return false
        }
        return true
    }

    // PNG can carry large ancillary chunks before its animation control. Once we
    // have the full file for stripping, check it before any orientation re-encode.
    function imageIsAnimated(inspection: MediaInspection, bytes: Uint8Array): boolean {
        if (inspection.isAnimated) return true
        if (inspection.format !== 'png' || bytes.length <= inspectionLimits.maxHeaderBytes)
            return false
        return (
            inspectors.inspect(bytes, { ...inspectionLimits, maxHeaderBytes: bytes.length })
                ?.isAnimated === true
        )
    }

    /**
     * Writes an upload to storage with its image privacy metadata already
     * removed, so raw EXIF and GPS bytes never reach storage between the
     * upload and its finalization. Every other format streams through after
     * a bounded head read: only the bytes needed to identify it are held.
     *
     * Returns the stored byte size, or null when the bytes were refused
     * before any write; the refusal then carries the code and message that
     * finalization reports to the client.
     */
    async function writeUploadSource(
        projectId: string,
        reservation: MediaUploadReservation,
        source: ReadableStream<Uint8Array>
    ): Promise<number | null> {
        const objectKey = reservation.representation.objectKey
        const maxBytes = reservation.intent.maxBytes
        const expectedSize = reservation.intent.expectedSize
        const upload = await readUploadSource(
            source,
            Math.min(inspectionLimits.maxHeaderBytes, maxBytes)
        )
        const inspection = inspectors.inspect(upload.head, inspectionLimits)
        if (
            inspection === null ||
            inspection.family !== 'image' ||
            !canStripImageMetadata(inspection.format)
        ) {
            const stored = await mediaStore.put(objectKey, upload.replay(), {
                contentType: reservation.intent.contentTypeHint ?? undefined,
                expectedSize: expectedSize ?? undefined,
                maxBytes,
            })
            return stored.size
        }

        let bytes = await upload.readAll(maxBytes, objectKey)
        // The declared size describes the bytes the client sent, which the
        // strip is about to shrink. Verifying it here keeps the guard the
        // store applies to a streamed write.
        if (expectedSize !== null && bytes.byteLength !== expectedSize) {
            throw new MediaStoreError(
                'size_mismatch',
                `Media object size ${bytes.byteLength} does not match expected size ${expectedSize}`,
                { key: objectKey }
            )
        }
        try {
            const stripped = await stripImageMetadata(bytes, inspection.format, {
                animated: imageIsAnimated(inspection, bytes),
            })
            if (stripped.parseBailed) {
                try {
                    options.onProcessingFailure?.({
                        projectId,
                        assetId: reservation.asset.id,
                        source: 'media',
                        code: 'metadata_strip_skipped',
                        message:
                            'Image metadata stripping was skipped because the file could not be parsed.',
                    })
                } catch {
                    // Reporting a diagnostic problem must never break an upload.
                }
            }
            if (stripped.changed) bytes = stripped.bytes
        } catch (error) {
            try {
                options.onProcessingFailure?.({
                    projectId,
                    assetId: reservation.asset.id,
                    source: 'media',
                    code: 'metadata_strip_failed',
                    message: 'Image metadata stripping failed.',
                    error,
                })
            } catch {
                // Reporting a diagnostic problem must never break an upload.
            }
            try {
                await mediaStore.delete(objectKey)
            } catch {
                // Nothing was written: reconciliation revisits an intent whose object could not be removed.
            }
            await failUploadTransaction.immediate({
                at: requireTimestamp(now(), 'now'),
                projectId,
                reservation,
                code: 'metadata_strip_failed',
                message: "This image's location data could not be removed",
            })
            return null
        }

        const stored = await mediaStore.put(objectKey, readableBytes(bytes), {
            contentType: inspection.contentType,
            expectedSize: bytes.byteLength,
            maxBytes,
        })
        return stored.size
    }

    async function inspectAndFinalize(
        projectId: string,
        intentId: string,
        initial: MediaUploadReservation
    ): Promise<FinalizeMediaUploadResult> {
        if (initial.intent.state === 'consumed' && initial.asset.state === 'ready') {
            return { kind: 'ready', reservation: initial }
        }
        if (initial.intent.state === 'expired' || initial.intent.state === 'failed') {
            return { kind: 'failed', reservation: initial }
        }
        if (initial.intent.state === 'uploading') {
            return { kind: 'pending', reservation: initial }
        }

        let reservation = initial
        const timestamp = requireTimestamp(now(), 'now')
        if (timestamp >= reservation.intent.expiresAt) {
            await expireReservation(projectId, intentId, reservation, timestamp)
            const expired = await loadReservation(projectId, intentId)
            return expired === null
                ? { kind: 'not_found' }
                : { kind: 'failed', reservation: expired }
        }

        if (reservation.intent.state === 'pending') {
            if ((await mediaStore.stat(reservation.representation.objectKey)) === null) {
                return { kind: 'pending', reservation }
            }
            if (
                !(await markUploadedTransaction.immediate({
                    at: timestamp,
                    projectId,
                    reservation,
                }))
            ) {
                throw new DomainInvariantError(
                    'write_conflict',
                    'The media upload changed while it was being finalized'
                )
            }
            reservation = (await loadReservation(projectId, intentId)) ?? reservation
        }
        if (reservation.intent.state !== 'uploaded') {
            return { kind: 'pending', reservation }
        }

        await markInspectingTransaction.immediate({ at: timestamp, projectId, reservation })
        const inspecting = await loadReservation(projectId, intentId)
        if (inspecting === null) return { kind: 'not_found' }

        let opened: {
            readonly metadata: MediaObjectMetadata
            readonly stream: ReadableStream<Uint8Array>
        } | null
        try {
            opened = await mediaStore.open(inspecting.representation.objectKey, {
                maxBytes: mediaStore.maxObjectBytes,
            })
        } catch (error) {
            if (error instanceof MediaStoreError && isPermanentMediaStoreFailure(error)) {
                try {
                    options.onProcessingFailure?.({
                        projectId,
                        assetId: inspecting.asset.id,
                        source: 'storage',
                        code: `media_${error.code}`,
                        message: 'Media storage failed to read an object.',
                        error,
                    })
                } catch {
                    // Reporting a diagnostic problem must never break finalization.
                }
                return failFinalization(
                    projectId,
                    intentId,
                    inspecting,
                    timestamp,
                    error.code,
                    publicMediaStoreFailureMessage(error)
                )
            }
            throw error
        }
        if (opened === null) {
            try {
                options.onProcessingFailure?.({
                    projectId,
                    assetId: inspecting.asset.id,
                    source: 'storage',
                    code: 'media_storage_missing',
                    message: 'Media storage failed to read an object.',
                })
            } catch {
                // Reporting a diagnostic problem must never break finalization.
            }
            return failFinalization(
                projectId,
                intentId,
                inspecting,
                timestamp,
                'storage_missing',
                'The stored media object is no longer available',
                0
            )
        }

        try {
            const scanned = await scanObject(opened, inspectionLimits)
            if (scanned.size !== opened.metadata.size) {
                return failFinalization(
                    projectId,
                    intentId,
                    inspecting,
                    timestamp,
                    'size_mismatch',
                    'The stored media size changed during verification',
                    opened.metadata.size
                )
            }
            // The upload records the size it wrote, which is the stripped size
            // for an image: the client's declared size only describes the raw
            // bytes, so it is the fallback for objects stored by an older build.
            const expectedStoredSize =
                inspecting.representation.byteSize ?? inspecting.intent.expectedSize
            if (expectedStoredSize !== null && scanned.size !== expectedStoredSize) {
                return failFinalization(
                    projectId,
                    intentId,
                    inspecting,
                    timestamp,
                    'size_mismatch',
                    'The stored media does not match the expected upload size',
                    opened.metadata.size
                )
            }

            const inspection = scanned.video ?? inspectors.inspect(scanned.header, inspectionLimits)
            if (inspection === null) {
                return failFinalization(
                    projectId,
                    intentId,
                    inspecting,
                    timestamp,
                    'unsupported_format',
                    'The stored bytes do not match a verified supported media format',
                    opened.metadata.size
                )
            }

            let effectiveInspection = inspection
            let effectiveSize = scanned.size
            let effectiveSha256 = scanned.sha256
            // The upload strips images before its first write, so this pass is
            // the fail-closed net for objects stored by an older build: their
            // representation carries no recorded byte size.
            if (inspection.family === 'image' && canStripImageMetadata(inspection.format)) {
                try {
                    const stored = await mediaStore.open(inspecting.representation.objectKey, {
                        maxBytes: mediaStore.maxObjectBytes,
                    })
                    if (stored === null) {
                        return failFinalization(
                            projectId,
                            intentId,
                            inspecting,
                            timestamp,
                            'storage_missing',
                            'The stored media object is no longer available',
                            opened.metadata.size
                        )
                    }
                    const originalBytes = new Uint8Array(
                        await new Response(stored.stream).arrayBuffer()
                    )
                    const animated = imageIsAnimated(inspection, originalBytes)
                    if (animated) effectiveInspection = { ...inspection, isAnimated: true }
                    const stripped = await stripImageMetadata(originalBytes, inspection.format, {
                        animated,
                    })
                    if (stripped.parseBailed && inspecting.representation.byteSize === null) {
                        try {
                            options.onProcessingFailure?.({
                                projectId,
                                assetId: inspecting.asset.id,
                                source: 'media',
                                code: 'metadata_strip_skipped',
                                message:
                                    'Image metadata stripping was skipped because the file could not be parsed.',
                            })
                        } catch {
                            // Reporting a diagnostic problem must never break finalization.
                        }
                    }
                    if (stripped.changed) {
                        await mediaStore.put(
                            inspecting.representation.objectKey,
                            readableBytes(stripped.bytes),
                            {
                                contentType: inspection.contentType,
                                expectedSize: stripped.bytes.byteLength,
                                maxBytes: mediaStore.maxObjectBytes,
                            }
                        )
                        effectiveSize = stripped.bytes.byteLength
                        effectiveSha256 = createHash('sha256').update(stripped.bytes).digest('hex')
                        effectiveInspection = {
                            ...effectiveInspection,
                            width: stripped.width ?? inspection.width,
                            height: stripped.height ?? inspection.height,
                        }
                    }
                } catch (error) {
                    if (error instanceof MediaStoreError) throw error
                    try {
                        options.onProcessingFailure?.({
                            projectId,
                            assetId: inspecting.asset.id,
                            source: 'media',
                            code: 'metadata_strip_failed',
                            message: 'Image metadata stripping failed.',
                            error,
                        })
                    } catch {
                        // Reporting a diagnostic problem must never break finalization.
                    }
                    return failFinalization(
                        projectId,
                        intentId,
                        inspecting,
                        timestamp,
                        'metadata_strip_failed',
                        "This image's location data could not be removed",
                        opened.metadata.size
                    )
                }
            }

            if (inspection.family === 'video' && inspection.format === 'mp4') {
                let videoStripSkipped = false
                try {
                    await withMp4StripLock(async () => {
                        const stored = await mediaStore.open(inspecting.representation.objectKey, {
                            maxBytes: mediaStore.maxObjectBytes,
                        })
                        if (stored === null) {
                            throw new Error('The stored media object is no longer available')
                        }
                        let analysis: Awaited<ReturnType<typeof analyzeMp4Metadata>>
                        try {
                            analysis = await analyzeMp4Metadata(
                                stored.stream,
                                opened.metadata.size,
                                inspectionLimits.maxHeaderBytes
                            )
                        } catch {
                            // Analysis found no provable location metadata
                            // to remove (or could not parse): keep the
                            // original bytes byte-identical and report
                            // the skip instead of failing the upload.
                            videoStripSkipped = true
                            return
                        }
                        if (!analysis.changed) return
                        const reopened = await mediaStore.open(
                            inspecting.representation.objectKey,
                            { maxBytes: mediaStore.maxObjectBytes }
                        )
                        if (reopened === null) {
                            throw new Error('The stored media object is no longer available')
                        }
                        await mediaStore.put(
                            inspecting.representation.objectKey,
                            mp4MetadataStream(reopened.stream, analysis),
                            {
                                contentType: inspection.contentType,
                                expectedSize: analysis.finalSize,
                                maxBytes: mediaStore.maxObjectBytes,
                            }
                        )
                        const cleaned = await mediaStore.open(inspecting.representation.objectKey, {
                            maxBytes: mediaStore.maxObjectBytes,
                        })
                        if (cleaned === null) {
                            throw new Error('The stored media object is no longer available')
                        }
                        const rescanned = await scanObject(cleaned, inspectionLimits)
                        if (
                            rescanned.size !== analysis.finalSize ||
                            rescanned.video === null ||
                            rescanned.video.width !== inspection.width ||
                            rescanned.video.height !== inspection.height ||
                            rescanned.video.durationMs !== inspection.durationMs
                        ) {
                            throw new Error('MP4 metadata stripping changed the video')
                        }
                        effectiveSize = rescanned.size
                        effectiveSha256 = rescanned.sha256
                    })
                } catch (error) {
                    if (error instanceof MediaStoreError) throw error
                    try {
                        options.onProcessingFailure?.({
                            projectId,
                            assetId: inspecting.asset.id,
                            source: 'media',
                            code: 'metadata_strip_failed',
                            message: 'Video metadata stripping failed.',
                            error,
                        })
                    } catch {
                        // Reporting a diagnostic problem must never break finalization.
                    }
                    return failFinalization(
                        projectId,
                        intentId,
                        inspecting,
                        timestamp,
                        'metadata_strip_failed',
                        "This video's location data could not be removed",
                        opened.metadata.size
                    )
                }
                if (videoStripSkipped) {
                    try {
                        options.onProcessingFailure?.({
                            projectId,
                            assetId: inspecting.asset.id,
                            source: 'media',
                            code: 'metadata_strip_skipped',
                            message:
                                'Video metadata stripping was skipped because the file could not be parsed.',
                        })
                    } catch {
                        // Reporting a diagnostic problem must never break finalization.
                    }
                }
            }

            if (
                effectiveInspection.family === 'image' &&
                effectiveInspection.isAnimated !== true &&
                ['image/jpeg', 'image/png', 'image/webp'].includes(effectiveInspection.contentType)
            ) {
                await ensureImagePreviews(
                    projectId,
                    inspecting.asset.id,
                    inspecting.representation,
                    'inspecting',
                    timestamp
                )
            }

            await finalizeReadyTransaction.immediate({
                at: timestamp,
                projectId,
                reservation: inspecting,
                inspection: effectiveInspection,
                byteSize: effectiveSize,
                sha256: effectiveSha256,
            })
            const ready = await loadReservation(projectId, intentId)
            if (ready?.asset.state === 'ready' && inspection.family === 'video') {
                try {
                    options.onVideoReady?.(projectId, ready.asset.id)
                } catch {
                    console.error('[postdot-media] Poster wakeup failed')
                }
            }
            if (ready === null) return { kind: 'not_found' }
            return ready.asset.state === 'ready' && ready.representation.state === 'ready'
                ? { kind: 'ready', reservation: ready }
                : { kind: 'pending', reservation: ready }
        } catch (error) {
            if (error instanceof MediaStoreError && isPermanentMediaStoreFailure(error)) {
                try {
                    options.onProcessingFailure?.({
                        projectId,
                        assetId: inspecting.asset.id,
                        source: 'storage',
                        code: `media_${error.code}`,
                        message: 'Media storage failed to read an object.',
                        error,
                    })
                } catch {
                    // Reporting a diagnostic problem must never break finalization.
                }
                return failFinalization(
                    projectId,
                    intentId,
                    inspecting,
                    timestamp,
                    error.code,
                    publicMediaStoreFailureMessage(error),
                    opened.metadata.size
                )
            }
            throw error
        }
    }

    async function effectiveVideoRetentionMs(projectId: string): Promise<number> {
        const projectDays = await retention.getProjectRetentionDays(projectId)
        if (projectDays !== null) return projectDays * 86_400_000
        return (await mediaSettings.read()).temporaryVideoRetentionMs
    }

    async function temporaryVideoExpiry(projectId: string, assetId: string, retentionMs?: number) {
        const intervalMs = retentionMs ?? (await effectiveVideoRetentionMs(projectId))
        return retention.expiry(projectId, assetId, intervalMs, async postId => {
            const key = [projectId, assetId] as const
            for (const statement of [
                listSourceUsageStatement,
                listDraftUsageStatement,
                listTargetUsageStatement,
                listExecutionUsageStatement,
            ]) {
                if ((await statement.all(...key)).some(use => use.postId !== postId)) return true
            }
            return false
        })
    }

    async function trashTemporaryVideo(projectId: string, assetId: string, at: number) {
        await assetSection(assetId, () =>
            sql.transaction(async () => {
                const policy = await retention.get(projectId, assetId)
                const projectDays = await retention.getProjectRetentionDays(projectId)
                const isTemporary =
                    policy !== null ? policy.policy === 'temporary' : projectDays !== null
                if (
                    !isTemporary ||
                    (policy !== null && policy.trashedAt !== null) ||
                    (await loadAssetStatement.get(projectId, assetId))?.state !== 'ready'
                ) {
                    return
                }
                const intervalMs =
                    projectDays !== null
                        ? projectDays * 86_400_000
                        : (await mediaSettings.read()).temporaryVideoRetentionMs
                const expiry = await temporaryVideoExpiry(projectId, assetId, intervalMs)
                if (expiry === null || at < expiry) return
                await requestDeletionAssetStatement.run(at, projectId, assetId)
                await requestDeletionRepresentationsStatement.run(at, projectId, assetId)
                await expireAssetIntentsStatement.run(at, projectId, assetId)
                await retention.markTrashed(projectId, assetId, at)
            }, 'immediate')
        )
    }

    function purgeInternal(
        projectId: string,
        assetId: string,
        at: number,
        gracePeriodMs: number
    ): Promise<PurgeMediaAssetResult> {
        // Finish preview writes before physical deletion; a delayed put must not recreate a purged file.
        return assetSection(assetId, () => purgeExclusively(projectId, assetId, at, gracePeriodMs))
    }

    async function purgeExclusively(
        projectId: string,
        assetId: string,
        at: number,
        gracePeriodMs: number
    ): Promise<PurgeMediaAssetResult> {
        const cleanup = await sql.transaction<
            | {
                  kind: 'claimed'
                  media: MediaAssetReference
              }
            | PurgeMediaAssetResult
        >(async () => {
            if ((await activeBackupFenceStatement.get(at)) !== null) {
                return { kind: 'blocked', reason: 'backup_in_progress' }
            }
            const media = await readMedia(projectId, assetId)
            if (media === null) return { kind: 'not_found' }
            const purgeWasClaimed = media.asset.state === 'deleted'
            if (!purgeWasClaimed && media.asset.state !== 'deletion_requested') {
                return { kind: 'not_found' }
            }
            if (!purgeWasClaimed) {
                if (
                    media.asset.deletionRequestedAt === null ||
                    at <
                        safeAdd(
                            media.asset.deletionRequestedAt,
                            gracePeriodMs,
                            'deletion grace period'
                        )
                ) {
                    return { kind: 'blocked', reason: 'grace_period' }
                }
                const policy = await retention.get(projectId, assetId)
                if (policy && policy.trashedAt === media.asset.deletionRequestedAt) {
                    const expiry = await temporaryVideoExpiry(projectId, assetId)
                    if (
                        expiry === null
                            ? await hasMediaReference(sql, projectId, assetId)
                            : expiry > at
                    ) {
                        return { kind: 'blocked', reason: 'referenced' }
                    }
                } else if (await hasMediaReference(sql, projectId, assetId)) {
                    return { kind: 'blocked', reason: 'referenced' }
                }

                const claimed = await claimAssetPurgeStatement.run(at, projectId, assetId)
                if (claimed.changes !== 1) return { kind: 'not_found' }
            } else if (!media.representations.some(item => item.state === 'deletion_requested')) {
                return { kind: 'not_found' }
            }

            return { kind: 'claimed', media }
        }, 'immediate')
        if (cleanup.kind !== 'claimed') return cleanup

        const { media } = cleanup
        for (const representation of media.representations) {
            if (representation.state === 'deletion_requested') {
                await mediaStore.delete(representation.objectKey)
            }
        }
        await finalizeDeletedRepresentationsStatement.run(at, projectId, assetId)
        const deleted = await readMedia(projectId, assetId)
        return deleted === null ? { kind: 'not_found' } : { kind: 'deleted', media: deleted }
    }

    return {
        async listPendingVideoPreviews() {
            return await sql
                .statement<{ projectId: string; id: string }, []>(`
                select a.project_id as projectId, a.id from media_assets a
                where a.state = 'ready' and a.archived_at is null
                and exists (select 1 from media_representations r where r.asset_id = a.id
                    and r.kind = 'original' and r.state = 'ready' and r.family = 'video')
                and not exists (select 1 from media_representations r where r.asset_id = a.id
                    and r.processor_id = 'postdot-video-poster' and r.processor_version = '1' and r.state = 'failed')
                and (select count(distinct ${jsonExtractTextSql(sql.dialect, 'r.recipe_json', ['variant'])}) from media_representations r
                    where r.asset_id = a.id and r.processor_id = 'postdot-image-preview'
                    and r.processor_version = '1' and r.state = 'ready') < 2
            `)
                .all()
        },
        async generateVideoPreviews(projectId: string, assetId: string) {
            const asset = await readMedia(projectId, assetId)
            const source = asset?.representations.find(
                item =>
                    item.kind === 'original' && item.state === 'ready' && item.family === 'video'
            )
            if (!source || asset?.asset.state !== 'ready' || asset.asset.archivedAt !== null)
                return false
            return ensureImagePreviews(
                projectId,
                assetId,
                source,
                'ready',
                requireTimestamp(now(), 'now')
            )
        },
        /** Offline maintenance only; the caller must hold the database runtime lock. */
        async generateMissingImagePreviews(
            options: { readonly projectId?: string; readonly dryRun?: boolean } = {}
        ) {
            const report = { eligible: 0, generated: 0, alreadyReady: 0, failed: 0 }
            const rows = await sql
                .statement<{ id: string; projectId: string }, [string | null]>(`
                select media_assets.id, media_assets.project_id as projectId from media_assets
                where media_assets.state = 'ready' and media_assets.archived_at is null
                  and (cast(?1 as text) is null or media_assets.project_id = ?1)
                  and exists (select 1 from media_representations r
                    where r.project_id = media_assets.project_id and r.asset_id = media_assets.id
                      and r.kind = 'original' and r.state = 'ready' and coalesce(r.is_animated, 0) = 0
                      and r.detected_content_type in ('image/jpeg', 'image/png', 'image/webp'))
                order by media_assets.id`)
                .all(options.projectId ?? null)
            for (const row of rows) {
                const asset = (await readMedia(row.projectId, row.id))!
                const source = asset.representations.find(
                    item => item.kind === 'original' && item.state === 'ready'
                )!
                report.eligible++
                if ((await missingImagePreviews(asset)).length === 0) {
                    report.alreadyReady++
                    continue
                }
                if (options.dryRun) continue
                if (
                    await ensureImagePreviews(
                        row.projectId,
                        row.id,
                        source,
                        'ready',
                        requireTimestamp(now(), 'now')
                    )
                )
                    report.generated++
                else report.failed++
            }
            return report
        },

        async getUploadPolicy(
            projectId: string,
            subjectId: string
        ): Promise<MediaUploadPolicy | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
            if (!(await hasProjectAccess(normalizedProjectId, normalizedSubjectId))) return null
            const { maxSourceBytes } = await mediaSettings.read()

            return {
                allowedContentTypes: [...defaultMediaUploadContentTypes],
                maxFileSize: Math.min(
                    mediaStore.maxObjectBytes,
                    maxSourceBytes ?? mediaStore.maxObjectBytes
                ),
            }
        },

        async reserveUpload(
            input: ReserveMediaUploadInput
        ): Promise<MediaUploadReservation | null> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const actor = await loadProjectActorStatement.get(projectId, subjectId)
            if (actor === null) return null

            const createdAt = requireTimestamp(now(), 'now')
            return reserveTransaction.immediate({
                projectId,
                actorId: actor.id,
                originalFilename: normalizeFilename(input.originalFilename),
                defaultAccessibilityText: normalizeOptionalText(
                    input.defaultAccessibilityText,
                    'defaultAccessibilityText'
                ),
                editorState: normalizeEditorState(input.editorState),
                expectedSize: normalizeExpectedSize(input.expectedSize, mediaStore.maxObjectBytes),
                contentType: normalizeOptionalContentType(input.contentType),
                generation: input.generation ?? null,
                createdAt,
                expiresAt: safeAdd(createdAt, uploadIntentTtlMs, 'upload intent expiry'),
            })
        },

        async upload(input: UploadMediaInput): Promise<MediaUploadResult> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const intentId = requireNonBlank(input.intentId, 'intentId')
            if (!(await hasProjectAccess(projectId, subjectId))) return { kind: 'not_found' }

            const reservation = await loadReservation(projectId, intentId)
            if (reservation === null) return { kind: 'not_found' }
            if (reservation.intent.state === 'consumed') {
                return { kind: 'already_complete', reservation }
            }
            if (reservation.intent.state === 'expired' || reservation.intent.state === 'failed') {
                return { kind: 'expired' }
            }
            // The first response may have been lost. Let the client finalize the stored bytes.
            if (reservation.intent.state === 'uploaded') {
                return requireTimestamp(now(), 'now') >= reservation.intent.expiresAt
                    ? { kind: 'expired' }
                    : { kind: 'uploaded', reservation }
            }
            if (reservation.intent.state !== 'pending') return { kind: 'busy' }

            const timestamp = requireTimestamp(now(), 'now')
            if (timestamp >= reservation.intent.expiresAt) {
                await expireReservation(projectId, intentId, reservation, timestamp)
                return { kind: 'expired' }
            }
            if (
                (await markIntentUploadingStatement.run(timestamp, projectId, intentId)).changes ===
                0
            ) {
                return { kind: 'busy' }
            }

            let storedByteSize: number | null
            try {
                storedByteSize = await writeUploadSource(projectId, reservation, input.source)
            } catch (error) {
                let removed = false
                try {
                    await mediaStore.delete(reservation.representation.objectKey)
                    removed = true
                } catch {
                    // Reconciliation will revisit an uploading intent whose object could not be removed.
                }
                if (removed && isPermanentMediaStoreFailure(error)) {
                    await failUploadTransaction.immediate({
                        at: requireTimestamp(now(), 'now'),
                        projectId,
                        reservation,
                        code: normalizeFailureCode(
                            error instanceof MediaStoreError ? error.code : 'upload_failed'
                        ),
                        message: publicMediaStoreFailureMessage(error),
                        storedByteSize: 0,
                    })
                } else if (removed) {
                    await resetUploadingTransaction.immediate({
                        at: requireTimestamp(now(), 'now'),
                        projectId,
                        reservation,
                    })
                }
                if (
                    error instanceof MediaStoreError &&
                    error.code === 'write_limit_exceeded' &&
                    reservation.intent.maxBytes < mediaStore.maxObjectBytes
                ) {
                    throw new MediaSourceCapacityError()
                }
                throw error
            }

            if (storedByteSize === null) {
                // The bytes were refused before they reached storage. The
                // recorded failure is the verdict, and finalization reports it
                // with the same code and message as any other failed upload.
                const refused = await loadReservation(projectId, intentId)
                return refused === null
                    ? { kind: 'not_found' }
                    : { kind: 'uploaded', reservation: refused }
            }

            const uploadedAt = requireTimestamp(now(), 'now')
            if (
                !(await markUploadedTransaction.immediate({
                    at: uploadedAt,
                    projectId,
                    reservation,
                    storedByteSize,
                }))
            ) {
                await mediaStore.delete(reservation.representation.objectKey)
                return { kind: 'expired' }
            }
            const uploaded = await loadReservation(projectId, intentId)
            return uploaded === null
                ? { kind: 'not_found' }
                : { kind: 'uploaded', reservation: uploaded }
        },

        async finalizeUpload(input: FinalizeMediaUploadInput): Promise<FinalizeMediaUploadResult> {
            const projectId = requireNonBlank(input.projectId, 'projectId')
            const subjectId = requireNonBlank(input.subjectId, 'subjectId')
            const intentId = requireNonBlank(input.intentId, 'intentId')
            if (!(await hasProjectAccess(projectId, subjectId))) return { kind: 'not_found' }
            const reservation = await loadReservation(projectId, intentId)
            return reservation === null
                ? { kind: 'not_found' }
                : inspectAndFinalize(projectId, intentId, reservation)
        },

        async getAsset(
            projectId: string,
            assetId: string,
            subjectId: string
        ): Promise<MediaAssetReference | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                if (
                    !(await hasProjectAccess(
                        normalizedProjectId,
                        requireNonBlank(subjectId, 'subjectId')
                    ))
                ) {
                    return null
                }
                const media = await readMedia(
                    normalizedProjectId,
                    requireNonBlank(assetId, 'assetId')
                )
                return media === null || media.asset.archivedAt !== null ? null : media
            }, 'deferred')
        },

        async getAssetUsage(
            projectId: string,
            assetId: string,
            subjectId: string
        ): Promise<MediaAssetUsageSummary | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(projectId, 'projectId')
                const normalizedSubjectId = requireNonBlank(subjectId, 'subjectId')
                const normalizedAssetId = requireNonBlank(assetId, 'assetId')
                if (!(await hasProjectAccess(normalizedProjectId, normalizedSubjectId))) return null

                const media = await readMedia(normalizedProjectId, normalizedAssetId)
                if (media === null || media.asset.archivedAt !== null) return null

                const usageRows = [
                    ...(await listSourceUsageStatement.all(normalizedProjectId, normalizedAssetId)),
                    ...(await listDraftUsageStatement.all(normalizedProjectId, normalizedAssetId)),
                    ...(await listTargetUsageStatement.all(normalizedProjectId, normalizedAssetId)),
                    ...(await listExecutionUsageStatement.all(
                        normalizedProjectId,
                        normalizedAssetId
                    )),
                ]
                const auditEvents =
                    (await countAuditUsageStatement.get(normalizedProjectId, normalizedAssetId))
                        ?.count ?? 0

                return {
                    ...buildMediaAssetUsage(normalizedAssetId, usageRows, auditEvents),
                    designs: await listDesignUsageStatement.all(
                        normalizedProjectId,
                        normalizedAssetId
                    ),
                }
            }, 'deferred')
        },

        async openAssetContent(
            projectId: string,
            assetId: string,
            subjectId: string,
            range?: { readonly start: number; readonly end: number },
            variant?: ImagePreviewVariant
        ): Promise<MediaAssetContent | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            if (
                !(await hasProjectAccess(
                    normalizedProjectId,
                    requireNonBlank(subjectId, 'subjectId')
                ))
            ) {
                return null
            }
            const media = await readMedia(normalizedProjectId, requireNonBlank(assetId, 'assetId'))
            if (media === null || !['ready', 'deletion_requested'].includes(media.asset.state)) {
                return null
            }

            const preview =
                variant === undefined
                    ? undefined
                    : media.representations.find(
                          candidate =>
                              candidate.kind === 'derived' &&
                              candidate.processorId === imagePreviewProcessor &&
                              candidate.processorVersion === imagePreviewVersion &&
                              ['ready', 'deletion_requested'].includes(candidate.state) &&
                              candidate.recipeJson !== null &&
                              JSON.parse(candidate.recipeJson).variant === variant
                      )
            const representation =
                preview ??
                media.representations.find(
                    candidate =>
                        candidate.kind === 'original' &&
                        ['ready', 'deletion_requested'].includes(candidate.state)
                )
            return representation === undefined
                ? null
                : openRepresentationContent(media, representation.id, range)
        },

        async openRepresentationContent(
            projectId: string,
            assetId: string,
            representationId: string,
            range?: { readonly start: number; readonly end: number }
        ): Promise<MediaAssetContent | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedAssetId = requireNonBlank(assetId, 'assetId')
            const normalizedRepresentationId = requireNonBlank(representationId, 'representationId')
            const media = await readMedia(normalizedProjectId, normalizedAssetId)
            if (media === null || !['ready', 'deletion_requested'].includes(media.asset.state)) {
                return null
            }
            const representation = media.representations.find(
                candidate =>
                    candidate.id === normalizedRepresentationId &&
                    ['ready', 'deletion_requested'].includes(candidate.state)
            )
            return representation === undefined
                ? null
                : openRepresentationContent(media, representation.id, range)
        },

        async openPublicRepresentationContent(
            projectId: string,
            assetId: string,
            representationId: string
        ): Promise<MediaAssetContent | null> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedAssetId = requireNonBlank(assetId, 'assetId')
            const normalizedRepresentationId = requireNonBlank(representationId, 'representationId')
            const media = await readMedia(normalizedProjectId, normalizedAssetId)
            if (media === null || !['ready', 'deletion_requested'].includes(media.asset.state)) {
                return null
            }

            const representation = media.representations.find(
                candidate =>
                    candidate.id === normalizedRepresentationId &&
                    ['ready', 'deletion_requested'].includes(candidate.state)
            )
            return representation === undefined
                ? null
                : openRepresentationContent(media, representation.id)
        },

        async listAssetsPage(input: ListMediaAssetsInput): Promise<MediaAssetListPage | null> {
            return database.sql.transaction(async () => {
                const normalizedProjectId = requireNonBlank(input.projectId, 'projectId')
                if (
                    !(await hasProjectAccess(
                        normalizedProjectId,
                        requireNonBlank(input.subjectId, 'subjectId')
                    ))
                ) {
                    return null
                }

                const limit = input.limit ?? DEFAULT_MEDIA_LIST_LIMIT
                if (!Number.isSafeInteger(limit) || limit < 1 || limit > MAX_MEDIA_LIST_LIMIT) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        `media list limit must be between 1 and ${MAX_MEDIA_LIST_LIMIT}`
                    )
                }

                const search = normalizeMediaSearch(input.search)
                const searchPattern = search === null ? null : `%${escapeLikePattern(search)}%`
                const timestamp = requireTimestamp(now(), 'now')
                const trashCutoff = timestamp - deletionGracePeriodMs
                const trashCount =
                    (await countTrashAssetsStatement.get(normalizedProjectId, trashCutoff, null))
                        ?.total ?? 0
                const view = input.view ?? 'library'

                if (view === 'trash') {
                    const cursor = parseMediaAssetCursor(input.cursor, 'newest')
                    const total =
                        search === null
                            ? trashCount
                            : ((
                                  await countTrashAssetsStatement.get(
                                      normalizedProjectId,
                                      trashCutoff,
                                      searchPattern
                                  )
                              )?.total ?? 0)
                    const rows = await listTrashAssetsStatement.all(
                        normalizedProjectId,
                        trashCutoff,
                        searchPattern,
                        cursor === null ? null : (cursor.key as number),
                        cursor?.id ?? null,
                        limit + 1
                    )
                    const hasMore = rows.length > limit
                    const pageRows = rows.slice(0, limit)
                    const representationsByAsset = await listRepresentationsByAsset(
                        normalizedProjectId,
                        pageRows.map(asset => asset.id)
                    )
                    const pageData = pageRows.map(asset => ({
                        asset,
                        representations: representationsByAsset.get(asset.id) ?? [],
                    }))
                    const items = pageData.map(({ asset, representations }) => ({
                        asset: toMediaAsset(asset),
                        representations: representations.map(toMediaRepresentation),
                    }))
                    const restorableAssetIds = pageData
                        .filter(({ asset, representations }) =>
                            hasRestorableMediaSnapshot(asset, representations)
                        )
                        .map(({ asset }) => asset.id)
                    const last = hasMore ? items.at(-1) : undefined
                    return {
                        items,
                        restorableAssetIds,
                        total,
                        trashCount,
                        retentionMs: deletionGracePeriodMs,
                        nextCursor:
                            last === undefined
                                ? null
                                : encodeMediaAssetCursor({
                                      sort: 'newest',
                                      key: last.asset.deletionRequestedAt!,
                                      id: last.asset.id,
                                  }),
                    }
                }

                const sort = normalizeMediaListSort(input.sort)
                const family = normalizeMediaFamilyFilter(input.family)
                const date = normalizeMediaDateFilter(input.date)
                const cursor = parseMediaAssetCursor(input.cursor, sort)
                const createdAfter = mediaDateFilterSince(date, timestamp)
                const cursorKey = cursor?.key ?? null
                const totalRow = await countAssetsStatement.get(
                    normalizedProjectId,
                    searchPattern,
                    family,
                    createdAfter
                )
                const total = totalRow?.total ?? 0
                const rows = await listAssetsStatements[sort].all(
                    normalizedProjectId,
                    searchPattern,
                    family,
                    createdAfter,
                    cursorKey,
                    cursor?.id ?? null,
                    limit + 1
                )
                const hasMore = rows.length > limit
                const pageRows = rows.slice(0, limit)
                const representationsByAsset = await listRepresentationsByAsset(
                    normalizedProjectId,
                    pageRows.map(asset => asset.id)
                )
                const items = pageRows.map(asset => ({
                    asset: toMediaAsset(asset),
                    representations: (representationsByAsset.get(asset.id) ?? []).map(
                        toMediaRepresentation
                    ),
                }))
                const last = hasMore ? items.at(-1) : undefined

                return {
                    items,
                    restorableAssetIds: [],
                    total,
                    trashCount,
                    retentionMs: deletionGracePeriodMs,
                    nextCursor:
                        last === undefined
                            ? null
                            : encodeMediaAssetCursor({
                                  sort,
                                  key: mediaAssetSortKey(last, sort),
                                  id: last.asset.id,
                              }),
                }
            }, 'deferred')
        },

        async requestDeletion(
            projectId: string,
            assetId: string,
            subjectId: string
        ): Promise<RequestMediaDeletionResult> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedAssetId = requireNonBlank(assetId, 'assetId')
            if (
                !(await hasProjectAccess(
                    normalizedProjectId,
                    requireNonBlank(subjectId, 'subjectId')
                ))
            ) {
                return { kind: 'not_found' }
            }
            return sql.transaction(async () => {
                const media = await readMedia(normalizedProjectId, normalizedAssetId)
                if (media === null) return { kind: 'not_found' }
                if (media.asset.state === 'deletion_requested') {
                    return { kind: 'already_requested', media }
                }
                if (media.asset.state === 'deleted') return { kind: 'not_found' }
                if (await hasMediaReference(sql, normalizedProjectId, normalizedAssetId)) {
                    return { kind: 'blocked', reason: 'referenced' }
                }
                assertMediaAssetTransition(media.asset.state, 'deletion_requested')
                for (const representation of media.representations) {
                    assertMediaRepresentationTransition(representation.state, 'deletion_requested')
                }
                const at = requireTimestamp(now(), 'now')
                await requestDeletionAssetStatement.run(at, normalizedProjectId, normalizedAssetId)
                await requestDeletionRepresentationsStatement.run(
                    at,
                    normalizedProjectId,
                    normalizedAssetId
                )
                await expireAssetIntentsStatement.run(at, normalizedProjectId, normalizedAssetId)
                const requested = await readMedia(normalizedProjectId, normalizedAssetId)
                return requested === null
                    ? { kind: 'not_found' }
                    : { kind: 'requested', media: requested }
            }, 'immediate')
        },

        async restoreDeletion(
            projectId: string,
            assetId: string,
            subjectId: string,
            at?: number
        ): Promise<RestoreMediaDeletionResult> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedAssetId = requireNonBlank(assetId, 'assetId')
            if (
                !(await hasProjectAccess(
                    normalizedProjectId,
                    requireNonBlank(subjectId, 'subjectId')
                ))
            ) {
                return { kind: 'not_found' }
            }
            return restoreDeletionTransaction.immediate({
                at: requireTimestamp(at ?? now(), 'at'),
                projectId: normalizedProjectId,
                assetId: normalizedAssetId,
            })
        },

        async purgeAsset(
            projectId: string,
            assetId: string,
            subjectId: string,
            at?: number,
            gracePeriodMs = deletionGracePeriodMs
        ): Promise<PurgeMediaAssetResult> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedAssetId = requireNonBlank(assetId, 'assetId')
            if (
                !(await hasProjectAccess(
                    normalizedProjectId,
                    requireNonBlank(subjectId, 'subjectId')
                ))
            ) {
                return { kind: 'not_found' }
            }
            validateDuration(gracePeriodMs, 'gracePeriodMs', true)
            return purgeInternal(
                normalizedProjectId,
                normalizedAssetId,
                requireTimestamp(at ?? now(), 'at'),
                gracePeriodMs
            )
        },

        async permanentlyDeleteAsset(
            projectId: string,
            assetId: string,
            subjectId: string,
            at?: number
        ): Promise<PurgeMediaAssetResult> {
            const normalizedProjectId = requireNonBlank(projectId, 'projectId')
            const normalizedAssetId = requireNonBlank(assetId, 'assetId')
            if (
                !(await hasProjectAccess(
                    normalizedProjectId,
                    requireNonBlank(subjectId, 'subjectId')
                ))
            ) {
                return { kind: 'not_found' }
            }
            try {
                return await purgeInternal(
                    normalizedProjectId,
                    normalizedAssetId,
                    requireTimestamp(at ?? now(), 'at'),
                    0
                )
            } catch (error) {
                const claimed = await readMedia(normalizedProjectId, normalizedAssetId)
                if (claimed?.asset.state === 'deleted') {
                    return { kind: 'cleanup_pending', media: claimed }
                }
                throw error
            }
        },

        readMediaSettings: () => mediaSettings.read(),
        writeMediaSettings: (input: InstallationMediaSettingsWrite) => mediaSettings.write(input),

        async getProjectVideoRetention(projectId: string, subjectId: string) {
            return sql.transaction(async () => {
                if (!(await hasProjectAccess(projectId, subjectId))) return null
                const videoRetentionDays = await retention.getProjectRetentionDays(projectId)
                const { temporaryVideoRetentionMs } = await mediaSettings.read()
                return {
                    videoRetentionDays,
                    defaultRetentionDays: Math.max(
                        1,
                        Math.round(temporaryVideoRetentionMs / 86_400_000)
                    ),
                }
            }, 'deferred')
        },

        async setProjectVideoRetention(
            projectId: string,
            subjectId: string,
            videoRetentionDays: number | null
        ) {
            return sql.transaction(async () => {
                if (!(await hasProjectAccess(projectId, subjectId))) return null
                const saved = await retention.setProjectRetentionDays(projectId, videoRetentionDays)
                const { temporaryVideoRetentionMs } = await mediaSettings.read()
                return {
                    videoRetentionDays: saved,
                    defaultRetentionDays: Math.max(
                        1,
                        Math.round(temporaryVideoRetentionMs / 86_400_000)
                    ),
                }
            }, 'immediate')
        },

        async getVideoRetention(projectId: string, assetId: string, subjectId: string) {
            return sql.transaction(async () => {
                if (!(await hasProjectAccess(projectId, subjectId))) return null
                const media = await readMedia(projectId, assetId)
                if (
                    !media ||
                    !['ready', 'deletion_requested'].includes(media.asset.state) ||
                    !media.representations.some(
                        item => item.kind === 'original' && item.family === 'video'
                    )
                )
                    return null
                const policy = await retention.get(projectId, assetId)
                const projectDays = await retention.getProjectRetentionDays(projectId)
                const temporary =
                    policy !== null ? policy.policy === 'temporary' : projectDays !== null
                const retentionMs =
                    projectDays !== null
                        ? projectDays * 86_400_000
                        : (await mediaSettings.read()).temporaryVideoRetentionMs
                return {
                    temporary,
                    retentionMs,
                    expiresAt: temporary
                        ? await temporaryVideoExpiry(projectId, assetId, retentionMs)
                        : null,
                }
            }, 'deferred')
        },

        async setVideoRetention(
            projectId: string,
            assetId: string,
            subjectId: string,
            temporary: boolean
        ) {
            return sql.transaction(async () => {
                if (!(await hasProjectAccess(projectId, subjectId))) return null
                const media = await readMedia(projectId, assetId)
                if (
                    !media ||
                    media.asset.state !== 'ready' ||
                    !media.representations.some(
                        item =>
                            item.kind === 'original' &&
                            item.state === 'ready' &&
                            item.family === 'video'
                    )
                )
                    return null
                if (temporary) await retention.enable(projectId, assetId)
                else await retention.keep(projectId, assetId)
                const projectDays = await retention.getProjectRetentionDays(projectId)
                const retentionMs =
                    projectDays !== null
                        ? projectDays * 86_400_000
                        : (await mediaSettings.read()).temporaryVideoRetentionMs
                return {
                    temporary,
                    retentionMs,
                    expiresAt: temporary
                        ? await temporaryVideoExpiry(projectId, assetId, retentionMs)
                        : null,
                }
            }, 'immediate')
        },

        async reconcile(at?: number): Promise<ReconcileMediaResult> {
            const timestamp = requireTimestamp(at ?? now(), 'at')
            let expiredUploads = 0
            let missingObjects = 0
            let deletedAssets = 0

            for (const intent of await listExpiredIntentsStatement.all(timestamp)) {
                const reservation = await loadReservation(intent.projectId, intent.id)
                if (reservation === null) continue
                await mediaStore.delete(intent.objectKey)
                await expireTransaction.immediate({
                    at: timestamp,
                    projectId: intent.projectId,
                    reservation,
                })
                expiredUploads += 1
            }

            for (const representation of await listMissingRepresentationsStatement.all()) {
                if ((await mediaStore.stat(representation.objectKey)) !== null) continue
                await markMissingTransaction.immediate({ at: timestamp, representation })
                missingObjects += 1
            }

            for (const { projectId, assetId } of await retention.listCandidates()) {
                await trashTemporaryVideo(projectId, assetId, timestamp)
            }

            const deletionCutoff = timestamp - deletionGracePeriodMs
            if (deletionCutoff >= 0) {
                for (const asset of await listDeletionCandidatesStatement.all(deletionCutoff)) {
                    const result = await purgeInternal(
                        asset.projectId,
                        asset.id,
                        timestamp,
                        deletionGracePeriodMs
                    )
                    if (result.kind === 'deleted') deletedAssets += 1
                }
            }

            return { expiredUploads, missingObjects, deletedAssets }
        },
    }
}

export type MediaAssetStore = ReturnType<typeof createMediaAssetStore>

function readableBytes(bytes: Uint8Array): ReadableStream<Uint8Array> {
    return new ReadableStream({
        start(controller) {
            controller.enqueue(bytes)
            controller.close()
        },
    })
}

interface UploadSource {
    /** The bytes read ahead, which are enough to identify the format. */
    readonly head: Uint8Array
    /** Every byte of the upload as one buffer, under the byte limit. */
    readonly readAll: (maxBytes: number, key: string) => Promise<Uint8Array>
    /** The whole upload as a stream, with the head replayed first. */
    readonly replay: () => ReadableStream<Uint8Array>
}

/**
 * Reads the head of an upload before anything reaches storage, so the format
 * is known ahead of the first write. The rest of the stream stays untouched:
 * a caller that leaves the bytes as they are hands the store a stream that
 * replays the head and then continues with the live source.
 */
async function readUploadSource(
    source: ReadableStream<Uint8Array>,
    headBytes: number
): Promise<UploadSource> {
    if (source === null || typeof source?.getReader !== 'function') {
        throw new MediaStoreError('invalid_source', 'Media object source must be a readable stream')
    }
    const reader = source.getReader()
    const chunks: Uint8Array[] = []
    let size = 0
    let exhausted = false
    try {
        while (size < headBytes) {
            const result = await reader.read()
            if (result.done) {
                exhausted = true
                break
            }
            if (!(result.value instanceof Uint8Array)) {
                throw new MediaStoreError(
                    'invalid_source',
                    'Media object source must yield Uint8Array chunks'
                )
            }
            chunks.push(result.value)
            size += result.value.byteLength
        }
    } catch (error) {
        reader.releaseLock()
        throw error
    }
    if (exhausted) reader.releaseLock()

    const head = concatChunks(chunks)
    const live = exhausted ? null : reader
    return {
        head,
        async readAll(maxBytes, key) {
            const all = [...chunks]
            let total = size
            if (total > maxBytes) {
                throw new MediaStoreError(
                    'write_limit_exceeded',
                    `Media object exceeds the ${maxBytes}-byte write limit`,
                    { key }
                )
            }
            try {
                while (live !== null) {
                    const result = await live.read()
                    if (result.done) break
                    if (!(result.value instanceof Uint8Array)) {
                        throw new MediaStoreError(
                            'invalid_source',
                            'Media object source must yield Uint8Array chunks'
                        )
                    }
                    total += result.value.byteLength
                    if (total > maxBytes) {
                        throw new MediaStoreError(
                            'write_limit_exceeded',
                            `Media object exceeds the ${maxBytes}-byte write limit`,
                            { key }
                        )
                    }
                    all.push(result.value)
                }
            } finally {
                if (live !== null) live.releaseLock()
            }
            return concatChunks(all)
        },
        replay() {
            let index = 0
            return new ReadableStream<Uint8Array>({
                async pull(controller) {
                    if (index < chunks.length) {
                        controller.enqueue(chunks[index]!)
                        index += 1
                        return
                    }
                    if (live === null) {
                        controller.close()
                        return
                    }
                    try {
                        const result = await live.read()
                        if (result.done) {
                            live.releaseLock()
                            controller.close()
                            return
                        }
                        controller.enqueue(result.value)
                    } catch (error) {
                        live.releaseLock()
                        controller.error(error)
                    }
                },
                async cancel(reason) {
                    if (live === null) return
                    try {
                        await live.cancel(reason)
                    } finally {
                        live.releaseLock()
                    }
                },
            })
        },
    }
}

function concatChunks(chunks: readonly Uint8Array[]): Uint8Array {
    if (chunks.length === 1) return chunks[0]!
    const total = chunks.reduce((sum, chunk) => sum + chunk.byteLength, 0)
    const out = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        out.set(chunk, offset)
        offset += chunk.byteLength
    }
    return out
}

async function scanObject(
    object: { readonly metadata: MediaObjectMetadata; readonly stream: ReadableStream<Uint8Array> },
    limits: MediaInspectionLimits
): Promise<{
    readonly size: number
    readonly sha256: string
    readonly header: Uint8Array
    readonly video: MediaInspection | null
}> {
    const { createMp4Inspection } = await import('./mp4-inspection')
    const reader = object.stream.getReader()
    const hash = createHash('sha256')
    const header = new Uint8Array(Math.min(limits.maxHeaderBytes, object.metadata.size))
    const video = createMp4Inspection(object.metadata.size, limits)
    let headerSize = 0
    let size = 0

    try {
        while (true) {
            const result = await reader.read()
            if (result.done) break
            if (!(result.value instanceof Uint8Array)) {
                throw new MediaStoreError('invalid_source', 'Media storage yielded invalid bytes')
            }
            size += result.value.byteLength
            hash.update(result.value)
            video.push(result.value)
            if (headerSize < header.byteLength) {
                const amount = Math.min(header.byteLength - headerSize, result.value.byteLength)
                header.set(result.value.subarray(0, amount), headerSize)
                headerSize += amount
            }
        }
    } catch (error) {
        try {
            await reader.cancel(error)
        } catch {
            // Preserve the verification failure.
        }
        throw error
    } finally {
        reader.releaseLock()
    }

    return {
        size,
        sha256: hash.digest('hex'),
        header: header.subarray(0, headerSize),
        video: video.finish(),
    }
}

interface MediaAssetCursor {
    readonly sort: MediaAssetListSort
    readonly key: string | number
    readonly id: string
}

const mediaAssetCursorPrefix = 'media-v2:'
const legacyMediaAssetCursorPrefix = 'media-v1:'

function encodeMediaAssetCursor(cursor: MediaAssetCursor): string {
    return `${mediaAssetCursorPrefix}${encodeURIComponent(JSON.stringify(cursor))}`
}

function parseMediaAssetCursor(
    cursor: string | null | undefined,
    expectedSort: MediaAssetListSort
): MediaAssetCursor | null {
    if (cursor === null || cursor === undefined) return null

    if (cursor.startsWith(legacyMediaAssetCursorPrefix)) {
        if (expectedSort !== 'newest') throw invalidMediaCursor()
        const separator = cursor.indexOf(':', legacyMediaAssetCursorPrefix.length)
        if (separator < 0) throw invalidMediaCursor()

        const createdAt = Number(cursor.slice(legacyMediaAssetCursorPrefix.length, separator))
        let id: string
        try {
            id = decodeURIComponent(cursor.slice(separator + 1))
        } catch {
            throw invalidMediaCursor()
        }

        if (
            !Number.isSafeInteger(createdAt) ||
            createdAt < 0 ||
            id.length === 0 ||
            `${legacyMediaAssetCursorPrefix}${createdAt}:${encodeURIComponent(id)}` !== cursor
        ) {
            throw invalidMediaCursor()
        }
        return { sort: 'newest', key: createdAt, id }
    }

    if (!cursor.startsWith(mediaAssetCursorPrefix)) throw invalidMediaCursor()

    let parsed: unknown
    try {
        parsed = JSON.parse(decodeURIComponent(cursor.slice(mediaAssetCursorPrefix.length)))
    } catch {
        throw invalidMediaCursor()
    }

    if (!isMediaAssetCursor(parsed) || parsed.sort !== expectedSort) {
        throw invalidMediaCursor()
    }
    if (encodeMediaAssetCursor(parsed) !== cursor) throw invalidMediaCursor()
    return parsed
}

function isMediaAssetCursor(value: unknown): value is MediaAssetCursor {
    if (typeof value !== 'object' || value === null) return false
    if (!('sort' in value) || !('key' in value) || !('id' in value)) return false

    const candidate = value as { sort: unknown; key: unknown; id: unknown }
    if (
        typeof candidate.sort !== 'string' ||
        !(mediaAssetListSorts as readonly string[]).includes(candidate.sort) ||
        typeof candidate.id !== 'string' ||
        candidate.id.length === 0
    ) {
        return false
    }

    const numericKeySorts: readonly MediaAssetListSort[] = [
        'newest',
        'oldest',
        'largest',
        'smallest',
    ]
    if (numericKeySorts.includes(candidate.sort as MediaAssetListSort)) {
        return typeof candidate.key === 'number' && Number.isSafeInteger(candidate.key)
    }
    return typeof candidate.key === 'string' && candidate.key.length > 0
}

function invalidMediaCursor(): DomainInvariantError {
    return new DomainInvariantError('invalid_input', 'media cursor is invalid')
}

function normalizeMediaListSort(value: MediaAssetListSort | null | undefined): MediaAssetListSort {
    const candidate = value ?? 'newest'
    if (!(mediaAssetListSorts as readonly string[]).includes(candidate)) {
        throw new DomainInvariantError('invalid_input', 'media sort is invalid')
    }
    return candidate
}

function normalizeMediaFamilyFilter(
    value: MediaAssetFamilyFilter | null | undefined
): MediaFamily | null {
    if (value === null || value === undefined || value === 'all') return null
    if (!(mediaFamilies as readonly string[]).includes(value)) {
        throw new DomainInvariantError('invalid_input', 'media family filter is invalid')
    }
    return value
}

function normalizeMediaDateFilter(
    value: MediaAssetDateFilter | null | undefined
): MediaAssetDateFilter {
    const candidate = value ?? 'all'
    if (!(mediaAssetDateFilters as readonly string[]).includes(candidate)) {
        throw new DomainInvariantError('invalid_input', 'media date filter is invalid')
    }
    return candidate
}

function mediaDateFilterSince(filter: MediaAssetDateFilter, currentTime: number): number | null {
    if (filter === 'all') return null
    const duration = {
        last_24_hours: 24 * 60 * 60 * 1_000,
        last_7_days: 7 * 24 * 60 * 60 * 1_000,
        last_30_days: 30 * 24 * 60 * 60 * 1_000,
    }[filter]
    return currentTime - duration
}

function mediaAssetSortKey(asset: MediaAssetReference, sort: MediaAssetListSort): string | number {
    switch (sort) {
        case 'newest':
        case 'oldest':
            return asset.asset.createdAt
        case 'name_asc':
        case 'name_desc':
            return asset.asset.originalFilename.toLowerCase()
        case 'largest':
        case 'smallest':
            return (
                asset.representations.find(representation => representation.kind === 'original')
                    ?.byteSize ?? -1
            )
    }
}

function normalizeMediaSearch(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    const normalized = value.trim()
    if (normalized.length === 0) return null
    if (normalized.length > MAX_MEDIA_SEARCH_LENGTH) {
        throw new DomainInvariantError(
            'invalid_input',
            `media search must not exceed ${MAX_MEDIA_SEARCH_LENGTH} characters`
        )
    }
    return normalized
}

function escapeLikePattern(value: string): string {
    return value.replaceAll('\\', '\\\\').replaceAll('%', '\\%').replaceAll('_', '\\_')
}

function buildReservation(
    asset: MediaAssetRow,
    representation: MediaRepresentationRow,
    intent: MediaUploadIntentRow,
    maxObjectBytes: number
): MediaUploadReservation {
    return {
        asset: toMediaAsset(asset),
        representation: toMediaRepresentation(representation),
        intent: toMediaUploadIntent(intent),
        upload: {
            storeId: representation.storeId,
            objectKey: representation.objectKey,
            maxBytes: Math.min(maxObjectBytes, intent.maxBytes),
            expectedSize: intent.expectedSize,
            contentType: intent.contentTypeHint,
        },
    }
}

/**
 * Reads an asset that is not archived and its representations for system work that
 * owns project data independently of any current member (retained target
 * reassessment). It performs no access check by design.
 */
export function createSystemMediaReader(database: DatabaseHandle) {
    const sql = database.sql
    const loadAsset = sql.statement<MediaAssetRow, [string, string]>(`
        select ${mediaListAssetColumns}
        from media_assets
        where project_id = ?1
          and id = ?2
    `)
    const listRepresentations = sql.statement<MediaRepresentationRow, [string, string]>(`
        select ${representationColumns}
        from media_representations
        where project_id = ?1
          and asset_id = ?2
        order by created_at, id
    `)
    return {
        async getAsset(projectId: string, assetId: string): Promise<MediaAssetReference | null> {
            return database.sql.transaction(async () => {
                const asset = await loadAsset.get(projectId, assetId)
                if (asset === null || asset.archivedAt !== null) return null
                const representations = await listRepresentations.all(projectId, assetId)
                return {
                    asset: toMediaAsset(asset),
                    representations: representations.map(toMediaRepresentation),
                }
            }, 'deferred')
        },
    }
}

function toMediaAsset(row: MediaAssetRow): MediaAsset {
    const generation: MediaGenerationProvenance | null =
        row.generationOrigin === 'ai-generated'
            ? {
                  origin: 'ai-generated',
                  model: row.generationModel ?? '',
                  prompt: row.generationPrompt ?? '',
                  generatedAt: row.generatedAt ?? '',
              }
            : null
    return {
        id: row.id,
        projectId: row.projectId,
        originalFilename: row.originalFilename,
        defaultAccessibilityText: row.defaultAccessibilityText,
        editorState: row.editorState,
        state: row.state,
        archivedAt: row.archivedAt,
        deletionRequestedAt: row.deletionRequestedAt,
        deletedAt: row.deletedAt,
        failureCode: row.failureCode,
        failureMessage: row.failureMessage,
        createdByActorId: row.createdByActorId,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
        ...(generation === null ? {} : { generation }),
    }
}

function hasRestorableMediaSnapshot(
    asset: MediaAssetRow,
    representations: readonly MediaRepresentationRow[]
): boolean {
    return (
        asset.deletionRestoreState === 'ready' &&
        representations.some(
            representation =>
                representation.kind === 'original' &&
                representation.deletionRestoreState === 'ready'
        ) &&
        representations.every(
            representation =>
                representation.deletionRestoreState === 'ready' ||
                representation.deletionRestoreState === 'failed'
        )
    )
}

function toMediaRepresentation(row: MediaRepresentationRow): MediaRepresentation {
    return {
        id: row.id,
        projectId: row.projectId,
        assetId: row.assetId,
        kind: row.kind,
        sourceRepresentationId: row.sourceRepresentationId,
        state: row.state,
        storeId: row.storeId,
        objectKey: row.objectKey,
        declaredContentType: row.declaredContentType,
        detectedContentType: row.detectedContentType,
        detectedFormat: row.detectedFormat,
        family: row.family,
        byteSize: row.byteSize,
        sha256: row.sha256,
        width: row.width,
        height: row.height,
        durationMs: row.durationMs,
        pageCount: row.pageCount,
        isAnimated: row.isAnimated === null ? null : row.isAnimated !== 0,
        processorId: row.processorId,
        processorVersion: row.processorVersion,
        recipeJson: row.recipeJson,
        failureCode: row.failureCode,
        failureMessage: row.failureMessage,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function toMediaUploadIntent(row: MediaUploadIntentRow): MediaUploadIntent {
    return {
        id: row.id,
        projectId: row.projectId,
        assetId: row.assetId,
        representationId: row.representationId,
        state: row.state,
        expectedSize: row.expectedSize,
        maxBytes: row.maxBytes,
        contentTypeHint: row.contentTypeHint,
        expiresAt: row.expiresAt,
        uploadStartedAt: row.uploadStartedAt,
        completedAt: row.completedAt,
        failureCode: row.failureCode,
        failureMessage: row.failureMessage,
        createdAt: row.createdAt,
        updatedAt: row.updatedAt,
    }
}

function buildMediaAssetUsage(
    assetId: string,
    rows: readonly MediaAssetUsageRow[],
    auditEventCount: number
): Omit<MediaAssetUsageSummary, 'designs'> {
    const active = new Map<string, MutableMediaAssetUsageReference>()
    const history = new Map<string, MutableMediaAssetUsageReference>()

    for (const row of rows) {
        const bucket =
            row.kind === 'post' || isActivePublicationState(row.publicationState) ? active : history
        const key = `${row.kind}:${row.id}`
        const existing = bucket.get(key)
        if (existing === undefined) {
            bucket.set(key, {
                kind: row.kind,
                id: row.id,
                postId: row.postId,
                publicationId: row.publicationId,
                title: row.title,
                publicationState: row.publicationState,
                scheduledAt: row.scheduledAt,
                channelName: row.channelName,
                locations: new Set([row.location]),
            })
        } else {
            existing.locations.add(row.location)
        }
    }

    return {
        assetId,
        active: finalizeMediaAssetUsage(active),
        history: finalizeMediaAssetUsage(history),
        auditEventCount,
    }
}

type MutableMediaAssetUsageReference = Omit<MediaAssetUsageReference, 'locations'> & {
    readonly locations: Set<MediaAssetUsageLocation>
}

function finalizeMediaAssetUsage(
    references: Map<string, MutableMediaAssetUsageReference>
): readonly MediaAssetUsageReference[] {
    return [...references.values()]
        .map(reference => ({
            ...reference,
            locations: [...reference.locations].sort(
                (left, right) =>
                    mediaAssetUsageLocationOrder.indexOf(left) -
                    mediaAssetUsageLocationOrder.indexOf(right)
            ),
        }))
        .sort(compareMediaAssetUsageReferences)
}

const mediaAssetUsageLocationOrder: readonly MediaAssetUsageLocation[] = [
    'source',
    'draft',
    'target',
    'execution',
]

function compareMediaAssetUsageReferences(
    left: MediaAssetUsageReference,
    right: MediaAssetUsageReference
): number {
    const kindOrder = Number(left.kind !== 'post') - Number(right.kind !== 'post')
    if (kindOrder !== 0) return kindOrder

    const leftScheduledAt = left.scheduledAt ?? Number.MAX_SAFE_INTEGER
    const rightScheduledAt = right.scheduledAt ?? Number.MAX_SAFE_INTEGER
    if (leftScheduledAt !== rightScheduledAt) return leftScheduledAt - rightScheduledAt
    return left.id.localeCompare(right.id)
}

function isActivePublicationState(state: PublicationState | null): boolean {
    return state === 'draft' || state === 'scheduled' || state === 'ready' || state === 'publishing'
}

async function hasMediaReference(
    sql: SqlDatabase,
    projectId: string,
    assetId: string
): Promise<boolean> {
    const sources = [
        ['publication_draft_adoptions', 'snapshot_json'],
        ['publication_draft_adoptions', 'local_content_json'],
        ['posts', 'source_content'],
        ['publication_working_drafts', 'content_json'],
        ['publication_composer_drafts', 'content_json'],
        ['publication_target_revisions', 'content_json'],
        ['publication_execution_revisions', 'content_json'],
    ] as const
    const queries = [
        // First the cheapest: a design lists its pictures in a table of its own.
        `select 1 as found from image_design_media
         where image_design_media.project_id = ?1
           and image_design_media.asset_id = ?2 limit 1`,
        ...sources.map(
            ([table, column]) =>
                `select 1 as found from ${table} where ${table}.project_id = ?1 and ${jsonContainsTextScalarSql(sql.dialect, `${table}.${column}`, '?2')} limit 1`
        ),
        `select 1 as found from publication_revision_media
         where publication_revision_media.project_id = ?1
           and publication_revision_media.asset_id = ?2 limit 1`,
        `select 1 as found from publication_execution_revision_media
         where publication_execution_revision_media.project_id = ?1
           and publication_execution_revision_media.asset_id = ?2 limit 1`,
        `select 1 as found from audit_events
         where audit_events.project_id = ?1 and audit_events.entity_type = 'media_asset'
           and audit_events.entity_id = ?2 limit 1`,
    ]
    for (const query of queries) {
        const found = await sql
            .statement<{ found: number }, [string, string]>(query)
            .get(projectId, assetId)
        if (found !== null) return true
    }
    return false
}

function normalizeFilename(value: string): string {
    const normalized = requireNonBlank(value, 'originalFilename')
    if (
        normalized.length > 255 ||
        [...normalized].some(character => character.charCodeAt(0) < 0x20)
    ) {
        throw new DomainInvariantError('invalid_input', 'originalFilename is not valid')
    }
    return normalized
}

/** Editor documents are opaque JSON owned by the Studio editor; only size is policed here. */
function normalizeEditorState(value: string | null | undefined): string | null {
    if (value === null || value === undefined || value.length === 0) return null
    if (value.length > 512_000) {
        throw new DomainInvariantError('invalid_input', 'editorState is too long')
    }
    return value
}

function normalizeOptionalText(value: string | null | undefined, field: string): string | null {
    if (value === null || value === undefined) return null
    const normalized = requireNonBlank(value, field)
    if (normalized.length > 10_000) {
        throw new DomainInvariantError('invalid_input', `${field} is too long`)
    }
    return normalized
}

function normalizeOptionalContentType(value: string | undefined): string | null {
    if (value === undefined) return null
    const normalized = requireNonBlank(value, 'contentType')
    if (normalized.length > 255) {
        throw new DomainInvariantError('invalid_input', 'contentType is too long')
    }
    return normalized
}

function normalizeExpectedSize(value: number | undefined, maxBytes: number): number | null {
    if (value === undefined) return null
    if (!Number.isSafeInteger(value) || value < 0 || value > maxBytes) {
        throw new DomainInvariantError(
            'invalid_input',
            `expectedSize must be between 0 and ${maxBytes}`
        )
    }
    return value
}

function validateInspectionLimits(limits: MediaInspectionLimits, maxObjectBytes: number): void {
    if (
        !Number.isSafeInteger(limits.maxHeaderBytes) ||
        limits.maxHeaderBytes <= 0 ||
        limits.maxHeaderBytes > maxObjectBytes
    ) {
        throw new DomainInvariantError('invalid_input', 'Media header limit is not valid')
    }
    if (!Number.isSafeInteger(limits.maxPixels) || limits.maxPixels <= 0) {
        throw new DomainInvariantError('invalid_input', 'Media pixel limit is not valid')
    }
}

function requireGeneratedId(value: string, field: string): string {
    return requireNonBlank(value, field)
}

function requireNonBlank(value: string, field: string): string {
    const normalized = value.trim()
    if (normalized.length === 0) {
        throw new DomainInvariantError('blank_value', `${field} must not be blank`)
    }
    return normalized
}

function requireTimestamp(value: number, field: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new DomainInvariantError('invalid_time', `${field} must be a non-negative timestamp`)
    }
    return value
}

function safeAdd(value: number, increment: number, label: string): number {
    const result = value + increment
    if (!Number.isSafeInteger(result)) {
        throw new DomainInvariantError('invalid_time', `${label} exceeds the safe timestamp range`)
    }
    return result
}

function validateDuration(value: number, field: string, allowZero: boolean): void {
    if (!Number.isSafeInteger(value) || (allowZero ? value < 0 : value <= 0)) {
        throw new DomainInvariantError(
            'invalid_input',
            `${field} must be a ${allowZero ? 'non-negative' : 'positive'} safe integer`
        )
    }
}

function normalizeFailureCode(value: string): string {
    return value.replaceAll(/[^A-Za-z0-9_.-]/g, '_').slice(0, 120) || 'media_failure'
}

function isPermanentMediaStoreFailure(error: unknown): boolean {
    return !(error instanceof MediaStoreError) || error.code !== 'storage_failure'
}

function publicMediaStoreFailureMessage(error: unknown): string {
    if (error instanceof MediaStoreError) {
        switch (error.code) {
            case 'size_mismatch':
                return 'The uploaded media size does not match the declared size'
            case 'write_limit_exceeded':
                return 'The uploaded media exceeds the configured size limit'
            case 'invalid_source':
                return 'The uploaded media stream is not valid'
            default:
                return 'The uploaded media could not be stored'
        }
    }
    return 'The uploaded media could not be stored'
}
