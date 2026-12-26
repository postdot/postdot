import { DomainInvariantError, publishedLinkDecision } from '@postdot/core'
import type { AccessStore, PublicationDestinationState } from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import type { createQuoteValidation } from '../../providers/quote-validation'
import { apiKeyHasCapability } from './api-key-permissions'
import { accountChanged, canAccessProjectRole, forbiddenProjectMutation } from './authorization'
import { publicationCsvDocument } from './csv-export'
import { parseImportTimestamp } from './csv-import'
import { copyFirstComments } from './duplicate-first-comments'
import {
    duePublicationSchema,
    contentErrorResponse,
    errorResponse,
    invalidPublishedLink,
    projectParams,
    publicationCsvExportQuery,
    publicationParams,
    publicationEditorStateSchema,
    publicationListQuery,
    publicationComposerDraftResponseSchema,
    publicationComposerDraftSchema,
    publicationSchema,
    publicationSummaryPageSchema,
    parsePublicationTagFilter,
    publishPublicationBody,
    reconcilePublicationBody,
    promotePublicationDraftBody,
    adoptPublicationDraftProfileBody,
    publicationWorkingDraftSchema,
    rebasePublicationDraftBody,
    bulkEditPublicationsBody,
    bulkEditRefusalSchema,
    cancelPublicationsBody,
    deleteDraftPublicationResponseSchema,
    duplicateDraftPublicationResponseSchema,
    reschedulePublicationsBody,
    savePublicationDraftBody,
    savePublicationComposerDraftBody,
    publicationApprovalRequestSchema,
    publicationApprovalRequestsResponseSchema,
    submitPublicationForApprovalBody,
    approvePublicationRequestBody,
    rejectPublicationRequestBody,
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

const destinationStateSchema = Type.Unsafe<PublicationDestinationState>(
    Type.Object({
        revision: Type.Integer({ minimum: 0 }),
        confirmedRevision: Type.Integer({ minimum: 0 }),
        requiresConfirmation: Type.Boolean(),
        connected: Type.Boolean(),
        current: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
        history: Type.Array(
            Type.Object({
                id: Type.String(),
                createdAt: Type.Integer(),
                destination: Type.Union([Type.Record(Type.String(), Type.Unknown()), Type.Null()]),
            })
        ),
    })
)

export interface PublicationRouteOptions {
    readonly projectChanges?: ProjectRealtimeHub
    readonly onWorkScheduled?: () => void
    readonly quotes?: ReturnType<typeof createQuoteValidation>
    readonly firstComments?: Pick<PublicationFirstCommentService, 'get' | 'save'>
}

/** The filename a browser saves the publication export under. */
const publicationCsvFilename = 'postdot-publications.csv'

function invalidExportBound(value: string, bound: 'from' | 'to') {
    return {
        error: {
            code: 'invalid_input',
            message: `"${value}" is not a valid ISO 8601 ${bound === 'from' ? 'start' : 'end'} date. Use a date like 2026-02-01 or a date-time like 2026-02-01T09:00:00Z.`,
        },
    } as const
}

export function registerPublicationRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    manualStore: ManualStore,
    access: AccessStore,
    options: PublicationRouteOptions = {}
) {
    const timingSchema = Type.Object({
        scheduledAt: Type.Integer(),
        eligibleAt: Type.Integer(),
        reason: Type.Union([Type.Literal('minimum_interval'), Type.Null()]),
        confirmation: Type.String(),
    })
    const withCadence = app
        .post(
            '/api/projects/:projectId/publications/:publicationId/move',
            {
                auth: true,
                params: publicationParams,
                body: Type.Object({
                    targetChannelId: Type.String({ minLength: 1 }),
                    deliveryMode: Type.Union([Type.Literal('manual'), Type.Literal('automatic')]),
                    expectedPublicationUpdatedAt: Type.Integer({ minimum: 0 }),
                    expectedDraftRevision: Type.Integer({ minimum: 1 }),
                    expectedSourceRevision: Type.Integer({ minimum: 1 }),
                    expectedTargetRevisionId: Type.Union([
                        Type.String({ minLength: 1 }),
                        Type.Null(),
                    ]),
                    expectedScheduledAt: Type.Union([Type.Integer({ minimum: 0 }), Type.Null()]),
                    expectedTargetProfileVersionId: Type.String({ minLength: 1 }),
                    cadenceConfirmation: Type.Optional(
                        Type.String({ minLength: 64, maxLength: 64 })
                    ),
                }),
                response: {
                    201: Type.Object({ editor: publicationEditorStateSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'movePublication',
                    summary:
                        'Explicitly move future work to another channel without rewriting history',
                    tags: ['Publications'],
                },
            },
            async ({ params, body, user, status, authMethod, apiKeyPermissions }) => {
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
                const current = await manualStore.getPublicationEditorState(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                if (!current)
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                if (
                    authMethod === 'user_api_key' &&
                    current.publication.scheduledAt !== null &&
                    !apiKeyHasCapability(apiKeyPermissions ?? null, 'publication:dispatch')
                )
                    return status(403, {
                        error: {
                            code: 'insufficient_api_key_permissions',
                            message:
                                'Moving scheduled work requires publication dispatch permission',
                        },
                    })
                const editor = await manualStore.movePublication({
                    ...params,
                    ...body,
                    subjectId: user.id,
                })
                if (!editor)
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Publication or destination not found',
                        },
                    })
                options.onWorkScheduled?.()
                return status(201, { editor })
            }
        )
        .get(
            '/api/projects/:projectId/publications/:publicationId/cadence',
            {
                auth: true,
                params: publicationParams,
                response: {
                    200: Type.Union([timingSchema, Type.Null()]),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getPublicationCadence',
                    summary: 'Read publication dispatch timing',
                    tags: ['Publications'],
                },
            },
            ({ params, user }) =>
                manualStore.getPublicationCadence({ ...params, subjectId: user.id })
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/cadence-override',
            {
                auth: true,
                params: publicationParams,
                body: Type.Object({ confirmation: Type.String({ minLength: 64, maxLength: 64 }) }),
                response: {
                    200: Type.Union([timingSchema, Type.Null()]),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'overridePublicationCadence',
                    summary: 'Explicitly override one minimum interval',
                    tags: ['Publications'],
                },
            },
            async ({ params, body, user, authMethod, status }) => {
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
                const result = manualStore.overridePublicationCadence({
                    ...params,
                    ...body,
                    subjectId: user.id,
                })
                options.onWorkScheduled?.()
                return result
            }
        )
        .put(
            '/api/projects/:projectId/publications/:publicationId/recurrence',
            {
                auth: true,
                params: publicationParams,
                body: Type.Object(
                    {
                        enabled: Type.Boolean(),
                        intervalDays: Type.Optional(Type.Integer({ minimum: 7, maximum: 365 })),
                        cadenceKind: Type.Optional(
                            Type.Union([Type.Literal('interval'), Type.Literal('weekday')])
                        ),
                        weekday: Type.Optional(Type.Integer({ minimum: 0, maximum: 6 })),
                        time: Type.Optional(
                            Type.String({ pattern: '^([01]\\d|2[0-3]):[0-5]\\d$' })
                        ),
                        maxRuns: Type.Optional(
                            Type.Union([Type.Integer({ minimum: 1 }), Type.Null()])
                        ),
                        endsAt: Type.Optional(Type.Union([Type.Integer(), Type.Null()])),
                        paused: Type.Optional(Type.Boolean()),
                        variants: Type.Optional(Type.Array(Type.String(), { maxItems: 5 })),
                        rotation: Type.Optional(
                            Type.Union([Type.Literal('ordered'), Type.Literal('shuffle')])
                        ),
                    },
                    { additionalProperties: false }
                ),
                response: {
                    200: Type.Object({ publication: publicationSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'setPublicationRecurrence',
                    summary:
                        'Enable, pause, resume or disable evergreen recycling: republish this publication on an interval or weekly cadence after it publishes, up to an optional maximum number of runs or an end date, optionally rotating through text variants. Requires publication:manage, plus publication:dispatch when enabling recurrence, for API keys.',
                    tags: ['Publications'],
                },
            },
            async ({ params, body, user, status, authMethod, apiKeyPermissions }) => {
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
                if (
                    authMethod === 'user_api_key' &&
                    !apiKeyHasCapability(apiKeyPermissions ?? null, 'publication:manage')
                )
                    return status(403, {
                        error: {
                            code: 'insufficient_api_key_permissions',
                            message: 'Changing recurrence requires publication manage permission',
                        },
                    })
                if (
                    body.enabled &&
                    authMethod === 'user_api_key' &&
                    !apiKeyHasCapability(apiKeyPermissions ?? null, 'publication:dispatch')
                )
                    return status(403, {
                        error: {
                            code: 'insufficient_api_key_permissions',
                            message: 'Enabling recurrence requires publication dispatch permission',
                        },
                    })
                const { cadenceKind, weekday, time, ...recurrenceBody } = body
                const publication = await manualStore.setPublicationRecurrence({
                    ...params,
                    ...recurrenceBody,
                    ...(cadenceKind === 'weekday'
                        ? {
                              cadence: {
                                  kind: 'weekday' as const,
                                  weekday: weekday ?? Number.NaN,
                                  time: time ?? '',
                              },
                          }
                        : {}),
                    subjectId: user.id,
                })
                if (!publication)
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                return { publication }
            }
        )
        .get(
            '/api/projects/:projectId/publications/:publicationId/destination',
            {
                auth: true,
                params: publicationParams,
                response: {
                    200: Type.Object({ destination: destinationStateSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'getPublicationDestination',
                    summary:
                        'Read current destination confirmation and captured execution identities',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'viewer',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                )
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                const destination = await manualStore.getPublicationDestination(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                if (destination === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                return { destination }
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/confirm-destination',
            {
                auth: true,
                params: publicationParams,
                body: Type.Object({
                    expectedRevision: Type.Integer({ minimum: 0 }),
                    expectedTargetRevisionId: Type.Union([
                        Type.String({ minLength: 1 }),
                        Type.Null(),
                    ]),
                }),
                response: {
                    200: Type.Object({ destination: destinationStateSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'confirmPublicationDestination',
                    summary:
                        'Explicitly accept the current destination for an existing selected target',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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
                const destination = await manualStore.confirmPublicationDestination({
                    ...body,
                    ...params,
                    subjectId: user.id,
                })
                if (destination === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                options.onWorkScheduled?.()
                return { destination }
            }
        )
    const withComposerDrafts = widenAuthenticatedElysia(withCadence)
        .get(
            '/api/projects/:projectId/publication-composer-draft',
            {
                auth: true,
                query: Type.Object({
                    expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
                }),
                params: projectParams,
                response: {
                    200: publicationComposerDraftResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'getPublicationComposerDraft',
                    summary: 'Read the current durable recovery point for a new publication',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, params, query, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'viewer',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                if (query.expectedUserId !== undefined && query.expectedUserId !== user.id) {
                    return status(409, accountChanged())
                }
                return {
                    draft: await manualStore.getPublicationComposerDraft(params.projectId, user.id),
                }
            }
        )
        .put(
            '/api/projects/:projectId/publication-composer-draft',
            {
                auth: true,
                body: savePublicationComposerDraftBody,
                params: projectParams,
                response: {
                    200: Type.Object({ draft: publicationComposerDraftSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'savePublicationComposerDraft',
                    summary: 'Persist the new-publication composer recovery point',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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

                const draft = await manualStore.savePublicationComposerDraft({
                    projectId: params.projectId,
                    subjectId: user.id,
                    expectedRevision: body.expectedRevision,
                    expectedDraftId: body.expectedDraftId,
                    content: body.content,
                })
                if (draft === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return { draft }
            }
        )
        .delete(
            '/api/projects/:projectId/publication-composer-draft',
            {
                auth: true,
                query: Type.Object({
                    expectedRevision: Type.Optional(Type.Integer({ minimum: 0 })),
                    expectedDraftId: Type.Optional(Type.String({ minLength: 1 })),
                    expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
                }),
                params: projectParams,
                response: {
                    200: Type.Object({ deleted: Type.Boolean() }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'deletePublicationComposerDraft',
                    summary: 'Discard the new-publication composer recovery point',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, query, params, status, user }) => {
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
                if (query.expectedUserId !== undefined && query.expectedUserId !== user.id) {
                    return status(409, accountChanged())
                }
                const deleted = await manualStore.deletePublicationComposerDraft({
                    projectId: params.projectId,
                    subjectId: user.id,
                    expectedRevision: query.expectedRevision,
                    expectedDraftId: query.expectedDraftId,
                })
                return { deleted }
            }
        )
        .get(
            '/api/projects/:projectId/publications',
            {
                auth: true,
                params: projectParams,
                query: publicationListQuery,
                response: {
                    200: publicationSummaryPageSchema,
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'listPublicationSummaries',
                    summary: 'List recent publications and draft status',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, params, query, status, user }) => {
                if (query.campaignId !== undefined) {
                    // Campaign filtering is marketing surface: while the mode is
                    // off a direct API call must not filter by it either.
                    if (
                        !(await canAccessProjectRole({
                            access,
                            authMethod,
                            minimumRole: 'viewer',
                            projectId: params.projectId,
                            userId: user.id,
                        }))
                    ) {
                        return status(404, {
                            error: { code: 'not_found', message: 'Project not found' },
                        })
                    }
                    const marketing = await manualStore.getProjectMarketing(params.projectId)
                    if (marketing !== null && !marketing.enabled) {
                        return status(422, {
                            error: {
                                code: 'invalid_input',
                                message:
                                    'Marketing tools are off for this project, so campaign filtering is unavailable',
                            },
                        })
                    }
                }
                const page = await manualStore.listPublicationSummaryPage(
                    params.projectId,
                    user.id,
                    {
                        cursor: query.cursor,
                        channelId: query.channelId,
                        postId: query.postId,
                        assigneeUserId:
                            query.assignee === undefined
                                ? undefined
                                : query.assignee === 'me'
                                  ? user.id
                                  : query.assignee,
                        campaignId: query.campaignId,
                        filter: parsePublicationTagFilter(query.tagIds),
                        from: query.from,
                        includeSummary: query.includeSummary,
                        limit: query.limit,
                        sort: query.sort,
                        state: query.state,
                        to: query.to,
                    }
                )
                if (page === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return page
            }
        )
        .get(
            '/api/projects/:projectId/publications/export.csv',
            {
                auth: true,
                params: projectParams,
                query: publicationCsvExportQuery,
                response: {
                    200: Type.String(),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'exportProjectPublicationsCsv',
                    summary: 'Download project publications as a spreadsheet-ready CSV file',
                    tags: ['Publications'],
                    description:
                        'Returns one RFC 4180 CSV row per publication with the columns id, channel, status, scheduled_at, published_at, title, body, tags and platform_url. Timestamps are ISO 8601 in UTC and an absent time is an empty cell. body holds the text that channel sends: its own channel version when a person tailored it, otherwise the post text. tags holds the tag names separated by semicolons. A cell that a spreadsheet could read as a formula, including one that starts with a line feed or spaces before the trigger, is written as plain text. status accepts every stored publication state, channelId limits the rows to one channel, and from and to are ISO 8601 bounds on the time the publication is due: its scheduled time, or its publish time when it has no schedule. limit defaults to 1000 and accepts at most 5000. The file is UTF-8, sent as text/csv; charset=utf-8, and is never cached. Reading needs project:read access.',
                },
            },
            async ({ params, query, set, status, user }) => {
                const from = query.from === undefined ? undefined : parseImportTimestamp(query.from)
                if (from === null) {
                    return status(422, invalidExportBound(query.from ?? '', 'from'))
                }
                const to = query.to === undefined ? undefined : parseImportTimestamp(query.to)
                if (to === null) {
                    return status(422, invalidExportBound(query.to ?? '', 'to'))
                }
                if (from !== undefined && to !== undefined && to <= from) {
                    return status(422, {
                        error: {
                            code: 'invalid_input',
                            message: 'The to date must be after the from date.',
                        },
                    })
                }
                const rows = await manualStore.listPublicationCsvExportRows(
                    params.projectId,
                    user.id,
                    {
                        channelId: query.channelId,
                        state: query.status,
                        from,
                        to,
                        limit: query.limit ?? 1000,
                    }
                )
                if (rows === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                set.headers['content-type'] = 'text/csv; charset=utf-8'
                set.headers['content-disposition'] =
                    `attachment; filename="${publicationCsvFilename}"`
                set.headers['cache-control'] = 'no-store'
                return publicationCsvDocument(rows)
            }
        )
        .get(
            '/api/projects/:projectId/publications/due',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: Type.Object({ publications: Type.Array(duePublicationSchema) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listDueManualPublications',
                    summary: 'List due publications requiring a manual action',
                    tags: ['Publications'],
                },
            },
            async ({ params, status, user }) => {
                const publications = await manualStore.listDueManualPublications(
                    params.projectId,
                    user.id
                )
                if (publications === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return { publications }
            }
        )
    const withScheduling = widenAuthenticatedElysia(withComposerDrafts)
        .get(
            '/api/projects/:projectId/publications/approval-requests',
            {
                auth: true,
                params: projectParams,
                response: {
                    200: publicationApprovalRequestsResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: {
                    operationId: 'listPublicationApprovalRequests',
                    summary: 'List publications awaiting human approval',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'Project editor access is required',
                        },
                    })
                }
                const pending = await manualStore.listPendingPublicationApprovalRequests(
                    params.projectId,
                    user.id,
                    { throughAgent: authMethod !== 'session' }
                )
                if (pending === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                }
                return {
                    requests: pending.map(entry => ({
                        ...entry.request,
                        requestedByCaller: entry.requestedByCaller,
                        canDecide: entry.canDecide,
                    })),
                    otherApproverCount: await access.countProjectApprovers(
                        params.projectId,
                        user.id
                    ),
                }
            }
        )
        .patch(
            '/api/projects/:projectId/publications/schedule',
            {
                auth: true,
                body: reschedulePublicationsBody,
                params: projectParams,
                response: {
                    200: Type.Object({ publications: Type.Array(publicationSchema) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'reschedulePublications',
                    summary: 'Reschedule a group of queued publications',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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

                const publications = await manualStore.reschedulePublications({
                    scheduledTimes: body.scheduledTimes,
                    expectedPublicationUpdatedAt: body.expectedPublicationUpdatedAt,
                    projectId: params.projectId,
                    publicationIds: body.publicationIds,
                    scheduledAt: body.scheduledAt,
                    cadenceConfirmation: body.cadenceConfirmation,
                    recurrenceScope: body.recurrenceScope,
                    subjectId: user.id,
                })
                if (publications === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }

                options.onWorkScheduled?.()
                return { publications }
            }
        )
        .patch(
            '/api/projects/:projectId/publications/bulk-edit',
            {
                auth: true,
                body: bulkEditPublicationsBody,
                params: projectParams,
                response: {
                    200: Type.Object({
                        appliedPostIds: Type.Array(Type.String()),
                        refused: Type.Array(bulkEditRefusalSchema),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'bulkEditPublications',
                    summary:
                        'Edit tags, channels and times across posts; each post applies atomically or is refused with its reason',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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

                const result = await manualStore.bulkEditPublications({
                    projectId: params.projectId,
                    subjectId: user.id,
                    postIds: body.postIds,
                    addTagIds: body.addTagIds,
                    removeTagIds: body.removeTagIds,
                    addChannelIds: body.addChannelIds,
                    removeChannelIds: body.removeChannelIds,
                    shift: body.shift,
                })
                if (result === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }
                if (result.appliedPostIds.length > 0) options.onWorkScheduled?.()
                return {
                    appliedPostIds: [...result.appliedPostIds],
                    refused: result.refused.map(refusal => ({
                        postId: refusal.postId,
                        code: refusal.code,
                    })),
                }
            }
        )
        .patch(
            '/api/projects/:projectId/publications/cancel',
            {
                auth: true,
                body: cancelPublicationsBody,
                params: projectParams,
                response: {
                    200: Type.Object({ publications: Type.Array(publicationSchema) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'cancelPublications',
                    summary: 'Cancel a group of queued publications',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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

                const publications = await manualStore.cancelPublications({
                    projectId: params.projectId,
                    publicationIds: body.publicationIds,
                    subjectId: user.id,
                })
                if (publications === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }

                options.onWorkScheduled?.()
                return { publications }
            }
        )
        .patch(
            '/api/projects/:projectId/publications/restore',
            {
                auth: true,
                body: cancelPublicationsBody,
                params: projectParams,
                response: {
                    200: Type.Object({ publications: Type.Array(publicationSchema) }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'restorePublications',
                    summary: 'Put cancelled publications back in drafts',
                    description:
                        'Each publication returns to draft with its content and without its former time, so nothing is sent until it is scheduled again. All of them are restored or none is. Refused with invalid_transition when a publication is not cancelled, was moved to another channel, is partly on the platform, belongs to a post in the trash, or when its channel is no longer active.',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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

                const publications = await manualStore.restorePublications({
                    projectId: params.projectId,
                    publicationIds: body.publicationIds,
                    subjectId: user.id,
                })
                if (publications === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }

                return { publications }
            }
        )
        .delete(
            '/api/projects/:projectId/publications/:publicationId',
            {
                auth: true,
                params: publicationParams,
                response: {
                    200: deleteDraftPublicationResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'deleteDraftPublication',
                    summary: 'Delete a publication that is still a draft',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, params, status, user }) => {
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

                const result = await manualStore.deleteDraftPublication({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }
                if (result.kind === 'not_draft') {
                    return status(409, {
                        error: {
                            code: 'invalid_transition',
                            message: 'Only draft publications can be deleted',
                        },
                    })
                }
                return { deleted: true, postDeleted: result.postDeleted }
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/duplicate',
            {
                auth: true,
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
                params: publicationParams,
                response: {
                    201: duplicateDraftPublicationResponseSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'duplicateDraftPublication',
                    summary: 'Create an independent copy of a draft publication',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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

                const result = await manualStore.duplicateDraftPublication({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                    locale: body?.locale,
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }
                if (result.kind === 'not_draft') {
                    return status(409, {
                        error: {
                            code: 'invalid_transition',
                            message: 'Only draft publications can be duplicated',
                        },
                    })
                }
                await copyFirstComments(options.firstComments, {
                    projectId: params.projectId,
                    subjectId: user.id,
                    pairs: [
                        {
                            sourcePublicationId: params.publicationId,
                            publicationId: result.publication.id,
                        },
                    ],
                })
                return status(201, { post: result.post, publication: result.publication })
            }
        )
    const withApprovalRequests = widenAuthenticatedElysia(withScheduling)
        .post(
            '/api/projects/:projectId/publications/:publicationId/approval-request',
            {
                auth: true,
                body: submitPublicationForApprovalBody,
                params: publicationParams,
                response: {
                    201: Type.Object({ request: publicationApprovalRequestSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'submitPublicationForApproval',
                    summary: 'Submit a proposed publication schedule for human approval',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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
                await options.quotes?.checkDraft(
                    params.projectId,
                    params.publicationId,
                    user.id,
                    body.expectedDraftRevision
                )
                const request = await manualStore.submitPublicationForApproval({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                    expectedDraftRevision: body.expectedDraftRevision,
                    proposedScheduledAt: body.proposedScheduledAt,
                })
                if (request === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }
                return status(201, { request })
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/approval-request/approve',
            {
                auth: true,
                body: approvePublicationRequestBody,
                params: publicationParams,
                response: {
                    200: Type.Object({ publication: publicationSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'approvePublicationRequest',
                    summary: 'Approve a publication and schedule the reviewed revision',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'Project editor access is required to approve',
                        },
                    })
                }
                const pending = await manualStore.listPendingPublicationApprovalRequests(
                    params.projectId,
                    user.id,
                    { throughAgent: authMethod !== 'session' }
                )
                const entry = pending?.find(
                    item => item.request.publicationId === params.publicationId
                )
                if (pending === null || entry === undefined) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Approval request not found' },
                    })
                }
                const request = entry.request
                await options.quotes?.checkDraft(
                    params.projectId,
                    params.publicationId,
                    user.id,
                    request.draftRevision,
                    true
                )
                const publication = await manualStore.approvePublicationApprovalRequest({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    requestId: request.id,
                    subjectId: user.id,
                    throughAgent: authMethod !== 'session',
                    scheduledAt: body.scheduledAt,
                    cadenceConfirmation: body.cadenceConfirmation,
                    publishNow: body.publishNow,
                })
                if (publication === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Approval request not found' },
                    })
                }
                options.onWorkScheduled?.()
                return { publication }
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/approval-request/reject',
            {
                auth: true,
                body: rejectPublicationRequestBody,
                params: publicationParams,
                response: {
                    200: Type.Object({ request: publicationApprovalRequestSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'rejectPublicationRequest',
                    summary: 'Reject a publication approval request',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
                if (
                    !(await canAccessProjectRole({
                        access,
                        authMethod,
                        minimumRole: 'editor',
                        projectId: params.projectId,
                        userId: user.id,
                    }))
                ) {
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'Project editor access is required to reject',
                        },
                    })
                }
                const pending = await manualStore.listPendingPublicationApprovalRequests(
                    params.projectId,
                    user.id,
                    { throughAgent: authMethod !== 'session' }
                )
                const entry = pending?.find(
                    item => item.request.publicationId === params.publicationId
                )
                if (pending === null || entry === undefined) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Approval request not found' },
                    })
                }
                const request = entry.request
                const rejected = await manualStore.rejectPublicationApprovalRequest({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    requestId: request.id,
                    subjectId: user.id,
                    throughAgent: authMethod !== 'session',
                    rejectionReason: body.rejectionReason,
                })
                if (rejected === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Approval request not found' },
                    })
                }
                return { request: rejected }
            }
        )
        .get(
            '/api/projects/:projectId/publications/:publicationId/editor',
            {
                auth: true,
                query: Type.Object({
                    expectedUserId: Type.Optional(Type.String({ minLength: 1 })),
                }),
                params: publicationParams,
                response: {
                    200: Type.Object({ editor: publicationEditorStateSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'getPublicationEditor',
                    summary: 'Read publication source, draft, profile, and selected target',
                    tags: ['Publications'],
                },
            },
            async ({ params, query, status, user }) => {
                if (query.expectedUserId !== undefined && query.expectedUserId !== user.id)
                    return status(409, accountChanged())
                const editor = await manualStore.getPublicationEditorState(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                if (editor === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }
                const quoteUnavailable = await options.quotes?.availability(
                    params.projectId,
                    editor.channel.id,
                    user.id,
                    editor.profile.profile.execution
                )
                return { editor: quoteUnavailable ? { ...editor, quoteUnavailable } : editor }
            }
        )
        .patch(
            '/api/projects/:projectId/publications/:publicationId/draft',
            {
                auth: true,
                body: savePublicationDraftBody,
                params: publicationParams,
                headers: structuredTextHeaders,
                response: {
                    200: Type.Object({
                        editor: publicationEditorStateSchema,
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
                    operationId: 'savePublicationDraft',
                    summary: 'Persist a publication draft without changing its selected target',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, request, status, user }) => {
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
                if (body.sourceContent === undefined && body.targetContent === undefined) {
                    throw new DomainInvariantError(
                        'invalid_input',
                        'A publication draft must include sourceContent or targetContent'
                    )
                }

                const structureWarnings = await findStructureWarnings(manualStore, {
                    projectId: params.projectId,
                    subjectId: user.id,
                    sourceText: body.sourceContent?.body?.text,
                    candidates: [
                        { publicationId: params.publicationId, targetContent: body.targetContent },
                    ],
                })
                const refusal = structureRefusal(request, user.id, body, structureWarnings)
                if (refusal) return status(422, refusal)
                const previous = await manualStore.getPublicationEditorState(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                const draft = await manualStore.savePublicationDraft({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                    expectedRevision: body.expectedRevision,
                    sourceContent: body.sourceContent,
                    targetContent: body.targetContent,
                })
                if (draft === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }

                const editor = await manualStore.getPublicationEditorState(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                if (editor === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }
                options.projectChanges?.publishDraftChange?.({
                    projectId: params.projectId,
                    postId: editor.post.id,
                    publicationId: params.publicationId,
                    sourceChanged: previous?.post.sourceRevision !== editor.post.sourceRevision,
                })
                return {
                    editor,
                    ...(structureWarnings.length > 0 ? { structureWarnings } : {}),
                }
            }
        )
        .get(
            '/api/projects/:projectId/publications/:publicationId/draft/adoptions',
            {
                auth: true,
                params: publicationParams,
                response: {
                    200: Type.Object({
                        adoptions: Type.Array(
                            Type.Object({
                                id: Type.String(),
                                draft: publicationWorkingDraftSchema,
                                localContent: Type.Union([
                                    Type.Record(Type.String(), Type.Unknown()),
                                    Type.Null(),
                                ]),
                                adoptedProfileVersionId: Type.String(),
                                targetRevisionId: Type.String(),
                                createdAt: Type.Integer(),
                            })
                        ),
                    }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                },
                detail: { operationId: 'listPublicationDraftAdoptions', tags: ['Publications'] },
            },
            async ({ params, user, status }) => {
                const adoptions = await manualStore.listPublicationDraftAdoptions(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                return adoptions === null
                    ? status(404, {
                          error: { code: 'not_found', message: 'Publication not found' },
                      })
                    : { adoptions }
            }
        )
    const withDraftsAndPublishing = widenAuthenticatedElysia(withApprovalRequests)
        .post(
            '/api/projects/:projectId/publications/:publicationId/draft/assess-adoption',
            {
                auth: true,
                params: publicationParams,
                body: adoptPublicationDraftProfileBody,
                response: {
                    200: Type.Object({
                        valid: Type.Boolean(),
                        issues: Type.Array(Type.Record(Type.String(), Type.Unknown())),
                    }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: { operationId: 'assessPublicationDraftAdoption', tags: ['Publications'] },
            },
            async ({ authMethod, body, params, status, user }) => {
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
                const assessment = await manualStore.assessPublicationDraftAdoption({
                    ...body,
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                })
                return assessment === null
                    ? status(404, {
                          error: { code: 'not_found', message: 'Publication not found' },
                      })
                    : assessment
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/draft/adopt-profile',
            {
                auth: true,
                params: publicationParams,
                body: adoptPublicationDraftProfileBody,
                response: {
                    200: Type.Object({ editor: publicationEditorStateSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: { operationId: 'adoptPublicationDraftProfile', tags: ['Publications'] },
            },
            async ({ authMethod, body, params, status, user }) => {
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
                const draft = await manualStore.adoptPublicationDraftProfile({
                    ...body,
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                })
                if (draft === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                const editor = await manualStore.getPublicationEditorState(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                if (editor === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                options.projectChanges?.publishDraftChange?.({
                    projectId: params.projectId,
                    postId: editor.post.id,
                    publicationId: params.publicationId,
                    sourceChanged: false,
                })
                return { editor }
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/draft/rebase',
            {
                auth: true,
                body: rebasePublicationDraftBody,
                params: publicationParams,
                response: {
                    200: Type.Object({ editor: publicationEditorStateSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                    422: errorResponse,
                },
                detail: {
                    operationId: 'rebasePublicationDraft',
                    summary: 'Rebase a stale publication draft onto the current source',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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
                const draft = await manualStore.rebasePublicationDraft({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                    expectedRevision: body.expectedRevision,
                    ...(body.expectedSourceRevision === undefined
                        ? {}
                        : { expectedSourceRevision: body.expectedSourceRevision }),
                    ...(body.replaceContent === undefined
                        ? {}
                        : { replaceContent: body.replaceContent }),
                })
                if (draft === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }

                const editor = await manualStore.getPublicationEditorState(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                if (editor === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }
                return { editor }
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/draft/promote',
            {
                auth: true,
                body: promotePublicationDraftBody,
                params: publicationParams,
                response: {
                    200: Type.Object({ editor: publicationEditorStateSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'promotePublicationDraft',
                    summary: 'Promote the current draft to an immutable target revision',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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
                if (body.deliveryMode !== 'manual') {
                    await options.quotes?.checkDraft(
                        params.projectId,
                        params.publicationId,
                        user.id,
                        body.expectedRevision
                    )
                }
                const publication = await manualStore.promotePublicationDraft({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                    expectedRevision: body.expectedRevision,
                    expectedPublicationUpdatedAt: body.expectedPublicationUpdatedAt,
                    deliveryMode: body.deliveryMode,
                    scheduledAt: body.scheduledAt,
                    planned: body.planned,
                    cadenceConfirmation: body.cadenceConfirmation,
                })
                if (publication === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }

                const editor = await manualStore.getPublicationEditorState(
                    params.projectId,
                    params.publicationId,
                    user.id
                )
                if (editor === null) {
                    return status(404, {
                        error: { code: 'not_found', message: 'Publication not found' },
                    })
                }
                // Promotion can create, reschedule, or cancel a worker job. Wake the
                // scheduler so a changed run time is applied immediately.
                options.onWorkScheduled?.()
                return { editor }
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/publish',
            {
                auth: true,
                body: publishPublicationBody,
                params: publicationParams,
                response: {
                    200: Type.Object({ publication: publicationSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'publishManualPublication',
                    summary: 'Record that a manual publication was completed',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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
                const link = publishedLinkDecision(body.externalUrl)
                if (link.kind === 'refuse') return status(400, invalidPublishedLink)
                const publication = await manualStore.publishManualPublication({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                    externalId: body.externalId,
                    externalUrl: link.externalUrl,
                })
                if (publication === null) {
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Scheduled manual publication not found',
                        },
                    })
                }
                return { publication }
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/publish/undo',
            {
                auth: true,
                params: publicationParams,
                response: {
                    200: Type.Object({ publication: publicationSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'undoManualPublication',
                    summary:
                        'Undo a mistaken manual publication record; the publication is again one to publish by hand',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, params, status, user }) => {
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
                const publication = await manualStore.undoManualPublication({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                })
                if (publication === null) {
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Manually published publication not found',
                        },
                    })
                }
                return { publication }
            }
        )
    const withPublicationRetry = widenAuthenticatedElysia(withDraftsAndPublishing)
        .post(
            '/api/projects/:projectId/publications/:publicationId/retry',
            {
                auth: true,
                body: Type.Optional(
                    Type.Object({
                        cadenceConfirmation: Type.Optional(
                            Type.String({ minLength: 64, maxLength: 64 })
                        ),
                    })
                ),
                params: publicationParams,
                response: {
                    200: Type.Object({ publication: publicationSchema }),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'retryFailedPublication',
                    summary: 'Requeue a failed automatic publication using its current target',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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

                const result = await manualStore.retryFailedPublication({
                    cadenceConfirmation: body?.cadenceConfirmation,
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Publication not found',
                        },
                    })
                }
                if (result.kind === 'not_retryable') {
                    return status(409, {
                        error: {
                            code: 'invalid_transition',
                            message:
                                'Only a failed automatic publication with a failed delivery job can be retried',
                        },
                    })
                }

                options.onWorkScheduled?.()
                return { publication: result.publication }
            }
        )
        .post(
            '/api/projects/:projectId/publications/:publicationId/reconcile',
            {
                auth: true,
                body: reconcilePublicationBody,
                params: publicationParams,
                response: {
                    200: Type.Object({ publication: publicationSchema }),
                    400: errorResponse,
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    409: errorResponse,
                },
                detail: {
                    operationId: 'reconcileAmbiguousPublication',
                    summary: 'Resolve a publication whose external outcome is unknown',
                    tags: ['Publications'],
                },
            },
            async ({ authMethod, body, params, status, user }) => {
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
                const link = publishedLinkDecision(body.externalUrl)
                if (body.resolution === 'published' && link.kind === 'refuse')
                    return status(400, invalidPublishedLink)
                const result = await manualStore.reconcileAmbiguousPublication({
                    projectId: params.projectId,
                    publicationId: params.publicationId,
                    subjectId: user.id,
                    resolution: body.resolution,
                    threadMessagePosition: body.threadMessagePosition,
                    externalCid: body.externalCid,
                    externalId: body.externalId,
                    externalUrl: link.kind === 'record' ? link.externalUrl : undefined,
                    errorMessage: body.errorMessage,
                })
                if (result.kind === 'not_found') {
                    return status(404, {
                        error: {
                            code: 'not_found',
                            message: 'Publication not found',
                        },
                    })
                }
                if (result.kind === 'not_ambiguous') {
                    return status(409, {
                        error: {
                            code: 'invalid_transition',
                            message: 'Only an ambiguous publication can be reconciled',
                        },
                    })
                }
                return { publication: result.publication }
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof withCadence)['~Routes'] &
            (typeof withComposerDrafts)['~Routes'] &
            (typeof withScheduling)['~Routes'] &
            (typeof withApprovalRequests)['~Routes'] &
            (typeof withDraftsAndPublishing)['~Routes'] &
            (typeof withPublicationRetry)['~Routes']
    >(withPublicationRetry)
}
