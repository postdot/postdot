import {
    sourceContentSchema,
    findPreset,
    isValidProjectTimeZone,
    normalizeTaxonomyLabel,
    type CsvColumnMapping,
} from '@postdot/core'
import {
    CsvImportReceiptConflictError,
    PostCompositionConflictError,
    type AccessStore,
    type TaxonomyStore,
} from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import type { createQuoteValidation } from '../../providers/quote-validation'
import type { MediaUrlImporter } from '../media/url-import'
import { MediaUrlImportError } from '../media/url-import'
import { apiKeyHasCapability } from './api-key-permissions'
import { accountChanged, canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { postImportTemplateDocument } from './csv-export'
import {
    csvImportTextPreview,
    importRowErrorMessage,
    MAX_CSV_BYTES,
    validateCsvImport,
    type ValidatedCsvImportRow,
} from './csv-import'
import { applyCsvMapping, detectCsvMapping, resolveCsvChannelNames } from './csv-mapping'
import { normalizeCsvHeader, parseCsvRecords } from './csv-parser'
import { copyFirstComments } from './duplicate-first-comments'
import {
    createPostBody,
    importPostsCsvBody,
    importPostsCsvDetectBody,
    importPostsCsvDetectResponseSchema,
    importPostsCsvResponseSchema,
    contentErrorResponse,
    errorResponse,
    postSchema,
    projectParams,
    deliveryModeDescription,
    publicationSchema,
    publicationSummarySchema,
    publicationEditorStateSchema,
} from './models'
import type { PublicationFirstCommentService } from './publication-first-comment-service'
import type { ProjectRealtimeHub } from './realtime-runtime'
import {
    findStructureWarnings,
    structureRefusal,
    structureWarningsSchema,
    structuredTextHeaders,
} from './structure-warnings'
import type { AuthenticatedElysia, ManualStore } from './types'

export interface PostRouteOptions {
    readonly projectChanges?: ProjectRealtimeHub
    readonly onWorkScheduled?: () => void
    readonly now?: () => number
    readonly quotes?: ReturnType<typeof createQuoteValidation>
    readonly firstComments?: Pick<PublicationFirstCommentService, 'get' | 'save'>
    readonly mediaUrlImporter?: MediaUrlImporter
    /** Tag lookup for CSV imports whose rows carry tag names. */
    readonly taxonomy?: Pick<TaxonomyStore, 'listProjectTags'>
}

/** The canonical import layout mapped onto itself for channel selections alone. */
const canonicalCsvMapping: CsvColumnMapping = {
    text: 'text',
    scheduledAt: 'scheduled_at',
    title: 'title',
    channels: 'channels',
    mediaUrl: 'media_url',
    link: 'link',
    tags: 'tags',
}

export function registerPostRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    options: PostRouteOptions = {}
) {
    const routeGroup1 = app
        .get(
            '/api/projects/:projectId/posts/:postId',
            {
                auth: true,
                detail: {
                    operationId: 'getSourcePost',
                    summary: 'Read the current source post revision',
                    tags: ['Posts'],
                },
                params: Type.Object({
                    projectId: Type.String({ minLength: 1 }),
                    postId: Type.String({ minLength: 1 }),
                }),
                query: Type.Object({ includePublications: Type.Optional(Type.Boolean()) }),
                response: {
                    200: Type.Object({
                        post: postSchema,
                        publications: Type.Optional(
                            Type.Array(
                                Type.Intersect([
                                    publicationSummarySchema,
                                    Type.Object({ replaced: Type.Boolean() }),
                                ])
                            )
                        ),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
            },
            async ({ params, query, user, status }) => {
                const post = await manualStore.getPost(params.projectId, params.postId, user.id)
                if (post === null)
                    return status(404, { error: { code: 'not_found', message: 'Post not found' } })
                if (!query.includePublications) return { post }
                const publications = await manualStore.listPostPublicationSummaries(
                    params.projectId,
                    params.postId,
                    user.id
                )
                return publications === null
                    ? status(404, { error: { code: 'not_found', message: 'Post not found' } })
                    : { post, publications }
            }
        )
        .patch(
            '/api/projects/:projectId/posts/:postId',
            {
                auth: true,
                headers: structuredTextHeaders,
                detail: {
                    operationId: 'savePostSource',
                    summary: 'Save the shared source without modifying destinations',
                    tags: ['Posts'],
                },
                params: Type.Object({
                    projectId: Type.String({ minLength: 1 }),
                    postId: Type.String({ minLength: 1 }),
                }),
                body: Type.Object({
                    expectedSourceRevision: Type.Integer({ minimum: 1 }),
                    sourceContent: sourceContentSchema,
                }),
                response: {
                    200: Type.Object({
                        post: postSchema,
                        structureWarnings: structureWarningsSchema,
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: contentErrorResponse,
                },
            },
            async ({ params, body, authMethod, request, user, status }) => {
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
                const publications =
                    (await manualStore.listPostPublicationSummaries(
                        params.projectId,
                        params.postId,
                        user.id
                    )) ?? []
                const structureWarnings = await findStructureWarnings(manualStore, {
                    projectId: params.projectId,
                    subjectId: user.id,
                    sourceText: body.sourceContent.body?.text,
                    candidates: publications
                        .filter(item => item.state === 'draft' || item.state === 'scheduled')
                        .map(item => ({
                            channelId: item.channelId,
                            deliveryMode: item.deliveryMode,
                        })),
                })
                const refusal = structureRefusal(request, user.id, body, structureWarnings)
                if (refusal) return status(422, refusal)
                const post = await manualStore.savePostSource({
                    ...params,
                    ...body,
                    subjectId: user.id,
                })
                return post === null
                    ? status(404, { error: { code: 'not_found', message: 'Post not found' } })
                    : { post, ...(structureWarnings.length > 0 ? { structureWarnings } : {}) }
            }
        )
        .put(
            '/api/projects/:projectId/posts/:postId/composition',
            {
                auth: true,
                headers: structuredTextHeaders,
                detail: {
                    operationId: 'savePostComposition',
                    summary: 'Save post text and channel drafts in one transaction',
                    tags: ['Posts'],
                    description:
                        'Requires editor access and publication:manage. Saves each listed draft against the resulting source revision without promoting content. Omitted targetContent preserves the current draft content. Revision conflicts return error.conflictingPublicationIds (all listed IDs for a source conflict). Delivery mode is stored on the publication and selected immutable target, not the draft; a different mode requires the destination move workflow. scheduledAt is applied publication state: a changed non-null time only reschedules an already scheduled publication, using existing future-time, running-job and cadence guards, and requires publication:dispatch. Scheduling a draft requires promotion; removing a schedule requires the existing lifecycle workflow. Omitted settings remain unchanged. A post is renamed when the headline of its shared text changes, unless its title was set apart from the headline. Pending approval requests are superseded exactly as for individual draft saves.',
                },
                params: Type.Object({
                    projectId: Type.String({ minLength: 1 }),
                    postId: Type.String({ minLength: 1 }),
                }),
                body: Type.Object({
                    includeSiblingEditors: Type.Optional(Type.Boolean()),
                    expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
                    expectedSourceRevision: Type.Integer({ minimum: 1 }),
                    sourceContent: Type.Optional(sourceContentSchema),
                    publications: Type.Array(
                        Type.Object({
                            publicationId: Type.String({ minLength: 1 }),
                            expectedRevision: Type.Integer({ minimum: 1 }),
                            targetContent: Type.Optional(
                                Type.Record(Type.String(), Type.Unknown())
                            ),
                            deliveryMode: Type.Optional(
                                Type.Union([Type.Literal('manual'), Type.Literal('automatic')])
                            ),
                            scheduledAt: Type.Optional(
                                Type.Union([Type.Integer({ minimum: 0 }), Type.Null()])
                            ),
                        }),
                        { maxItems: 100 }
                    ),
                }),
                response: {
                    200: Type.Object({
                        post: postSchema,
                        publications: Type.Array(publicationEditorStateSchema),
                        structureWarnings: structureWarningsSchema,
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: Type.Object({
                        error: Type.Object({
                            code: Type.String(),
                            message: Type.String(),
                            conflictingPublicationIds: Type.Optional(Type.Array(Type.String())),
                        }),
                    }),
                    422: contentErrorResponse,
                },
            },
            async ({ params, body, authMethod, apiKeyPermissions, request, user, status }) => {
                if (body.expectedUserId !== undefined && body.expectedUserId !== user.id)
                    return status(409, accountChanged())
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
                if (
                    authMethod === 'user_api_key' &&
                    body.publications.some(item => item.scheduledAt != null) &&
                    !apiKeyHasCapability(
                        apiKeyPermissions === undefined ? {} : apiKeyPermissions,
                        'publication:dispatch'
                    )
                ) {
                    return status(403, {
                        error: {
                            code: 'insufficient_api_key_permissions',
                            message: 'Rescheduling a publication requires publication:dispatch',
                        },
                    })
                }
                const structureWarnings = await findStructureWarnings(manualStore, {
                    projectId: params.projectId,
                    subjectId: user.id,
                    sourceText: body.sourceContent?.body?.text,
                    candidates: body.publications.map(item => ({
                        publicationId: item.publicationId,
                        targetContent: item.targetContent,
                    })),
                })
                const refusal = structureRefusal(request, user.id, body, structureWarnings)
                if (refusal) return status(422, refusal)
                try {
                    const result = await manualStore.savePostComposition({
                        ...params,
                        ...body,
                        subjectId: user.id,
                    })
                    if (result === null)
                        return status(404, {
                            error: { code: 'not_found', message: 'Post not found' },
                        })
                    for (const editor of result.publications) {
                        options.projectChanges?.publishDraftChange?.({
                            projectId: params.projectId,
                            postId: params.postId,
                            publicationId: editor.publication.id,
                            sourceChanged: result.sourceChanged,
                        })
                    }
                    if (body.publications.some(item => item.scheduledAt != null))
                        options.onWorkScheduled?.()
                    return {
                        post: result.post,
                        publications: result.publications,
                        ...(structureWarnings.length > 0 ? { structureWarnings } : {}),
                    }
                } catch (error) {
                    if (error instanceof PostCompositionConflictError) {
                        return status(409, {
                            error: {
                                code: error.code,
                                message: error.message,
                                conflictingPublicationIds: [...error.conflictingPublicationIds],
                            },
                        })
                    }
                    throw error
                }
            }
        )
        .post(
            '/api/projects/:projectId/posts/:postId/cancel',
            {
                auth: true,
                detail: {
                    operationId: 'cancelPost',
                    summary: 'Cancel every scheduled channel of a post',
                    tags: ['Posts'],
                    description:
                        'Cancels, in one transaction, every publication of the post that is still scheduled. Drafts, published and failed channels are left as they are, and nothing is deleted: the cancelled publications stay in the post history. Pass expectedPublicationIds (the scheduled channels the person confirmed) to refuse with write_conflict when that set changed meanwhile. A channel being delivered right now refuses the whole request with invalid_transition. API keys need publication:dispatch.',
                },
                params: Type.Object({
                    projectId: Type.String({ minLength: 1 }),
                    postId: Type.String({ minLength: 1 }),
                }),
                body: Type.Optional(
                    Type.Object({
                        expectedPublicationIds: Type.Optional(
                            Type.Array(Type.String({ minLength: 1 }), {
                                maxItems: 100,
                                uniqueItems: true,
                            })
                        ),
                    })
                ),
                response: {
                    200: Type.Object({ publications: Type.Array(publicationSchema) }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
            },
            async ({ params, body, authMethod, user, status }) => {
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
                const publications = await manualStore.cancelPostPublications({
                    ...params,
                    subjectId: user.id,
                    expectedPublicationIds: body?.expectedPublicationIds,
                })
                if (publications === null)
                    return status(404, { error: { code: 'not_found', message: 'Post not found' } })
                if (publications.length > 0) options.onWorkScheduled?.()
                return { publications }
            }
        )
        .post(
            '/api/projects/:projectId/posts/:postId/duplicate',
            {
                auth: true,
                detail: {
                    operationId: 'duplicatePost',
                    summary: 'Start a new post from an existing one',
                    tags: ['Posts'],
                    description:
                        'Creates a new post with the same text and one unscheduled draft per channel that is still active, carrying the content that channel had (its latest draft, otherwise the version it scheduled or published). The original post, its publications and their history are unchanged. Use it to reuse a cancelled or published post. API keys need publication:manage.',
                },
                params: Type.Object({
                    projectId: Type.String({ minLength: 1 }),
                    postId: Type.String({ minLength: 1 }),
                }),
                body: Type.Optional(
                    Type.Object({
                        locale: Type.Optional(
                            Type.Union([
                                Type.Literal('en'),
                                Type.Literal('fr'),
                                Type.Literal('es'),
                                Type.Literal('de'),
                                Type.Literal('it'),
                                Type.Literal('pt'),
                                Type.Literal('nl'),
                                Type.Literal('pl'),
                                Type.Literal('ja'),
                                Type.Literal('zh'),
                                Type.Literal('ko'),
                                Type.Literal('id'),
                                Type.Literal('ru'),
                                Type.Literal('tr'),
                                Type.Literal('vi'),
                                Type.Literal('th'),
                                Type.Literal('hi'),
                                Type.Literal('pt-pt'),
                                Type.Literal('ar'),
                                Type.Literal('fa'),
                                Type.Literal('ur'),
                            ])
                        ),
                    })
                ),
                response: {
                    201: Type.Object({
                        post: postSchema,
                        publications: Type.Array(publicationSchema),
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
            },
            async ({ body, params, authMethod, user, status }) => {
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
                const result = await manualStore.duplicatePost({
                    ...params,
                    subjectId: user.id,
                    locale: body?.locale,
                })
                if (result.kind === 'not_found')
                    return status(404, { error: { code: 'not_found', message: 'Post not found' } })
                if (result.kind === 'no_channels')
                    return status(409, {
                        error: {
                            code: 'invalid_transition',
                            message: 'None of this post’s channels is active any more',
                        },
                    })
                await copyFirstComments(options.firstComments, {
                    projectId: params.projectId,
                    subjectId: user.id,
                    pairs: result.copiedFrom,
                })
                return status(201, { post: result.post, publications: [...result.publications] })
            }
        )
        .post(
            '/api/projects/:projectId/posts/:postId/destinations',
            {
                auth: true,
                headers: structuredTextHeaders,
                detail: {
                    operationId: 'addPostDestinationDrafts',
                    summary: 'Add unscheduled destination drafts to an existing source post',
                    tags: ['Posts'],
                },
                params: Type.Object({
                    projectId: Type.String({ minLength: 1 }),
                    postId: Type.String({ minLength: 1 }),
                }),
                body: Type.Object({
                    expectedSourceRevision: Type.Integer({ minimum: 1 }),
                    confirmExistingChannels: Type.Optional(Type.Boolean()),
                    publications: Type.Array(
                        Type.Object({
                            channelId: Type.String({ minLength: 1 }),
                            deliveryMode: Type.Optional(
                                Type.Union([Type.Literal('manual'), Type.Literal('automatic')], {
                                    description: deliveryModeDescription,
                                })
                            ),
                        }),
                        { minItems: 1, maxItems: 100 }
                    ),
                }),
                response: {
                    201: Type.Object({
                        post: postSchema,
                        publications: Type.Array(publicationSchema),
                        structureWarnings: structureWarningsSchema,
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: contentErrorResponse,
                },
            },
            async ({ params, body, authMethod, request, user, status }) => {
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
                const source = await manualStore.getPost(params.projectId, params.postId, user.id)
                const structureWarnings = await findStructureWarnings(manualStore, {
                    projectId: params.projectId,
                    subjectId: user.id,
                    sourceText: source?.sourceContent.body?.text,
                    candidates: body.publications,
                })
                const refusal = structureRefusal(request, user.id, body, structureWarnings)
                if (refusal) return status(422, refusal)
                const result = await manualStore.addPostDestinations({
                    ...params,
                    ...body,
                    subjectId: user.id,
                })
                return result === null
                    ? status(404, { error: { code: 'not_found', message: 'Post not found' } })
                    : status(201, {
                          post: result.post,
                          publications: [...result.publications],
                          ...(structureWarnings.length > 0 ? { structureWarnings } : {}),
                      })
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .post(
            '/api/projects/:projectId/posts/import-csv/detect',
            {
                auth: true,
                body: importPostsCsvDetectBody,
                params: projectParams,
                response: {
                    200: importPostsCsvDetectResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    413: errorResponse,
                },
                detail: {
                    operationId: 'detectProjectPostsCsvMapping',
                    summary: 'Detect column mapping and date format of a CSV before import',
                    tags: ['Posts'],
                    description:
                        'Reads the CSV headers and sample rows, then returns the detected column mapping (which header holds text, date, channels, media URL, link, tags), any matching known preset (hootsuite, metricool), the detected date format (iso, us, eu) and whether it is ambiguous, the distinct channel values found, and the data row count. Use this to build a mapping UI before calling the import endpoint. Requires project read access.',
                },
            },
            async ({ body, params, status, user }) => {
                const channels = await manualStore.listChannels(params.projectId, user.id)
                if (channels === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                if (new TextEncoder().encode(body.csv).length > MAX_CSV_BYTES) {
                    return status(413, {
                        error: {
                            code: 'payload_too_large',
                            message: 'The CSV exceeds the 512 KiB limit for one import.',
                        },
                    })
                }
                const detection = detectCsvMapping(body.csv)
                if ('error' in detection) {
                    return status(400, {
                        error: { code: 'invalid_input', message: detection.error },
                    })
                }
                return {
                    headers: [...detection.headers],
                    detected: detection.detected,
                    preset:
                        detection.preset === null
                            ? null
                            : {
                                  id: detection.preset.id,
                                  label: detection.preset.label,
                                  verified: detection.preset.verified,
                              },
                    dateFormat: detection.dateFormat,
                    dateFormatAmbiguous: detection.dateFormatAmbiguous,
                    channelValues: [...detection.channelValues],
                    rowCount: detection.rowCount,
                }
            }
        )
        .post(
            '/api/projects/:projectId/posts/import-csv',
            {
                auth: true,
                body: importPostsCsvBody,
                params: projectParams,
                response: {
                    200: importPostsCsvResponseSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    413: errorResponse,
                },
                detail: {
                    operationId: 'importProjectPostsCsv',
                    summary: 'Import posts from CSV content as drafts or scheduled posts',
                    tags: ['Posts'],
                    description:
                        'Creates one post per valid row through the normal creation rules. The CSV needs a text header. The optional channels header names channels by name or ID, separated by commas or semicolons. Rows without a channels value use defaultChannelIds. The optional scheduled_at header holds an ISO 8601 date and time, read as UTC when it has no offset. A row with scheduled_at is scheduled; without it the post is a draft. Channels that publish automatically deliver at the scheduled time; channels published by hand stay manual. Every row needs at least one channel. At most 100 rows and 512 KiB per import. API keys need publication:manage; creating scheduled rows also requires publication:dispatch. With dryRun true, every row is validated and nothing is created. A failed row never stops the other rows, and the response reports each row. Pass importId to make a retry after a lost response safe: resend the same CSV in the same row order with the same importId within 30 days and each finished row reports the post its first attempt created instead of creating a second one, a row another request is importing right now reports status in_progress, and a corrected failed row retries under the same id. A fresh importId imports the same file again on purpose.',
                },
            },
            async ({ apiKeyPermissions, authMethod, body, params, status, user }) => {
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
                if (body.expectedUserId !== undefined && body.expectedUserId !== user.id) {
                    return status(409, accountChanged())
                }
                if (new TextEncoder().encode(body.csv).length > MAX_CSV_BYTES) {
                    return status(413, {
                        error: {
                            code: 'payload_too_large',
                            message: 'The CSV exceeds the 512 KiB limit for one import.',
                        },
                    })
                }
                const channels = await manualStore.listChannels(params.projectId, user.id)
                if (channels === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }

                const importId = body.importId?.trim() ?? ''
                if (body.importId !== undefined && importId === '') {
                    return status(400, {
                        error: {
                            code: 'invalid_input',
                            message:
                                'importId must not be blank. Send a stable id for this import, or omit it.',
                        },
                    })
                }

                if (body.timeZone !== undefined && !isValidProjectTimeZone(body.timeZone)) {
                    return status(400, {
                        error: {
                            code: 'invalid_input',
                            message: `Unknown time zone "${body.timeZone}". Use an IANA time zone such as Europe/Paris.`,
                        },
                    })
                }

                // Explicitly selected channel IDs must name active channels
                // in this project; a CSV never widens that trust.
                if (body.channelNameToId !== undefined) {
                    for (const [sourceName, channelId] of Object.entries(body.channelNameToId)) {
                        const channel = channels.find(item => item.id === channelId)
                        if (channel === undefined) {
                            return status(400, {
                                error: {
                                    code: 'invalid_input',
                                    message: `channelNameToId maps "${sourceName}" to "${channelId}", which is not a channel in this project.`,
                                },
                            })
                        }
                        if (channel.state !== 'active') {
                            return status(400, {
                                error: {
                                    code: 'invalid_input',
                                    message: `channelNameToId maps "${sourceName}" to channel "${channel.name}", which is not active.`,
                                },
                            })
                        }
                    }
                }

                // When a preset, an explicit mapping or explicit channel
                // selections are provided, rewrite the source CSV into
                // Postdot's canonical column layout first.
                let effectiveCsv = body.csv
                const preset = body.preset !== undefined ? findPreset(body.preset) : undefined
                if (body.preset !== undefined && preset === undefined) {
                    return status(400, {
                        error: {
                            code: 'invalid_input',
                            message: `Unknown preset "${body.preset}".`,
                        },
                    })
                }
                const wantsMapping =
                    preset !== undefined ||
                    body.mapping !== undefined ||
                    body.channelNameToId !== undefined
                if (wantsMapping) {
                    // An explicit user mapping stands as given (a null field
                    // ignores that column); a preset supplies the mapping
                    // only when the caller sent none. Channel selections
                    // alone rewrite the canonical layout onto itself.
                    const mapping: CsvColumnMapping =
                        body.mapping ?? preset?.mapping ?? canonicalCsvMapping
                    const dateFormat = body.dateFormat
                    const timeColumn =
                        body.timeColumn !== undefined
                            ? body.timeColumn
                            : (preset?.timeColumn ?? null)
                    // An explicit channel column beats preset network flags.
                    const channelMode =
                        body.mapping?.channels != null
                            ? 'column'
                            : (preset?.channelMode ?? 'column')
                    const networkFlagColumns =
                        channelMode === 'network-flags' ? (preset?.networkFlagColumns ?? []) : []

                    let timeZone = body.timeZone
                    if (timeZone === undefined) {
                        const project = await manualStore.getProject(params.projectId)
                        if (project === null) {
                            return status(404, {
                                error: { code: 'not_found', message: 'Project not found' },
                            })
                        }
                        timeZone = project.timeZone
                    }

                    // Map network flag columns to channels. A flag that names
                    // several project channels (or an inactive one) rejects
                    // the import instead of silently picking a channel.
                    const flagMap: Record<string, string> = {}
                    if (channelMode === 'network-flags' && networkFlagColumns.length > 0) {
                        let presentHeaders: readonly string[] = []
                        try {
                            presentHeaders = (parseCsvRecords(body.csv)[0] ?? []).map(
                                normalizeCsvHeader
                            )
                        } catch {
                            presentHeaders = []
                        }
                        for (const flagCol of networkFlagColumns) {
                            if (!presentHeaders.includes(normalizeCsvHeader(flagCol))) continue
                            const matches = channels.filter(
                                c => c.name.trim().toLowerCase() === flagCol.trim().toLowerCase()
                            )
                            if (matches.length > 1) {
                                return status(400, {
                                    error: {
                                        code: 'invalid_input',
                                        message: `The network flag "${flagCol}" matches ${matches.length} channels named "${flagCol}". Archive or rename the extra channels, then import again.`,
                                    },
                                })
                            }
                            if (matches.length === 1) {
                                if (matches[0]!.state !== 'active') {
                                    return status(400, {
                                        error: {
                                            code: 'invalid_input',
                                            message: `The network flag "${flagCol}" matches channel "${matches[0]!.name}", which is not active.`,
                                        },
                                    })
                                }
                                flagMap[flagCol] = matches[0]!.id
                            }
                        }
                    }

                    // Resolve source channel names, then let the caller's
                    // explicit selections override auto-resolution and flags.
                    let resolvedMap: Readonly<Record<string, string>> = {}
                    if (channelMode === 'column' && mapping.channels !== null) {
                        resolvedMap = resolveCsvChannelNames(
                            body.csv,
                            mapping.channels,
                            channels.map(c => ({ id: c.id, name: c.name }))
                        ).resolved
                    }
                    const channelNameToId: Readonly<Record<string, string>> = {
                        ...flagMap,
                        ...resolvedMap,
                        ...body.channelNameToId,
                    }

                    const applied = applyCsvMapping(body.csv, {
                        mapping,
                        dateFormat,
                        timeColumn,
                        channelMode,
                        networkFlagColumns,
                        channelNameToId,
                        timeZone,
                    })
                    if (!applied.ok) {
                        return status(400, {
                            error: {
                                code: 'invalid_input',
                                message: applied.error ?? 'The CSV mapping failed.',
                            },
                        })
                    }
                    effectiveCsv = applied.csv!
                }

                const validated = validateCsvImport({
                    csv: effectiveCsv,
                    channels,
                    defaultChannelIds: body.defaultChannelIds,
                    now: (options.now ?? Date.now)(),
                })
                if (!validated.ok) {
                    return status(400, {
                        error: { code: 'invalid_input', message: validated.error },
                    })
                }
                const dryRun = body.dryRun ?? false
                // Receipts make a lost response safe to retry: each row is
                // claimed under the import id before any external work, and
                // its success commits inside the post-creation transaction.
                // A preview claims nothing, and without an import id the
                // import keeps its remembered-nothing behaviour.
                const receiptsActive = importId !== '' && !dryRun
                if (receiptsActive) await manualStore.purgeExpiredCsvImportReceipts()
                const scheduledRows = validated.rows.filter(
                    row => 'prepared' in row && row.prepared.scheduledAt !== null
                )
                if (
                    !dryRun &&
                    authMethod === 'user_api_key' &&
                    scheduledRows.length > 0 &&
                    !apiKeyHasCapability(
                        apiKeyPermissions === undefined ? {} : apiKeyPermissions,
                        'publication:dispatch'
                    )
                ) {
                    return status(403, {
                        error: {
                            code: 'insufficient_api_key_permissions',
                            message: 'Scheduling a publication requires publication:dispatch',
                        },
                    })
                }

                const rows: {
                    rowNumber: number
                    status: 'valid' | 'created' | 'error' | 'in_progress'
                    error?: string
                    errorCode?: string
                    resolvedChannels: { id: string; name: string }[]
                    scheduledAt: number | null
                    textPreview: string
                    postId?: string
                    replayed?: boolean
                }[] = []
                let createdCount = 0
                let failedCount = 0

                // Tag names resolve against existing project tags only, in
                // preview and real import alike: resolving writes nothing,
                // and an unknown name fails its row instead of being dropped.
                const needsTags = validated.rows.some(
                    row =>
                        'prepared' in row &&
                        row.prepared.tagNames !== undefined &&
                        row.prepared.tagNames.length > 0
                )
                let projectTags: readonly {
                    readonly id: string
                    readonly normalizedName: string
                    readonly state: string
                }[] = []
                if (needsTags && options.taxonomy !== undefined) {
                    projectTags =
                        (await options.taxonomy.listProjectTags({
                            projectId: params.projectId,
                            subjectId: user.id,
                        })) ?? []
                }
                const resolveTagIds = (
                    tagNames: readonly string[]
                ): { readonly tagIds: readonly string[] } | { readonly error: string } => {
                    if (options.taxonomy === undefined) {
                        return {
                            error: 'This row has tags, but tags cannot be imported here. Import the row without the tags column.',
                        }
                    }
                    const tagIds: string[] = []
                    for (const name of tagNames) {
                        let normalizedName: string
                        try {
                            normalizedName = normalizeTaxonomyLabel(name).normalizedName
                        } catch {
                            return {
                                error: `Unknown tag "${name}". Create the tag in this project first.`,
                            }
                        }
                        const matches = projectTags.filter(
                            tag => tag.normalizedName === normalizedName && tag.state === 'active'
                        )
                        if (matches.length === 0) {
                            return {
                                error: `Unknown tag "${name}". Create the tag in this project first.`,
                            }
                        }
                        if (matches.length > 1) {
                            return {
                                error: `Tag "${name}" matches more than one tag in this project.`,
                            }
                        }
                        if (!tagIds.includes(matches[0]!.id)) tagIds.push(matches[0]!.id)
                    }
                    return { tagIds }
                }

                const mediaImporterMissing = {
                    error: 'This row has a media URL, but media imports are not available. Download the file from the source tool and attach it manually.',
                    errorCode: 'media_importer_missing',
                }

                for (const row of validated.rows as readonly ValidatedCsvImportRow[]) {
                    const base =
                        'prepared' in row
                            ? {
                                  rowNumber: row.prepared.rowNumber,
                                  resolvedChannels: row.prepared.channels.map(({ id, name }) => ({
                                      id,
                                      name,
                                  })),
                                  scheduledAt: row.prepared.scheduledAt,
                                  textPreview: csvImportTextPreview(row.prepared.text),
                              }
                            : {
                                  rowNumber: row.rowNumber,
                                  resolvedChannels: row.resolvedChannels.map(({ id, name }) => ({
                                      id,
                                      name,
                                  })),
                                  scheduledAt: row.scheduledAt,
                                  textPreview: row.textPreview,
                              }
                    // Claim the row before anything else. A receipt from an
                    // earlier attempt that committed replays its post; a row
                    // another live request owns reports in progress. Either
                    // way this request creates nothing for the row.
                    let ownershipToken: string | null = null
                    if (receiptsActive) {
                        const claim = await manualStore.claimCsvImportReceipt({
                            projectId: params.projectId,
                            importId,
                            rowIndex: row.rowNumber - 2,
                        })
                        if (claim.kind === 'succeeded') {
                            createdCount++
                            rows.push({
                                ...base,
                                status: 'created',
                                postId: claim.postId,
                                replayed: true,
                            })
                            continue
                        }
                        if (claim.kind === 'in_progress') {
                            failedCount++
                            rows.push({ ...base, status: 'in_progress' })
                            continue
                        }
                        ownershipToken = claim.ownershipToken
                    }
                    // Records this attempt's failure on its receipt, fenced
                    // by the claim token. If the row was taken over meanwhile,
                    // the newer attempt owns the outcome and this row reports
                    // in progress instead of the stale error.
                    const failClaimedRow = async (error: string, errorCode?: string) => {
                        failedCount++
                        if (ownershipToken !== null) {
                            const recorded = await manualStore.failCsvImportReceipt({
                                projectId: params.projectId,
                                importId,
                                rowIndex: row.rowNumber - 2,
                                ownershipToken,
                                error,
                            })
                            if (!recorded) {
                                rows.push({ ...base, status: 'in_progress' })
                                return
                            }
                        }
                        rows.push({
                            ...base,
                            status: 'error',
                            error,
                            ...(errorCode === undefined ? {} : { errorCode }),
                        })
                    }

                    if (!('prepared' in row)) {
                        await failClaimedRow(row.error)
                        continue
                    }
                    const { prepared } = row

                    let tagIds: readonly string[] = []
                    if (prepared.tagNames !== undefined && prepared.tagNames.length > 0) {
                        const resolvedTags = resolveTagIds(prepared.tagNames)
                        if ('error' in resolvedTags) {
                            await failClaimedRow(resolvedTags.error)
                            continue
                        }
                        tagIds = resolvedTags.tagIds
                    }

                    if (dryRun) {
                        // Preview never fetches a media URL. A missing
                        // importer is known locally, so it is reported here
                        // too; with an importer the row previews as valid.
                        if (
                            prepared.mediaUrl !== undefined &&
                            options.mediaUrlImporter === undefined
                        ) {
                            failedCount++
                            rows.push({ ...base, status: 'error', ...mediaImporterMissing })
                            continue
                        }
                        rows.push({ ...base, status: 'valid' })
                        continue
                    }

                    // Import any media URL mapped for this row before creating
                    // the post. Missing, pending and failed imports fail the
                    // row with a structured code instead of losing the media.
                    const mediaAssetIds: string[] = []
                    if (prepared.mediaUrl !== undefined) {
                        if (options.mediaUrlImporter === undefined) {
                            await failClaimedRow(
                                mediaImporterMissing.error,
                                mediaImporterMissing.errorCode
                            )
                            continue
                        }
                        try {
                            const imported = await options.mediaUrlImporter.importUrl({
                                projectId: params.projectId,
                                subjectId: user.id,
                                url: prepared.mediaUrl,
                            })
                            if (imported.kind === 'pending') {
                                await failClaimedRow(
                                    'The media at this URL is still being imported. Import the row again once it is ready.',
                                    'media_url_pending'
                                )
                                continue
                            }
                            if (imported.kind === 'failed') {
                                await failClaimedRow(
                                    imported.reservation.asset.failureMessage ??
                                        'The media URL could not be imported.',
                                    'media_url_failed'
                                )
                                continue
                            }
                            mediaAssetIds.push(imported.reservation.asset.id)
                        } catch (error) {
                            if (error instanceof MediaUrlImportError) {
                                const message =
                                    error.code === 'media_url_unavailable' ||
                                    error.code === 'media_url_http_error'
                                        ? 'The media URL has expired or is no longer reachable. Download the file from the source tool and attach it manually.'
                                        : error.message
                                await failClaimedRow(message, error.code)
                            } else {
                                await failClaimedRow(
                                    importRowErrorMessage(error),
                                    'media_import_failed'
                                )
                            }
                            continue
                        }
                    }

                    // The media fetch above ran outside any transaction and
                    // may have outlived the claim lease. Renew the lease,
                    // fenced by the claim token, before creating: a lapsed
                    // lease means the row is reclaimable and this attempt
                    // must stop instead of racing its replacement.
                    if (ownershipToken !== null) {
                        const renewed = await manualStore.touchCsvImportReceipt({
                            projectId: params.projectId,
                            importId,
                            rowIndex: prepared.rowNumber - 2,
                            ownershipToken,
                        })
                        if (!renewed) {
                            failedCount++
                            rows.push({ ...base, status: 'in_progress' })
                            continue
                        }
                    }

                    try {
                        const created = await manualStore.createPost({
                            projectId: params.projectId,
                            subjectId: user.id,
                            title: prepared.title,
                            sourceContent: {
                                body: { text: prepared.text, format: 'plain_text' },
                                media: mediaAssetIds.map(assetId => ({ assetId })),
                            },
                            publications: prepared.channels.map(channel => ({
                                channelId: channel.id,
                                deliveryMode:
                                    channel.executionMode === 'manual' ? 'manual' : 'automatic',
                                scheduledAt: prepared.scheduledAt,
                                ...(tagIds.length > 0 ? { tagIds } : {}),
                            })),
                            ...(ownershipToken === null
                                ? {}
                                : {
                                      importReceipt: {
                                          importId,
                                          rowIndex: prepared.rowNumber - 2,
                                          ownershipToken,
                                      },
                                  }),
                        })
                        if (created === null) throw new Error('Project not found')
                        createdCount++
                        rows.push({ ...base, status: 'created', postId: created.post.id })
                    } catch (error) {
                        if (error instanceof CsvImportReceiptConflictError) {
                            // Taken over mid-creation: the transaction rolled
                            // this attempt's post back, so nothing duplicated
                            // and the newer owner decides the row.
                            failedCount++
                            rows.push({ ...base, status: 'in_progress' })
                            continue
                        }
                        await failClaimedRow(importRowErrorMessage(error))
                    }
                }
                if (createdCount > 0) options.onWorkScheduled?.()
                return { dryRun, createdCount, failedCount, rows }
            }
        )
        .get(
            '/api/projects/:projectId/posts/import/template.csv',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: Type.String(),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'downloadPostImportTemplateCsv',
                    summary: 'Download the Bulk CSV import template for this project',
                    tags: ['Posts'],
                    description:
                        'Returns the canonical CSV a person edits before importing posts: the text, channels, scheduled_at and title headers the import reads, then one example row. The example is a draft with no scheduled time, and it names the first active channel of the project so the file passes validation as it stands. The file is UTF-8, sent as text/csv; charset=utf-8, and is never cached. Reading needs project:read access.',
                },
            },
            async ({ params, set, status, user }) => {
                const channels = await manualStore.listChannels(params.projectId, user.id)
                if (channels === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                set.headers['content-type'] = 'text/csv; charset=utf-8'
                set.headers['content-disposition'] =
                    'attachment; filename="postdot-import-template.csv"'
                set.headers['cache-control'] = 'no-store'
                return postImportTemplateDocument(
                    channels.find(channel => channel.state === 'active')?.name
                )
            }
        )
        .post(
            '/api/projects/:projectId/posts',
            {
                auth: true,
                body: createPostBody,
                params: projectParams,
                headers: structuredTextHeaders,
                response: {
                    201: Type.Object({
                        post: postSchema,
                        publications: Type.Array(publicationSchema),
                        structureWarnings: structureWarningsSchema,
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: contentErrorResponse,
                },
                detail: {
                    operationId: 'createPost',
                    summary: 'Create a source post and its publications',
                    tags: ['Posts'],
                    description:
                        'Omitting scheduledAt creates unscheduled destination drafts. Setting planned with scheduledAt creates a Planned publication instead of a Scheduled one: dated and visible, but it never publishes and never counts against cadence until somebody confirms it, and it needs no dispatch capability. API keys need publication:manage; supplying scheduledAt without planned, or publishNow, also requires publication:dispatch. Target content must match the chosen channel profile. The examples use placeholder channel IDs that must be replaced. Never write a thread as one text with markers such as [Post 1/3], [Reply] or [Quote ...]: put the first message in the text, the next ones in targetContent.thread, a reply in the first comment, and a quote from another account in a separate post on that account’s channel. When the text has such markers on a channel with threads, the response carries structureWarnings with the proposed split; strict callers receive a 422 before the write and can acknowledge the warnings to keep intentional single-post text.',
                },
            },
            async ({ apiKeyPermissions, authMethod, body, params, request, status, user }) => {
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
                if (body.expectedUserId !== undefined && body.expectedUserId !== user.id) {
                    return status(409, accountChanged())
                }

                if (
                    authMethod === 'user_api_key' &&
                    body.publications.some(
                        publication =>
                            publication.publishNow === true ||
                            (publication.scheduledAt != null && publication.planned !== true)
                    ) &&
                    !apiKeyHasCapability(
                        apiKeyPermissions === undefined ? {} : apiKeyPermissions,
                        'publication:dispatch'
                    )
                ) {
                    return status(403, {
                        error: {
                            code: 'insufficient_api_key_permissions',
                            message: 'Scheduling a publication requires publication:dispatch',
                        },
                    })
                }
                const deliveryDefaults = body.publications.some(
                    publication => publication.deliveryMode === undefined
                )
                    ? new Map(
                          (await manualStore.listChannels(params.projectId, user.id))?.map(
                              channel => [channel.id, channel.defaultDeliveryMode]
                          )
                      )
                    : undefined
                for (const publication of body.publications) {
                    if (
                        (publication.publishNow === true || publication.scheduledAt != null) &&
                        (publication.deliveryMode ??
                            deliveryDefaults?.get(publication.channelId)) === 'automatic'
                    )
                        await options.quotes?.checkContent(
                            params.projectId,
                            publication.channelId,
                            user.id,
                            publication.targetContent
                        )
                }
                const structureWarnings = await findStructureWarnings(manualStore, {
                    projectId: params.projectId,
                    subjectId: user.id,
                    sourceText: body.sourceContent.body?.text,
                    candidates: body.publications,
                })
                const refusal = structureRefusal(request, user.id, body, structureWarnings)
                if (refusal) return status(422, refusal)
                const created = await manualStore.createPost({
                    projectId: params.projectId,
                    subjectId: user.id,
                    submissionId: body.submissionId,
                    title: body.title,
                    sourceContent: body.sourceContent,
                    publications: body.publications,
                    cadenceConfirmation: body.cadenceConfirmation,
                    composerDraft: body.composerDraft,
                })
                if (created === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                options.onWorkScheduled?.()
                return status(201, {
                    post: created.post,
                    publications: [...created.publications],
                    ...(structureWarnings.length > 0 ? { structureWarnings } : {}),
                })
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] & (typeof routeGroup2)['~Routes']
    >(routeGroup2)
}
