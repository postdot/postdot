import type { createManualStore } from '@postdot/db'
import type {
    AccessStore,
    DatabaseHandle,
    ProjectArchiveStore,
    ProjectExportRecord,
} from '@postdot/db'
import type { MediaStore } from '@postdot/media'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { projectExportDefaults } from './export-runtime'
import { importProjectArchive, ProjectArchiveImportError } from './project-archive'

/**
 * Project archives: start an export, watch it, download it through a token that
 * expires, and import an archive from another installation.
 *
 * The download route is the one route in this module that does not need a
 * session, because the link is the credential: the token is random, names one
 * archive, and stops working after `expiresAt`. Every other route is a project
 * read or write, with the usual roles.
 */

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const token = Type.String({ minLength: 16, maxLength: 128, pattern: '^[A-Za-z0-9_-]+$' })
const nullableText = Type.Union([Type.String(), Type.Null()])

const exportSchema = Type.Object({
    id,
    status: Type.Union([
        Type.Literal('queued'),
        Type.Literal('running'),
        Type.Literal('ready'),
        Type.Literal('failed'),
    ]),
    bytes: Type.Union([Type.Integer(), Type.Null()]),
    error: nullableText,
    createdAt: Type.Integer(),
    completedAt: Type.Union([Type.Integer(), Type.Null()]),
    expiresAt: Type.Integer(),
    /** Present while the archive is ready and the link has not expired. */
    downloadUrl: nullableText,
})

interface ExportView {
    readonly id: string
    readonly status: 'queued' | 'running' | 'ready' | 'failed'
    readonly bytes: number | null
    readonly error: string | null
    readonly createdAt: number
    readonly completedAt: number | null
    readonly expiresAt: number
    readonly downloadUrl: string | null
}

const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
    410: errorResponse,
    422: errorResponse,
}

function presentExport(request: ProjectExportRecord, now: number): ExportView {
    const downloadable = request.status === 'ready' && request.expiresAt > now
    return {
        id: request.id,
        status: request.status,
        bytes: request.bytes,
        error: request.error,
        createdAt: request.createdAt,
        completedAt: request.completedAt,
        expiresAt: request.expiresAt,
        downloadUrl: downloadable ? `/api/project-exports/${request.token}` : null,
    }
}

export interface ExportRouteOptions {
    readonly store: ProjectArchiveStore
    readonly access: AccessStore
    readonly media: MediaStore
    readonly now?: () => number
    readonly newId?: () => string
    readonly importer?: (
        input: Parameters<typeof importProjectArchive>[0]
    ) => ReturnType<typeof importProjectArchive>
    readonly manualStore: ReturnType<typeof createManualStore>
    readonly database: DatabaseHandle
}

export function registerExportRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: ExportRouteOptions
) {
    const now = options.now ?? Date.now
    const newId = options.newId ?? (() => crypto.randomUUID())
    return app
        .get(
            '/api/projects/:projectId/exports',
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                response: {
                    200: Type.Object({ exports: Type.Array(exportSchema) }),
                    ...errors,
                },
                detail: {
                    operationId: 'listProjectExports',
                    summary: 'List the archives requested for a project',
                    description:
                        'Newest first. downloadUrl is present only while the archive is ready and its link has not expired.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const rows = await options.store.list(params.projectId)
                const at = now()
                return { exports: rows.map(row => presentExport(row, at)) }
            }
        )
        .post(
            '/api/projects/:projectId/exports',
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                response: { 201: exportSchema, ...errors },
                detail: {
                    operationId: 'createProjectExport',
                    summary: 'Start an export of a project as a zip archive',
                    description:
                        'The archive carries the project documents, its media files, and nothing secret. A leader-run job writes it; the request answers at once and the archive appears as ready with a link that expires after seven days.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const createdAt = now()
                const request = await options.store.request({
                    id: newId(),
                    projectId: params.projectId,
                    requestedByUserId: user.id,
                    token: `pe_${newId().replace(/-/g, '')}`,
                    createdAt,
                    expiresAt: createdAt + projectExportDefaults.linkTtlMs,
                })
                return status(201, presentExport(request, createdAt))
            }
        )
        .get(
            '/api/projects/:projectId/exports/:exportId',
            {
                auth: true,
                params: Type.Object({ projectId: id, exportId: id }),
                response: { 200: exportSchema, ...errors },
                detail: {
                    operationId: 'getProjectExport',
                    summary: 'Read the state of one export request',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const request = await options.store.get(params.projectId, params.exportId)
                if (request === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Export not found' },
                    })
                return presentExport(request, now())
            }
        )
        .get(
            '/api/project-exports/:token',
            {
                auth: true,
                params: Type.Object({ token }),
                response: {
                    200: Type.Any(),
                    401: errorResponse,
                    403: errorResponse,
                    404: errorResponse,
                    410: errorResponse,
                },
                detail: {
                    operationId: 'downloadProjectExport',
                    summary: 'Download an archive with its expiring link',
                    description:
                        'The link names one archive and stops working when it expires; the caller still has to be signed in, and the token grants no access to anything else.',
                    tags: ['Projects'],
                },
            },
            async ctx => {
                const { params, status } = ctx as unknown as {
                    params: { token: string }
                    status: (code: number, body: unknown) => Response
                }
                const request = await options.store.byToken(params.token)
                if (request === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Archive not found' },
                    })
                if (request.status !== 'ready' || request.mediaKey === null)
                    return status(409, {
                        error: {
                            code: 'not_ready',
                            message: 'The archive is still being written',
                        },
                    })
                if (request.expiresAt <= now())
                    return status(410, {
                        error: {
                            code: 'expired',
                            message: 'This download link expired; request a new archive',
                        },
                    })
                const read = await options.media.open(request.mediaKey)
                if (read === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'The archive is no longer stored' },
                    })
                return new Response(read.stream, {
                    headers: {
                        'content-type': 'application/zip',
                        'content-disposition': `attachment; filename="postdot-${request.projectId}.zip"`,
                        'cache-control': 'private, no-store',
                    },
                })
            }
        )
        .post(
            '/api/exports/import',
            {
                auth: true,
                body: Type.Object({
                    /** The archive as base64; a person uploads from Studio, a script from the CLI. */
                    archive: Type.String({ minLength: 8, maxLength: 400_000_000 }),
                    workspaceId: Type.Optional(id),
                    name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
                }),
                response: {
                    201: Type.Object({
                        projectId: id,
                        counts: Type.Record(Type.String(), Type.Integer()),
                        skipped: Type.Array(Type.String()),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'importProjectExport',
                    summary: 'Import a Postdot project archive as a new project',
                    description:
                        'Validated against the archive schema version. Recreates the project and its writing: tags, signatures, posts and their tags. Channels, publications, comments and media are archived but belong to the installation and its connections, so they are reported as skipped rather than recreated.',
                    tags: ['Projects'],
                },
            },
            async ({ user, body, status }) => {
                const workspaceId =
                    body.workspaceId ??
                    (await options.access.getDefaultWorkspaceForUser(user.id))?.id
                if (workspaceId === undefined)
                    return status(422, {
                        error: { code: 'no_workspace', message: 'The person has no workspace' },
                    })
                if (!(await options.access.canManageWorkspace(workspaceId, user.id)))
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'A workspace owner or administrator is required to import',
                        },
                    })
                const bytes = Buffer.from(body.archive, 'base64')
                const importer = options.importer ?? importProjectArchive
                try {
                    const result = await importer({
                        source: (async function* () {
                            yield new Uint8Array(bytes)
                        })(),
                        database: options.database,
                        manualStore: options.manualStore,
                        workspaceId,
                        userId: user.id,
                        displayName: user.name,
                        newId,
                        now,
                        ...(body.name === undefined ? {} : { name: body.name }),
                    })
                    return status(201, {
                        projectId: result.projectId,
                        counts: { ...result.counts },
                        skipped: [...result.skipped],
                    })
                } catch (error) {
                    if (error instanceof ProjectArchiveImportError)
                        return status(422, { error: { code: error.code, message: error.message } })
                    throw error
                }
            }
        )
}
