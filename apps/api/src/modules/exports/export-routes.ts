import { projectArchiveLimits, ProjectArchiveVersionError } from '@postdot/core'
import type { createManualStore } from '@postdot/db'
import type {
    AccessStore,
    DatabaseHandle,
    ProjectArchiveStore,
    ProjectExportRecord,
} from '@postdot/db'
import type { MediaStore } from '@postdot/media'
import type { OpenAPIV3 } from 'openapi-types'
import { Type } from 'typebox'

import { apiRequestBodyMaxBytes, readBoundedRequestBytes } from '../../request-body'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { projectExportDefaults } from './export-runtime'
import { importProjectArchive, ProjectArchiveImportError } from './project-archive'

/**
 * Project archives: start an export, watch it, download it through a token that
 * expires, and import an archive from another installation.
 *
 * Every route needs an authenticated caller. Listing, reading and downloading
 * an archive need project editor access, because the answers carry download
 * links: a viewer never sees one. The download link names one archive and
 * stops working after `expiresAt`, but the token alone grants nothing. The
 * handler resolves the token to its project first, then checks the caller's
 * live editor access and, for an API key, that the key's project scope
 * includes that project. A caller without access gets the same hidden answer
 * as an unknown token, before the archive's state or expiry is revealed.
 */

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const token = Type.String({ minLength: 16, maxLength: 128, pattern: '^[A-Za-z0-9_-]+$' })
const nullableText = Type.Union([Type.String(), Type.Null()])

/**
 * The one ceiling for an imported archive, from the archive format's own
 * bounds: 128 MiB. A binary `application/zip` upload is read with exactly
 * this bound. The JSON form below remains for small archives and MCP
 * clients; its real limit is the request-body guard, not this ceiling.
 */
export const maxImportArchiveBytes = projectArchiveLimits.maxBytes
/**
 * The longest base64 text that fits the guarded JSON request body (16 MiB
 * less a small envelope), decoding to just under 12 MiB. Anything larger
 * belongs on the binary path, whose ceiling is {@link maxImportArchiveBytes}.
 */
const maxJsonArchiveCharacters = Math.floor((apiRequestBodyMaxBytes - 1024) / 4) * 4

const workspaceIdPattern = /^[A-Za-z0-9_-]{1,100}$/

/**
 * Bytes a base64 text decodes to, from its character count and padding alone.
 * The import handler checks this before decoding, so an oversized archive is
 * refused without allocating its decoded buffer first.
 */
export function decodedBase64Length(characters: number, padding: number): number {
    return Math.floor(characters / 4) * 3 - padding
}

function base64Padding(archive: string): number {
    return archive.endsWith('==') ? 2 : archive.endsWith('=') ? 1 : 0
}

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

/**
 * The import wire forms as OpenAPI sees them. The route parses bodies by
 * hand (binary zip or JSON), so no Elysia body schema validates them; this
 * detail keeps the JSON form documented for tool clients, which derive
 * their inputs from it, and names the binary form beside it.
 */
const importRequestBodyDetail: OpenAPIV3.RequestBodyObject = {
    required: true,
    content: {
        'application/json': {
            schema: {
                type: 'object',
                required: ['archive'],
                additionalProperties: false,
                properties: {
                    archive: {
                        type: 'string',
                        minLength: 8,
                        maxLength: maxJsonArchiveCharacters,
                        description:
                            'Base64-encoded zip archive (small archives only; the JSON request body is capped at 16 MiB).',
                    },
                    workspaceId: {
                        type: 'string',
                        pattern: '^[A-Za-z0-9_-]+$',
                        minLength: 1,
                        maxLength: 100,
                    },
                    name: { type: 'string', minLength: 1, maxLength: 200 },
                },
            },
        },
        'application/zip': {
            schema: {
                type: 'string',
                format: 'binary',
                description:
                    'Raw zip bytes up to the 128 MiB import limit; workspaceId and name travel as query parameters.',
            },
        },
    },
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
    /** Import ceiling override, for tests; defaults to the format's 128 MiB. */
    readonly maxImportArchiveBytes?: number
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
                        'Newest first. Requires project editor access, because the list carries download links. downloadUrl is present only while the archive is ready and its link has not expired.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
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
                        'Requires project editor access. The archive carries the project documents, its media files, and nothing secret. A leader-run job writes it; the request answers at once and the archive appears as ready with a link that expires after seven days.',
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
                    description:
                        'Requires project editor access, because the answer carries a download link while the archive is ready.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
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
                    409: errorResponse,
                    410: errorResponse,
                },
                detail: {
                    operationId: 'downloadProjectExport',
                    summary: 'Download an archive with its expiring link',
                    description:
                        "Requires a signed-in project editor. A project-scoped API key must include the archive's project. The link names one archive and stops working when it expires, but the token alone grants nothing: a caller without access gets the same answer as an unknown token, before the archive's state or expiry is revealed.",
                    tags: ['Projects'],
                },
            },
            async (ctx: {
                params: { token: string }
                status: (code: number, body: unknown) => Response
                user: { id: string }
                apiKeyProjectIds?: readonly string[] | null
            }) => {
                const { params, status, user, apiKeyProjectIds } = ctx
                const request = await options.store.byToken(params.token)
                if (request === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Archive not found' },
                    })
                // Access before state: the link names its project only once the
                // token resolves, so key scope and live editor access are
                // checked on that project before readiness or expiry can show.
                if (
                    apiKeyProjectIds !== null &&
                    apiKeyProjectIds !== undefined &&
                    !apiKeyProjectIds.includes(request.projectId)
                )
                    return status(404, {
                        error: { code: 'not_found', message: 'Archive not found' },
                    })
                if (!(await options.access.canAccessProject(request.projectId, user.id, 'editor')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Archive not found' },
                    })
                if (request.status !== 'ready')
                    return status(409, {
                        error: {
                            code: 'not_ready',
                            message: 'The archive is still being written',
                        },
                    })
                // Expiry before the stored key: once the sweep deletes an
                // expired archive it clears the key, and the answer stays 410.
                if (request.expiresAt <= now())
                    return status(410, {
                        error: {
                            code: 'expired',
                            message: 'This download link expired; request a new archive',
                        },
                    })
                if (request.mediaKey === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'The archive is no longer stored' },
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
                // One route, two wire forms: the binary zip is read (bounded)
                // by this handler, and the JSON form is parsed by hand, so
                // Elysia's body parser stays out of both. The documented
                // forms live in detail.requestBody below.
                parse: 'none',
                response: {
                    201: Type.Object({
                        projectId: id,
                        counts: Type.Record(Type.String(), Type.Integer()),
                        skipped: Type.Array(Type.String()),
                    }),
                    413: errorResponse,
                    ...errors,
                },
                detail: {
                    operationId: 'importProjectExport',
                    summary: 'Import a Postdot project archive as a new project',
                    requestBody: importRequestBodyDetail,
                    description:
                        'Requires a workspace owner or administrator. Send the zip as binary application/zip (workspaceId and name as query parameters) up to the 128 MiB import limit, or as JSON with the archive base64-encoded: the JSON request body is capped at 16 MiB, leaving just under 12 MiB for the archive, so larger archives belong on the binary path. Larger requests return 413. Import accepts up to 1,024 archive entries. A newer archive schema version or a damaged archive returns 422. Recreates the project and its writing: tags, signatures, posts and their tags, its sources (address sources are read again; a source read through a connection is not recreated and is reported as sourcesPrivate, to connect again), the methods it uses, and its guidelines. Imported posts are unassigned. Channels, publications, comments and media are archived but belong to the installation and its connections, so they are reported as skipped rather than recreated.',
                    tags: ['Projects'],
                },
            },
            async ({ user, request, status }) => {
                const importLimit = options.maxImportArchiveBytes ?? maxImportArchiveBytes
                const limitLabel =
                    importLimit === maxImportArchiveBytes ? '128 MiB' : `${importLimit} bytes`
                const isZip = (request.headers.get('content-type') ?? '')
                    .toLowerCase()
                    .includes('application/zip')
                let workspaceIdInput: string | undefined
                let name: string | undefined
                let archiveText: string | null = null
                const invalid = (message: string) =>
                    status(400, { error: { code: 'invalid_input', message } })
                if (isZip) {
                    const parameters = new URL(request.url).searchParams
                    workspaceIdInput = parameters.get('workspaceId') ?? undefined
                    name = parameters.get('name') ?? undefined
                    if (
                        workspaceIdInput !== undefined &&
                        !workspaceIdPattern.test(workspaceIdInput)
                    )
                        return invalid('workspaceId must be a workspace identifier')
                    if (name !== undefined && (name.length < 1 || name.length > 200))
                        return invalid('name must be between 1 and 200 characters')
                } else {
                    let parsed: unknown
                    try {
                        parsed = JSON.parse(await request.text())
                    } catch {
                        return invalid(
                            'Send the archive as binary application/zip, or as JSON with a base64 archive field'
                        )
                    }
                    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
                        return invalid(
                            'Send the archive as binary application/zip, or as JSON with a base64 archive field'
                        )
                    const body = parsed as Record<string, unknown>
                    if (typeof body.archive !== 'string' || body.archive.length < 8)
                        return invalid('archive must be the base64-encoded zip archive')
                    if (body.archive.length > maxJsonArchiveCharacters)
                        return status(413, {
                            error: {
                                code: 'payload_too_large',
                                message:
                                    'The JSON archive exceeds the request-body limit; send the zip as binary application/zip instead (up to the 128 MiB import limit)',
                            },
                        })
                    if (
                        body.workspaceId !== undefined &&
                        (typeof body.workspaceId !== 'string' ||
                            !workspaceIdPattern.test(body.workspaceId))
                    )
                        return invalid('workspaceId must be a workspace identifier')
                    if (
                        body.name !== undefined &&
                        (typeof body.name !== 'string' ||
                            body.name.length < 1 ||
                            body.name.length > 200)
                    )
                        return invalid('name must be between 1 and 200 characters')
                    workspaceIdInput = body.workspaceId as string | undefined
                    name = body.name as string | undefined
                    archiveText = body.archive
                }
                const workspaceId =
                    workspaceIdInput ??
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
                let bytes: Uint8Array
                if (isZip) {
                    // Bounded while reading: the upload stream is counted
                    // against the import ceiling and cancelled past it, so
                    // an oversized archive is refused without buffering
                    // base64 JSON or decoding anything first.
                    const read = await readBoundedRequestBytes(request, importLimit)
                    if (!read.ok && read.reason === 'too_large')
                        return status(413, {
                            error: {
                                code: 'payload_too_large',
                                message: `The archive exceeds the ${limitLabel} import limit`,
                            },
                        })
                    if (!read.ok)
                        return status(422, {
                            error: { code: 'empty_archive', message: 'The archive is empty' },
                        })
                    bytes = read.bytes
                } else {
                    // The JSON path validated the archive field above.
                    const archive = archiveText as string
                    // Bound before allocation: the decoded size follows from
                    // the base64 length alone, so an oversized archive is
                    // refused without decoding it into memory first.
                    if (archive.length % 4 !== 0)
                        return status(422, {
                            error: {
                                code: 'not_a_postdot_archive',
                                message: 'The archive is not valid base64',
                            },
                        })
                    if (decodedBase64Length(archive.length, base64Padding(archive)) > importLimit)
                        return status(413, {
                            error: {
                                code: 'payload_too_large',
                                message: `The archive exceeds the ${limitLabel} import limit`,
                            },
                        })
                    bytes = Buffer.from(archive, 'base64')
                }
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
                        ...(name === undefined ? {} : { name }),
                    })
                    // As when a project is created: without it, nobody could open the project.
                    const owner = await options.access.ensureProjectOwnerMembership({
                        projectId: result.projectId,
                        userId: user.id,
                    })
                    if (owner === null)
                        throw new Error('The project owner membership could not be created')
                    return status(201, {
                        projectId: result.projectId,
                        counts: { ...result.counts },
                        skipped: [...result.skipped],
                    })
                } catch (error) {
                    if (error instanceof ProjectArchiveImportError)
                        return status(422, { error: { code: error.code, message: error.message } })
                    if (error instanceof ProjectArchiveVersionError)
                        return status(422, {
                            error: { code: 'unsupported_archive_version', message: error.message },
                        })
                    throw error
                }
            }
        )
}
