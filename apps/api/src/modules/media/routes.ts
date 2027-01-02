import { mediaImportSourceDefinitions } from '@postdot/core'
import {
    maximumTemporaryVideoRetentionDays,
    minimumTemporaryVideoRetentionDays,
    type AccessStore,
    type MediaAssetStore,
} from '@postdot/db'
import type { OpenAPIV3 } from 'openapi-types'
import { Type, type Static } from 'typebox'

import {
    preserveAuthenticatedRoutes,
    widenAuthenticatedElysia,
    type AuthenticatedElysia,
} from '../../plugins/auth'
import { canAccessProjectRole, forbiddenProjectMutation } from '../projects/authorization'
import { errorResponse } from '../projects/models'
import { parseMediaByteRange } from './byte-range'
import { DriveMediaImportError, type DriveMediaImporter } from './drive-import'
import { MediaUrlImportError, type MediaUrlImporter } from './url-import'

const mediaProjectParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
})

const mediaListQuery = Type.Object({
    cursor: Type.Optional(Type.String({ minLength: 1, maxLength: 1_024 })),
    limit: Type.Optional(Type.Integer({ minimum: 1, maximum: 100 })),
    view: Type.Optional(Type.Union([Type.Literal('library'), Type.Literal('trash')])),
    search: Type.Optional(Type.String({ maxLength: 255 })),
    sort: Type.Optional(
        Type.Union([
            Type.Literal('newest'),
            Type.Literal('oldest'),
            Type.Literal('name_asc'),
            Type.Literal('name_desc'),
            Type.Literal('largest'),
            Type.Literal('smallest'),
        ])
    ),
    family: Type.Optional(
        Type.Union([
            Type.Literal('all'),
            Type.Literal('image'),
            Type.Literal('video'),
            Type.Literal('audio'),
            Type.Literal('document'),
        ])
    ),
    date: Type.Optional(
        Type.Union([
            Type.Literal('all'),
            Type.Literal('last_24_hours'),
            Type.Literal('last_7_days'),
            Type.Literal('last_30_days'),
        ])
    ),
})

const mediaAssetParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    assetId: Type.String({ minLength: 1 }),
})

const mediaUploadParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    intentId: Type.String({ minLength: 1 }),
})

const reserveMediaUploadBody = Type.Object({
    originalFilename: Type.String({ minLength: 1, maxLength: 255 }),
    defaultAccessibilityText: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 10_000 }), Type.Null()])
    ),
    editorState: Type.Optional(Type.Union([Type.String({ maxLength: 512_000 }), Type.Null()])),
    expectedSize: Type.Optional(Type.Integer({ minimum: 0 })),
    contentType: Type.Optional(Type.String({ minLength: 1, maxLength: 255 })),
})

const mediaGenerationSchema = Type.Object({
    origin: Type.Literal('ai-generated'),
    model: Type.String(),
    prompt: Type.String(),
    generatedAt: Type.String(),
})

const mediaAssetSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    originalFilename: Type.String({ minLength: 1 }),
    defaultAccessibilityText: Type.Union([Type.String(), Type.Null()]),
    editorState: Type.Union([Type.String(), Type.Null()]),
    state: Type.Union([
        Type.Literal('reserved'),
        Type.Literal('stored'),
        Type.Literal('inspecting'),
        Type.Literal('ready'),
        Type.Literal('failed'),
        Type.Literal('deletion_requested'),
        Type.Literal('deleted'),
    ]),
    archivedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    deletionRequestedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    deletedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    failureCode: Type.Union([Type.String(), Type.Null()]),
    failureMessage: Type.Union([Type.String(), Type.Null()]),
    createdByActorId: Type.String({ minLength: 1 }),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
    // AI provenance (0097): the generation that produced this asset, when it
    // was generated rather than uploaded. Optional so older payloads read clean.
    generation: Type.Optional(Type.Union([mediaGenerationSchema, Type.Null()])),
    generationKind: Type.Optional(Type.Union([Type.Literal('ai'), Type.Null()])),
})

const mediaRepresentationSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    assetId: Type.String({ minLength: 1 }),
    kind: Type.Union([Type.Literal('original'), Type.Literal('derived')]),
    state: Type.Union([
        Type.Literal('reserved'),
        Type.Literal('stored'),
        Type.Literal('inspecting'),
        Type.Literal('ready'),
        Type.Literal('failed'),
        Type.Literal('deletion_requested'),
        Type.Literal('deleted'),
    ]),
    declaredContentType: Type.Union([Type.String(), Type.Null()]),
    detectedContentType: Type.Union([Type.String(), Type.Null()]),
    detectedFormat: Type.Union([Type.String(), Type.Null()]),
    family: Type.Union([
        Type.Literal('image'),
        Type.Literal('video'),
        Type.Literal('audio'),
        Type.Literal('document'),
        Type.Null(),
    ]),
    byteSize: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    sha256: Type.Union([Type.String(), Type.Null()]),
    width: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    height: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    durationMs: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    pageCount: Type.Union([Type.Integer({ minimum: 1 }), Type.Null()]),
    isAnimated: Type.Union([Type.Boolean(), Type.Null()]),
    processorId: Type.Union([Type.String(), Type.Null()]),
    processorVersion: Type.Union([Type.String(), Type.Null()]),
    recipeJson: Type.Union([Type.String(), Type.Null()]),
    failureCode: Type.Union([Type.String(), Type.Null()]),
    failureMessage: Type.Union([Type.String(), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

const mediaIntentSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    projectId: Type.String({ minLength: 1 }),
    assetId: Type.String({ minLength: 1 }),
    representationId: Type.String({ minLength: 1 }),
    state: Type.Union([
        Type.Literal('pending'),
        Type.Literal('uploading'),
        Type.Literal('uploaded'),
        Type.Literal('consumed'),
        Type.Literal('expired'),
        Type.Literal('failed'),
    ]),
    expectedSize: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    maxBytes: Type.Integer({ minimum: 1 }),
    contentTypeHint: Type.Union([Type.String(), Type.Null()]),
    expiresAt: Type.Integer({ minimum: 0 }),
    uploadStartedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    completedAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    failureCode: Type.Union([Type.String(), Type.Null()]),
    failureMessage: Type.Union([Type.String(), Type.Null()]),
    createdAt: Type.Integer({ minimum: 0 }),
    updatedAt: Type.Integer({ minimum: 0 }),
})

export const mediaReferenceSchema = Type.Object({
    asset: mediaAssetSchema,
    representations: Type.Array(mediaRepresentationSchema),
})

const mediaListPageSchema = Type.Object({
    media: Type.Array(mediaReferenceSchema),
    restorableAssetIds: Type.Array(Type.String({ minLength: 1 })),
    nextCursor: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    total: Type.Integer({ minimum: 0 }),
    trashCount: Type.Integer({ minimum: 0 }),
    retentionMs: Type.Integer({ minimum: 0 }),
})

const mediaUploadPolicySchema = Type.Object({
    allowedContentTypes: Type.Array(Type.String({ minLength: 1 })),
    maxFileSize: Type.Integer({ minimum: 1 }),
})

const mediaSettingsSchema = Type.Object({
    maxSourceBytes: Type.Union(
        [Type.Integer({ minimum: 1, maximum: Number.MAX_SAFE_INTEGER }), Type.Null()],
        {
            description:
                'Budget for original media across all projects in bytes, or null for no budget.',
        }
    ),
    temporaryVideoRetentionDays: Type.Integer({
        minimum: minimumTemporaryVideoRetentionDays,
        maximum: maximumTemporaryVideoRetentionDays,
        description: 'Days a temporary video stays in the library after confirmed delivery.',
    }),
    drawDesigns: Type.Boolean({
        description:
            'Whether the server draws image designs for the assistant, agents, the CLI and the API. The image editor does not need it.',
    }),
})
const mediaSettingsInputSchema = Type.Object({
    ...mediaSettingsSchema.properties,
    drawDesigns: Type.Optional(mediaSettingsSchema.properties.drawDesigns),
})

const adminRequired = {
    error: { code: 'forbidden', message: 'An administrator role is required' },
}

const videoRetentionSchema = Type.Object({
    temporary: Type.Boolean(),
    retentionMs: Type.Integer({ minimum: 1 }),
    expiresAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
})

const projectMediaRetentionSchema = Type.Object({
    videoRetentionDays: Type.Union([
        Type.Integer({
            minimum: minimumTemporaryVideoRetentionDays,
            maximum: maximumTemporaryVideoRetentionDays,
        }),
        Type.Null(),
    ]),
    defaultRetentionDays: Type.Integer({
        minimum: minimumTemporaryVideoRetentionDays,
        maximum: maximumTemporaryVideoRetentionDays,
    }),
})

const projectMediaRetentionBodySchema = Type.Object({
    videoRetentionDays: Type.Union([
        Type.Integer({
            minimum: minimumTemporaryVideoRetentionDays,
            maximum: maximumTemporaryVideoRetentionDays,
        }),
        Type.Null(),
    ]),
})

const mediaImportSourceSchema = Type.Object({
    id: Type.Union([
        Type.Literal('device'),
        Type.Literal('webcam'),
        Type.Literal('url'),
        Type.Literal('google-drive'),
    ]),
    transfer: Type.Union([Type.Literal('browser'), Type.Literal('server')]),
    requiresAuthentication: Type.Boolean(),
})

const mediaImportSourcesSchema = Type.Object({
    sources: Type.Array(mediaImportSourceSchema, { minItems: 1 }),
})

const mediaUrlImportBody = Type.Object({
    url: Type.String({ minLength: 1, maxLength: 2_048 }),
})

const driveMediaImportFileSchema = Type.Object({
    id: Type.String({ minLength: 1 }),
    title: Type.Union([Type.String(), Type.Null()]),
    status: Type.Union([
        Type.Literal('waiting'),
        Type.Literal('copying'),
        Type.Literal('ready'),
        Type.Literal('failed'),
    ]),
    problem: Type.Union([
        Type.Literal('unsupported'),
        Type.Literal('too_large'),
        Type.Literal('gone'),
        Type.Literal('access'),
        Type.Literal('quota'),
        Type.Literal('unavailable'),
        Type.Null(),
    ]),
    media: Type.Optional(mediaReferenceSchema),
})

const driveMediaImportSchema = Type.Object({
    importId: Type.String({ minLength: 1 }),
    status: Type.Union([Type.Literal('waiting'), Type.Literal('copying'), Type.Literal('done')]),
    files: Type.Array(driveMediaImportFileSchema),
})

const driveMediaStartResponse = Type.Object({
    importId: Type.String({ minLength: 1 }),
    authorizationUrl: Type.String({ minLength: 1 }),
    expiresAt: Type.Integer(),
})

const driveMediaParams = Type.Object({
    projectId: Type.String({ minLength: 1 }),
    importId: Type.String({ minLength: 1 }),
})

const mediaReservationSchema = Type.Object({
    asset: mediaAssetSchema,
    representation: mediaRepresentationSchema,
    intent: mediaIntentSchema,
    upload: Type.Object({
        intentId: Type.String({ minLength: 1 }),
        storeId: Type.String({ minLength: 1 }),
        maxBytes: Type.Integer({ minimum: 1 }),
        expectedSize: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
        contentType: Type.Union([Type.String(), Type.Null()]),
    }),
})

const uploadedResponse = Type.Object({
    status: Type.Union([Type.Literal('uploaded'), Type.Literal('already_complete')]),
    media: mediaReservationSchema,
})

const pendingResponse = Type.Object({
    status: Type.Literal('pending'),
    media: mediaReservationSchema,
})

const finalizedResponse = Type.Object({
    status: Type.Union([Type.Literal('ready'), Type.Literal('failed')]),
    media: mediaReferenceSchema,
})

const mediaUrlImportResponse = Type.Union([finalizedResponse, pendingResponse])

const deletionResponse = Type.Object({
    status: Type.Literal('deletion_requested'),
    media: mediaReferenceSchema,
})

const restorationResponse = Type.Object({
    status: Type.Literal('restored'),
    media: mediaReferenceSchema,
})

const mediaDeletionBatchBody = Type.Object({
    assetIds: Type.Array(Type.String({ minLength: 1, maxLength: 255 }), {
        minItems: 1,
        maxItems: 1_000,
    }),
})

const mediaDeletionBatchItemSchema = Type.Object({
    assetId: Type.String({ minLength: 1 }),
    status: Type.Union([
        Type.Literal('deletion_requested'),
        Type.Literal('already_requested'),
        Type.Literal('blocked'),
        Type.Literal('not_found'),
    ]),
})

const mediaDeletionBatchResponse = Type.Object({
    deletions: Type.Array(mediaDeletionBatchItemSchema, { minItems: 1 }),
})

const mediaUsageLocationSchema = Type.Union([
    Type.Literal('source'),
    Type.Literal('draft'),
    Type.Literal('target'),
    Type.Literal('execution'),
])

const publicationStateSchema = Type.Union([
    Type.Literal('draft'),
    Type.Literal('planned'),
    Type.Literal('scheduled'),
    Type.Literal('ready'),
    Type.Literal('publishing'),
    Type.Literal('published'),
    Type.Literal('failed'),
    Type.Literal('ambiguous'),
    Type.Literal('cancelled'),
])

const mediaUsageReferenceSchema = Type.Object({
    kind: Type.Union([Type.Literal('post'), Type.Literal('publication')]),
    id: Type.String({ minLength: 1 }),
    postId: Type.String({ minLength: 1 }),
    publicationId: Type.Union([Type.String({ minLength: 1 }), Type.Null()]),
    title: Type.Union([Type.String(), Type.Null()]),
    publicationState: Type.Union([publicationStateSchema, Type.Null()]),
    scheduledAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
    channelName: Type.Union([Type.String(), Type.Null()]),
    locations: Type.Array(mediaUsageLocationSchema, { minItems: 1 }),
})

const mediaUsageSchema = Type.Object({
    assetId: Type.String({ minLength: 1 }),
    active: Type.Array(mediaUsageReferenceSchema),
    history: Type.Array(mediaUsageReferenceSchema),
    designs: Type.Array(Type.Object({ id: Type.String(), name: Type.String() })),
    auditEventCount: Type.Integer({ minimum: 0 }),
})

export type MediaAssetResponse = Static<typeof mediaAssetSchema>
export type MediaGenerationResponse = NonNullable<MediaAssetResponse['generation']>
export type MediaRepresentationResponse = Static<typeof mediaRepresentationSchema>
export type MediaIntentResponse = Static<typeof mediaIntentSchema>
export type MediaReferenceResponse = Static<typeof mediaReferenceSchema>
export type MediaReservationResponse = Static<typeof mediaReservationSchema>
export type MediaUploadResponse = Static<typeof uploadedResponse>
export type MediaPendingResponse = Static<typeof pendingResponse>
export type MediaFinalizeResponse = Static<typeof finalizedResponse>
export type MediaDeletionResponse = Static<typeof deletionResponse>
export type MediaDeletionBatchResponse = Static<typeof mediaDeletionBatchResponse>
export type MediaAssetUsageResponse = Static<typeof mediaUsageSchema>
export type MediaUploadPolicyResponse = Static<typeof mediaUploadPolicySchema>
export type MediaImportSourceResponse = Static<typeof mediaImportSourceSchema>
export type MediaImportSourcesResponse = Static<typeof mediaImportSourcesSchema>
export type MediaUrlImportResponse = Static<typeof mediaUrlImportResponse>

export interface DemoMediaQuota {
    readonly maxWorkspaceMediaBytes: number
    exceedsWorkspaceQuota(projectId: string, additionalBytes: number): Promise<boolean>
    /** Hard stream cap for one upload intent, or null outside demo workspaces. */
    uploadByteLimit?(projectId: string, intentId: string): Promise<number | null>
    /**
     * Serializes quota check + reservation per demo workspace so concurrent
     * requests cannot race past the budget on a single-instance deployment.
     */
    withWorkspaceQuota?<T>(projectId: string, run: () => Promise<T>): Promise<T>
}

class DemoMediaQuotaExceededError extends Error {
    constructor() {
        super('The demo workspace media quota was exceeded during upload')
        this.name = 'DemoMediaQuotaExceededError'
    }
}

/** Removes an asset that landed over the demo quota: request, then purge. */
async function deleteAssetForQuota(
    media: MediaAssetStore,
    projectId: string,
    assetId: string,
    subjectId: string
): Promise<void> {
    await media.requestDeletion(projectId, assetId, subjectId)
    await media.permanentlyDeleteAsset(projectId, assetId, subjectId)
}

/** Aborts the stream as soon as more than `limit` bytes have been seen. */
function limitStreamBytes(
    source: ReadableStream<Uint8Array>,
    limit: number
): ReadableStream<Uint8Array> {
    let total = 0
    return source.pipeThrough(
        new TransformStream<Uint8Array, Uint8Array>({
            transform(chunk, controller) {
                total += chunk.byteLength
                if (total > limit) {
                    controller.error(new DemoMediaQuotaExceededError())
                    return
                }
                controller.enqueue(chunk)
            },
        })
    )
}

export interface MediaRouteOptions {
    readonly urlImporter?: MediaUrlImporter
    readonly driveImporter?: DriveMediaImporter
    /**
     * Demo mode (Track B): a hard per-workspace media budget so one visitor
     * cannot starve every other demo workspace on the shared instance.
     */
    readonly demoMediaQuota?: DemoMediaQuota
}

export function registerMediaRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    media: MediaAssetStore | undefined,
    access: AccessStore,
    options: MediaRouteOptions = {}
) {
    const withUploads = app
        .post(
            '/api/projects/:projectId/media/uploads',
            {
                auth: true,
                params: mediaProjectParams,
                body: reserveMediaUploadBody,
                response: {
                    201: mediaReservationSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    413: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'reserveMediaUpload',
                    summary: 'Reserve a project media upload',
                    tags: ['Media'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const reserveWithinQuota = async () => {
                    if (
                        options.demoMediaQuota !== undefined &&
                        (await options.demoMediaQuota.exceedsWorkspaceQuota(
                            params.projectId,
                            body.expectedSize ?? 0
                        ))
                    ) {
                        return 'quota_exceeded' as const
                    }
                    return await media.reserveUpload({
                        projectId: params.projectId,
                        subjectId: user.id,
                        originalFilename: body.originalFilename,
                        defaultAccessibilityText: body.defaultAccessibilityText,
                        editorState: body.editorState ?? null,
                        expectedSize: body.expectedSize,
                        contentType: body.contentType,
                    })
                }
                const reservation =
                    options.demoMediaQuota?.withWorkspaceQuota !== undefined
                        ? await options.demoMediaQuota.withWorkspaceQuota(
                              params.projectId,
                              reserveWithinQuota
                          )
                        : await reserveWithinQuota()
                if (reservation === 'quota_exceeded') {
                    return status(413, {
                        error: {
                            code: 'demo_media_quota_exceeded',
                            message: 'This demo workspace has reached its media storage allowance',
                        },
                    })
                }
                if (reservation === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return status(201, toReservationResponse(reservation))
            }
        )
        .put(
            '/api/projects/:projectId/media/uploads/:intentId',
            {
                auth: true,
                parse: 'none',
                params: mediaUploadParams,
                response: {
                    200: uploadedResponse,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    413: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'uploadMedia',
                    summary: 'Stream bytes into a reserved media upload',
                    tags: ['Media'],
                },
            },
            async ({ authMethod, params, request, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                if (request.body === null) {
                    return status(400, {
                        error: {
                            code: 'invalid_input',
                            message: 'A media request body is required',
                        },
                    })
                }
                const uploadByteLimit =
                    options.demoMediaQuota?.uploadByteLimit === undefined
                        ? null
                        : await options.demoMediaQuota.uploadByteLimit(
                              params.projectId,
                              params.intentId
                          )
                let result: Awaited<ReturnType<typeof media.upload>>
                try {
                    result = await media.upload({
                        projectId: params.projectId,
                        subjectId: user.id,
                        intentId: params.intentId,
                        source:
                            uploadByteLimit === null
                                ? (request.body as ReadableStream<Uint8Array>)
                                : limitStreamBytes(
                                      request.body as ReadableStream<Uint8Array>,
                                      uploadByteLimit
                                  ),
                    })
                } catch (error) {
                    if (error instanceof DemoMediaQuotaExceededError) {
                        return status(413, {
                            error: {
                                code: 'demo_media_quota_exceeded',
                                message:
                                    'This demo workspace has reached its media storage allowance',
                            },
                        })
                    }
                    throw error
                }
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Media upload not found' },
                    })
                }
                if (result.kind === 'expired') {
                    return status(409, {
                        error: {
                            code: 'upload_expired',
                            message: 'Media upload is no longer active',
                        },
                    })
                }
                if (result.kind === 'busy') {
                    return status(409, {
                        error: {
                            code: 'write_conflict',
                            message: 'Media upload is already in progress',
                        },
                    })
                }
                if (
                    options.demoMediaQuota !== undefined &&
                    (await options.demoMediaQuota.exceedsWorkspaceQuota(params.projectId, 0))
                ) {
                    await deleteAssetForQuota(
                        media,
                        params.projectId,
                        result.reservation.asset.id,
                        user.id
                    )
                    return status(413, {
                        error: {
                            code: 'demo_media_quota_exceeded',
                            message: 'This demo workspace has reached its media storage allowance',
                        },
                    })
                }
                return {
                    status: result.kind,
                    media: toReservationResponse(result.reservation),
                }
            }
        )
        .post(
            '/api/projects/:projectId/media/uploads/:intentId/finalize',
            {
                auth: true,
                params: mediaUploadParams,
                response: {
                    200: finalizedResponse,
                    202: pendingResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    413: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'finalizeMediaUpload',
                    summary: 'Verify and finalize a project media upload',
                    tags: ['Media'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const result = await media.finalizeUpload({
                    projectId: params.projectId,
                    subjectId: user.id,
                    intentId: params.intentId,
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Media upload not found' },
                    })
                }
                if (
                    result.kind === 'ready' &&
                    options.demoMediaQuota !== undefined &&
                    (await options.demoMediaQuota.exceedsWorkspaceQuota(params.projectId, 0))
                ) {
                    await deleteAssetForQuota(
                        media,
                        params.projectId,
                        result.reservation.asset.id,
                        user.id
                    )
                    return status(413, {
                        error: {
                            code: 'demo_media_quota_exceeded',
                            message: 'This demo workspace has reached its media storage allowance',
                        },
                    })
                }
                const mediaResponse = toMediaReferenceResponse(result.reservation)
                if (result.kind === 'pending') {
                    return status(202, {
                        status: 'pending',
                        media: toReservationResponse(result.reservation),
                    })
                }
                return { status: result.kind, media: mediaResponse }
            }
        )
        .post(
            '/api/projects/:projectId/media/imports/url',
            {
                auth: true,
                params: mediaProjectParams,
                body: mediaUrlImportBody,
                response: {
                    201: finalizedResponse,
                    202: pendingResponse,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    413: errorResponse,
                    415: errorResponse,
                    422: errorResponse,
                    502: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'importMediaFromUrl',
                    summary: 'Import a project media asset from a URL',
                    tags: ['Media'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if (options.urlImporter === undefined) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Media URL import is not enabled' },
                    })
                }
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                try {
                    const importWithinQuota = async () => {
                        if (
                            options.demoMediaQuota !== undefined &&
                            (await options.demoMediaQuota.exceedsWorkspaceQuota(
                                params.projectId,
                                0
                            ))
                        ) {
                            return 'quota_exceeded' as const
                        }
                        const imported = await options.urlImporter!.importUrl({
                            projectId: params.projectId,
                            subjectId: user.id,
                            url: body.url,
                        })
                        if (
                            imported.kind !== 'failed' &&
                            options.demoMediaQuota !== undefined &&
                            (await options.demoMediaQuota.exceedsWorkspaceQuota(
                                params.projectId,
                                0
                            ))
                        ) {
                            await deleteAssetForQuota(
                                media,
                                params.projectId,
                                imported.reservation.asset.id,
                                user.id
                            )
                            return 'quota_exceeded' as const
                        }
                        return imported
                    }
                    const result =
                        options.demoMediaQuota?.withWorkspaceQuota !== undefined
                            ? await options.demoMediaQuota.withWorkspaceQuota(
                                  params.projectId,
                                  importWithinQuota
                              )
                            : await importWithinQuota()
                    if (result === 'quota_exceeded') {
                        return status(413, {
                            error: {
                                code: 'demo_media_quota_exceeded',
                                message:
                                    'This demo workspace has reached its media storage allowance',
                            },
                        })
                    }
                    if (result.kind === 'pending') {
                        return status(202, {
                            status: 'pending',
                            media: toReservationResponse(result.reservation),
                        })
                    }
                    if (result.kind === 'failed') {
                        return status(422, {
                            error: {
                                code:
                                    result.reservation.asset.failureCode ??
                                    'media_verification_failed',
                                message:
                                    result.reservation.asset.failureMessage ??
                                    'The imported media could not be verified',
                            },
                        })
                    }
                    return status(201, {
                        status: 'ready',
                        media: toMediaReferenceResponse(result.reservation),
                    })
                } catch (error) {
                    if (!(error instanceof MediaUrlImportError)) throw error
                    return status(error.status, {
                        error: { code: error.code, message: error.message },
                    })
                }
            }
        )
        .post(
            '/api/projects/:projectId/media/imports/google-drive/authorize',
            {
                auth: true,
                params: mediaProjectParams,
                body: Type.Object({}),
                response: {
                    200: driveMediaStartResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'startGoogleDriveMediaImport',
                    summary:
                        'Start a Google Drive media import and return the link to choose files',
                    description:
                        'Opens Google Picker for pictures and videos only. Nothing is shared with the project: the grant serves this import alone and is dropped when its copies finish.',
                    tags: ['Media'],
                },
            },
            async ({ authMethod, params, session, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if (options.driveImporter === undefined) {
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Google Drive media import is not enabled',
                        },
                    })
                }
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                try {
                    return await options.driveImporter.start({
                        projectId: params.projectId,
                        userId: user.id,
                        sessionId: session?.id ?? null,
                    })
                } catch (error) {
                    if (!(error instanceof DriveMediaImportError)) throw error
                    return status(error.status, {
                        error: { code: error.code, message: error.message },
                    })
                }
            }
        )
        .get(
            '/api/projects/:projectId/media/imports/google-drive/:importId',
            {
                auth: true,
                params: driveMediaParams,
                response: {
                    200: driveMediaImportSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getGoogleDriveMediaImport',
                    summary: 'Follow a Google Drive media import',
                    tags: ['Media'],
                },
            },
            async ({ params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                const job = await options.driveImporter
                    ?.get(params.projectId, params.importId, user.id)
                    .catch(() => null)
                if (job === undefined || job === null) {
                    const existing = await options.driveImporter
                        ?.peek(params.importId)
                        .catch(() => null)
                    if (
                        existing !== undefined &&
                        existing !== null &&
                        existing.projectId === params.projectId
                    ) {
                        return status(403, forbiddenProjectMutation())
                    }
                    return status(404, {
                        error: { code: 'not_found', message: 'This import is no longer available' },
                    })
                }
                return {
                    importId: job.id,
                    status: job.status,
                    files: await Promise.all(
                        job.files.map(async file => {
                            const reference =
                                file.assetId === null
                                    ? null
                                    : await media.getAsset(params.projectId, file.assetId, user.id)
                            return {
                                id: file.id,
                                title: file.title,
                                status: file.status,
                                problem: file.problem,
                                ...(reference === null
                                    ? {}
                                    : { media: toMediaReferenceResponse(reference) }),
                            }
                        })
                    ),
                }
            }
        )
        .get(
            '/api/settings/media',
            {
                auth: true,
                response: {
                    200: mediaSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getMediaSettings',
                    summary: 'Read the media budget and temporary video retention',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!media) return status(503, mediaUnavailableError())
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                return mediaSettingsResponse(await media.readMediaSettings())
            }
        )
    const withRetention = widenAuthenticatedElysia(withUploads)
        .put(
            '/api/settings/media',
            {
                auth: true,
                body: mediaSettingsInputSchema,
                response: {
                    200: mediaSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveMediaSettings',
                    summary:
                        'Change the media budget, temporary video retention and drawing of designs',
                    tags: ['Configuration'],
                    description:
                        'Sets the budget for original media across all projects and how long a video marked temporary stays in the library after confirmed delivery. Changes apply at once; a lower budget refuses new uploads without removing files.',
                },
            },
            async ({ user, body, status }) => {
                if (!media) return status(503, mediaUnavailableError())
                if (!(await access.isInstanceAdmin(user.id))) return status(403, adminRequired)
                return mediaSettingsResponse(await media.writeMediaSettings(body))
            }
        )
        .get(
            '/api/projects/:projectId/media/retention',
            {
                auth: true,
                params: mediaProjectParams,
                response: {
                    200: projectMediaRetentionSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getProjectMediaRetention',
                    summary: 'Read the automatic video retention setting for a project',
                    tags: ['Media'],
                },
            },
            async ({ params, status, user }) => {
                if (!media) return status(503, mediaUnavailableError())
                const policy = await media.getProjectVideoRetention(params.projectId, user.id)
                if (!policy)
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                return policy
            }
        )
        .put(
            '/api/projects/:projectId/media/retention',
            {
                auth: true,
                params: mediaProjectParams,
                body: projectMediaRetentionBodySchema,
                response: {
                    200: projectMediaRetentionSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'setProjectMediaRetention',
                    summary: 'Set or disable automatic video retention for a project',
                    description:
                        'Off by default (null). When set to a number of days, published videos in this project move to the media trash after that interval unless kept individually. Never deletes permanently right away.',
                    tags: ['Media'],
                },
            },
            async ({ params, status, user, authMethod, body }) => {
                if (!media) return status(503, mediaUnavailableError())
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'owner',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                )
                    return status(403, forbiddenProjectMutation())
                const policy = await media.setProjectVideoRetention(
                    params.projectId,
                    user.id,
                    body.videoRetentionDays
                )
                if (!policy)
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                return policy
            }
        )
        .get(
            '/api/projects/:projectId/media/:assetId/retention',
            {
                auth: true,
                params: mediaAssetParams,
                response: {
                    200: videoRetentionSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getProjectVideoRetention',
                    summary: 'Read the retention policy for a project video',
                    tags: ['Media'],
                },
            },
            async ({ params, status, user }) => {
                if (!media) return status(503, mediaUnavailableError())
                const policy = await media.getVideoRetention(
                    params.projectId,
                    params.assetId,
                    user.id
                )
                if (!policy)
                    return status(404, { error: { code: 'not_found', message: 'Video not found' } })
                return policy
            }
        )
        .put(
            '/api/projects/:projectId/media/:assetId/retention',
            {
                auth: true,
                params: mediaAssetParams,
                body: Type.Object({ temporary: Type.Boolean() }),
                response: {
                    200: videoRetentionSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'setProjectVideoRetention',
                    summary: 'Choose whether to retain a project video after confirmed delivery',
                    tags: ['Media'],
                },
            },
            async ({ params, status, user, authMethod, body }) => {
                if (!media) return status(503, mediaUnavailableError())
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                )
                    return status(403, forbiddenProjectMutation())
                const policy = await media.setVideoRetention(
                    params.projectId,
                    params.assetId,
                    user.id,
                    body.temporary
                )
                if (!policy)
                    return status(404, {
                        error: { code: 'not_found', message: 'Ready video not found' },
                    })
                return policy
            }
        )
    const withMediaLibrary = widenAuthenticatedElysia(withRetention)
        .get(
            '/api/projects/:projectId/media/upload-policy',
            {
                auth: true,
                params: mediaProjectParams,
                response: {
                    200: mediaUploadPolicySchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getProjectMediaUploadPolicy',
                    summary: 'Describe the project media upload policy',
                    tags: ['Media'],
                },
            },
            async ({ params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                const policy = await media.getUploadPolicy(params.projectId, user.id)
                if (policy === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return {
                    allowedContentTypes: [...policy.allowedContentTypes],
                    maxFileSize: policy.maxFileSize,
                }
            }
        )
        .get(
            '/api/projects/:projectId/media/sources',
            {
                auth: true,
                params: mediaProjectParams,
                response: {
                    200: mediaImportSourcesSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getProjectMediaImportSources',
                    summary: 'List configured project media import sources',
                    tags: ['Media'],
                },
            },
            async ({ params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if ((await media.getUploadPolicy(params.projectId, user.id)) === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                const sources = Object.values(mediaImportSourceDefinitions).filter(
                    source =>
                        (source.id !== 'url' || options.urlImporter !== undefined) &&
                        (source.id !== 'google-drive' || options.driveImporter !== undefined)
                )
                return {
                    sources: sources.map(source => ({ ...source })),
                }
            }
        )
        .get(
            '/api/projects/:projectId/media',
            {
                auth: true,
                params: mediaProjectParams,
                query: mediaListQuery,
                response: {
                    200: mediaListPageSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listProjectMedia',
                    summary: 'List project media assets',
                    tags: ['Media'],
                },
            },
            async ({ params, query, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                const page = await media.listAssetsPage({
                    projectId: params.projectId,
                    subjectId: user.id,
                    view: query.view,
                    cursor: query.cursor,
                    limit: query.limit,
                    search: query.search,
                    sort: query.sort,
                    family: query.family,
                    date: query.date,
                })
                if (page === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return {
                    media: page.items.map(toMediaReferenceResponse),
                    restorableAssetIds: [...page.restorableAssetIds],
                    nextCursor: page.nextCursor,
                    total: page.total,
                    trashCount: page.trashCount,
                    retentionMs: page.retentionMs,
                }
            }
        )
        .get(
            '/api/projects/:projectId/media/:assetId/usage',
            {
                auth: true,
                params: mediaAssetParams,
                response: {
                    200: mediaUsageSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getProjectMediaUsage',
                    summary: 'Describe project media usage',
                    tags: ['Media'],
                },
            },
            async ({ params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                const usage = await media.getAssetUsage(params.projectId, params.assetId, user.id)
                if (usage === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Media asset not found' },
                    })
                }
                return toMediaUsageResponse(usage)
            }
        )
        .get(
            '/api/projects/:projectId/media/:assetId/content',
            {
                auth: true,
                params: mediaAssetParams,
                query: Type.Object({
                    variant: Type.Optional(
                        Type.Union([Type.Literal('thumbnail'), Type.Literal('preview')])
                    ),
                }),
                detail: {
                    operationId: 'streamProjectMedia',
                    summary: 'Stream verified media bytes for a project asset',
                    tags: ['Media'],
                    responses: {
                        206: { description: 'Authenticated byte range of media content' },
                        416: { description: 'The requested media byte range is not satisfiable' },
                        200: {
                            description: 'The verified media bytes',
                            content: {
                                'application/octet-stream': {
                                    schema: {
                                        type: 'string',
                                        format: 'binary',
                                    } as OpenAPIV3.SchemaObject,
                                },
                            },
                        },
                        401: {
                            description: 'Authentication required',
                            content: {
                                'application/json': {
                                    schema: errorResponse,
                                },
                            },
                        },
                        403: {
                            description: 'The API key does not allow this action',
                            content: {
                                'application/json': {
                                    schema: errorResponse,
                                },
                            },
                        },
                        404: {
                            description: 'Media content not found',
                            content: {
                                'application/json': {
                                    schema: errorResponse,
                                },
                            },
                        },
                        503: {
                            description: 'Media storage is not configured',
                            content: {
                                'application/json': {
                                    schema: errorResponse,
                                },
                            },
                        },
                    },
                },
            },
            async ({ params, status, user, request, query }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                const rangeHeader = request.headers.get('range')
                const reference = rangeHeader
                    ? await media.getAsset(params.projectId, params.assetId, user.id)
                    : null
                const representation =
                    reference?.representations.find(
                        item =>
                            query.variant !== undefined &&
                            item.kind === 'derived' &&
                            item.processorId === 'postdot-image-preview' &&
                            item.processorVersion === '1' &&
                            ['ready', 'deletion_requested'].includes(item.state) &&
                            item.recipeJson !== null &&
                            JSON.parse(item.recipeJson).variant === query.variant
                    ) ??
                    reference?.representations.find(
                        item =>
                            item.kind === 'original' &&
                            ['ready', 'deletion_requested'].includes(item.state)
                    )
                const range =
                    rangeHeader &&
                    representation?.byteSize !== null &&
                    representation?.byteSize !== undefined
                        ? parseMediaByteRange(rangeHeader, representation.byteSize)
                        : undefined
                if (range === null)
                    return new Response(null, {
                        status: 416,
                        headers: {
                            'content-range': `bytes */${representation!.byteSize}`,
                            'cache-control': 'private, no-store',
                        },
                    })
                const content = await media.openAssetContent(
                    params.projectId,
                    params.assetId,
                    user.id,
                    range ?? undefined,
                    query.variant
                )
                if (content === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Media content not found' },
                    })
                }

                return new Response(content.stream, {
                    status: range ? 206 : 200,
                    headers: {
                        'cache-control': 'private, no-store',
                        'content-length': String(range ? range.end - range.start : content.size),
                        'accept-ranges': 'bytes',
                        ...(range
                            ? {
                                  'content-range': `bytes ${range.start}-${range.end - 1}/${content.size}`,
                              }
                            : {}),
                        'content-type': content.contentType,
                        etag: `"${content.sha256}"`,
                        'last-modified': content.lastModified.toUTCString(),
                    },
                })
            }
        )
    const withMediaReference = widenAuthenticatedElysia(withMediaLibrary)
        .get(
            '/api/projects/:projectId/media/:assetId',
            {
                auth: true,
                params: mediaAssetParams,
                response: {
                    200: mediaReferenceSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getProjectMedia',
                    summary: 'Get project media metadata',
                    tags: ['Media'],
                },
            },
            async ({ params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                const mediaAsset = await media.getAsset(params.projectId, params.assetId, user.id)
                if (mediaAsset === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Media asset not found' },
                    })
                }
                return toMediaReferenceResponse(mediaAsset)
            }
        )
        .post(
            '/api/projects/:projectId/media/deletion-requests',
            {
                auth: true,
                params: mediaProjectParams,
                body: mediaDeletionBatchBody,
                response: {
                    200: mediaDeletionBatchResponse,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'requestMediaDeletions',
                    summary: 'Archive project media assets for deletion',
                    tags: ['Media'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }

                const deletions: MediaDeletionBatchResponse['deletions'] = []
                for (const assetId of new Set(body.assetIds)) {
                    const result = await media.requestDeletion(params.projectId, assetId, user.id)
                    deletions.push({
                        assetId,
                        status: result.kind === 'requested' ? 'deletion_requested' : result.kind,
                    })
                }
                return { deletions }
            }
        )
        .delete(
            '/api/projects/:projectId/media/:assetId',
            {
                auth: true,
                params: mediaAssetParams,
                response: {
                    200: deletionResponse,
                    202: deletionResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'requestMediaDeletion',
                    summary: 'Archive a project media asset for deletion',
                    tags: ['Media'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }
                const result = await media.requestDeletion(
                    params.projectId,
                    params.assetId,
                    user.id
                )
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Media asset not found' },
                    })
                }
                if (result.kind === 'blocked') {
                    return status(409, {
                        error: {
                            code: 'media_in_use',
                            message: 'Media asset is still referenced by project content',
                        },
                    })
                }
                const response = {
                    status: 'deletion_requested' as const,
                    media: toMediaReferenceResponse(result.media),
                }
                return result.kind === 'requested' ? status(202, response) : response
            }
        )
        .post(
            '/api/projects/:projectId/media/:assetId/permanent',
            {
                auth: true,
                params: mediaAssetParams,
                response: {
                    200: Type.Object({ status: Type.Literal('deleted') }),
                    202: Type.Object({ status: Type.Literal('cleanup_pending') }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'permanentlyDeleteProjectMedia',
                    summary: 'Permanently delete a trashed project media asset',
                    tags: ['Media'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }

                const result = await media.permanentlyDeleteAsset(
                    params.projectId,
                    params.assetId,
                    user.id
                )
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Media asset not found in the trash',
                        },
                    })
                }
                if (result.kind === 'blocked') {
                    const backupInProgress = result.reason === 'backup_in_progress'
                    return status(409, {
                        error: {
                            code: backupInProgress ? 'media_backup_in_progress' : 'media_in_use',
                            message: backupInProgress
                                ? 'Media cannot be permanently deleted while a backup is running'
                                : 'Media asset is still referenced by project content',
                        },
                    })
                }
                if (result.kind === 'cleanup_pending') {
                    return status(202, { status: 'cleanup_pending' as const })
                }
                return { status: 'deleted' as const }
            }
        )
        .post(
            '/api/projects/:projectId/media/:assetId/restore',
            {
                auth: true,
                params: mediaAssetParams,
                response: {
                    200: restorationResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    410: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'restoreProjectMedia',
                    summary: 'Restore a project media asset from the trash',
                    tags: ['Media'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (media === undefined) return status(503, mediaUnavailableError())
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, forbiddenProjectMutation())
                }

                const result = await media.restoreDeletion(
                    params.projectId,
                    params.assetId,
                    user.id
                )
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Media asset not found in the trash' },
                    })
                }
                if (result.kind === 'expired') {
                    return status(410, {
                        error: {
                            code: 'media_deletion_expired',
                            message: 'The media retention period has expired',
                        },
                    })
                }
                if (result.kind === 'not_restorable') {
                    return status(409, {
                        error: {
                            code: 'media_not_restorable',
                            message: 'This media asset cannot be restored',
                        },
                    })
                }
                return {
                    status: 'restored' as const,
                    media: toMediaReferenceResponse(result.media),
                }
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof withUploads)['~Routes'] &
            (typeof withRetention)['~Routes'] &
            (typeof withMediaLibrary)['~Routes'] &
            (typeof withMediaReference)['~Routes']
    >(withMediaReference)
}

function mediaUnavailableError() {
    return {
        error: {
            code: 'media_unavailable',
            message: 'Media storage is not configured for this installation',
        },
    } as const
}

type MediaReservation = NonNullable<Awaited<ReturnType<MediaAssetStore['reserveUpload']>>>
type MediaReference = NonNullable<Awaited<ReturnType<MediaAssetStore['getAsset']>>>
type MediaAssetUsage = NonNullable<Awaited<ReturnType<MediaAssetStore['getAssetUsage']>>>

function toMediaUsageResponse(usage: MediaAssetUsage): MediaAssetUsageResponse {
    return {
        assetId: usage.assetId,
        active: usage.active.map(reference => ({
            ...reference,
            locations: [...reference.locations],
        })),
        history: usage.history.map(reference => ({
            ...reference,
            locations: [...reference.locations],
        })),
        designs: usage.designs.map(({ id, name }) => ({ id, name })),
        auditEventCount: usage.auditEventCount,
    }
}

/** Serializes one asset, normalizing AI provenance so clients always see both fields. */
function toMediaAssetResponse(asset: MediaReference['asset']): MediaAssetResponse {
    const generation = asset.generation ?? null
    return {
        ...asset,
        generation,
        generationKind: generation?.origin === 'ai-generated' ? 'ai' : null,
    }
}

function toReservationResponse(reservation: MediaReservation) {
    return {
        asset: toMediaAssetResponse(reservation.asset),
        representation: toRepresentationResponse(reservation.representation),
        intent: reservation.intent,
        upload: {
            intentId: reservation.intent.id,
            storeId: reservation.upload.storeId,
            maxBytes: reservation.upload.maxBytes,
            expectedSize: reservation.upload.expectedSize,
            contentType: reservation.upload.contentType,
        },
    }
}

export function toMediaReferenceResponse(reservation: MediaReference | MediaReservation) {
    const representations =
        'representations' in reservation
            ? reservation.representations
            : [reservation.representation]
    return {
        asset: toMediaAssetResponse(reservation.asset),
        representations: representations.map(toRepresentationResponse),
    }
}

function toRepresentationResponse(
    representation: MediaReservation['representation']
): Omit<MediaReservation['representation'], 'objectKey'> {
    return {
        id: representation.id,
        projectId: representation.projectId,
        assetId: representation.assetId,
        kind: representation.kind,
        sourceRepresentationId: representation.sourceRepresentationId,
        state: representation.state,
        storeId: representation.storeId,
        declaredContentType: representation.declaredContentType,
        detectedContentType: representation.detectedContentType,
        detectedFormat: representation.detectedFormat,
        family: representation.family,
        byteSize: representation.byteSize,
        sha256: representation.sha256,
        width: representation.width,
        height: representation.height,
        durationMs: representation.durationMs,
        pageCount: representation.pageCount,
        isAnimated: representation.isAnimated,
        processorId: representation.processorId,
        processorVersion: representation.processorVersion,
        recipeJson: representation.recipeJson,
        failureCode: representation.failureCode,
        failureMessage: representation.failureMessage,
        createdAt: representation.createdAt,
        updatedAt: representation.updatedAt,
    }
}

function mediaSettingsResponse(settings: {
    readonly maxSourceBytes: number | null
    readonly temporaryVideoRetentionMs: number
    readonly drawDesigns: boolean
}): Static<typeof mediaSettingsSchema> {
    return {
        drawDesigns: settings.drawDesigns,
        maxSourceBytes: settings.maxSourceBytes,
        temporaryVideoRetentionDays: Math.max(
            minimumTemporaryVideoRetentionDays,
            Math.round(settings.temporaryVideoRetentionMs / 86_400_000)
        ),
    }
}
