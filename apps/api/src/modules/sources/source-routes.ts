import {
    maxPastedFileBytes,
    projectSourceLimits,
    readSourceAddress,
    sourceRemovalGraceMs,
    studioAssistantKeyName,
    unsupportedSocialSource,
    type ProjectSource,
    type ProjectSourceLimits,
} from '@postdot/core'
import {
    createCustomHttpEndpointAuthorizer,
    CustomHttpPolicyError,
    CustomHttpResolutionError,
    type CustomHttpEgressOptions,
} from '@postdot/custom-http'
import type { AccessStore, MediaAssetStore, ProjectSourceStore } from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes } from '../../plugins/auth'
import { parseMediaByteRange } from '../media/byte-range'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { FileSourceError, readFileDocuments, type FileDocumentPart } from './file-reader'
import { driveAddressPrefix, type DriveService } from './google-drive'
import { parseRepositoryUrl } from './repo-reader'
import { ServiceError } from './service'
import { normalizePublicSourceUrl, SourceHttpError } from './source-http'

/**
 * Project sources API: list, add, inspect state, rename/update, refresh, and remove.
 *
 * Reading needs any project role (`viewer`); adding, renaming, refreshing, or
 * removing needs `editor`. Public web addresses are checked against the shared
 * outbound egress policy (with no private-network exceptions) at add time and
 * again on every refresh.
 */

const id = Type.String({ minLength: 1, maxLength: 100, pattern: '^[A-Za-z0-9_-]+$' })
const nullableText = Type.Union([Type.String(), Type.Null()])
const nullableInt = Type.Union([Type.Integer(), Type.Null()])
const kindSchema = Type.Union([
    Type.Literal('site'),
    Type.Literal('page'),
    Type.Literal('repository'),
    Type.Literal('file'),
    Type.Literal('note'),
])
const stateSchema = Type.Union([
    Type.Literal('reading'),
    Type.Literal('ready'),
    Type.Literal('partly_read'),
    Type.Literal('failed'),
])

const sourceSchema = Type.Object({
    id,
    kind: kindSchema,
    name: Type.String(),
    address: nullableText,
    mediaAssetId: nullableText,
    state: stateSchema,
    failureReason: nullableText,
    problem: Type.Union([
        Type.Literal('unreachable'),
        Type.Literal('missing'),
        Type.Literal('repository_missing'),
        Type.Literal('refused'),
        Type.Literal('unsupported'),
        Type.Literal('too_large'),
        Type.Literal('blocked'),
        Type.Literal('file_missing'),
        Type.Literal('unreadable'),
        Type.Literal('empty'),
        Type.Literal('no_text'),
        Type.Literal('partial'),
        Type.Literal('partial_project'),
        Type.Literal('unknown'),
        Type.Null(),
    ]),
    connectionId: nullableText,
    ours: Type.Boolean(),
    lastReadAt: nullableInt,
    nextRefreshAt: nullableInt,
    consecutiveFailures: Type.Integer(),
    documentCount: Type.Integer(),
    totalBytes: Type.Integer(),
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
})

const documentMetaSchema = Type.Object({
    id,
    path: Type.String(),
    address: Type.String(),
    title: Type.String(),
    charCount: Type.Integer(),
    byteSize: Type.Integer(),
    updatedAt: Type.Integer(),
})

const errors = {
    400: errorResponse,
    401: errorResponse,
    403: errorResponse,
    404: errorResponse,
    409: errorResponse,
}

function presentSource(source: ProjectSource) {
    return {
        id: source.id,
        kind: source.kind,
        name: source.name,
        address: source.address,
        mediaAssetId: source.mediaAssetId,
        state: source.state,
        failureReason: source.failureReason,
        problem: source.problem,
        connectionId: source.credentialId,
        ours: source.oursAt !== null,
        lastReadAt: source.lastReadAt,
        nextRefreshAt: source.nextRefreshAt,
        consecutiveFailures: source.consecutiveFailures,
        documentCount: source.documentCount,
        totalBytes: source.totalBytes,
        createdAt: source.createdAt,
        updatedAt: source.updatedAt,
    }
}

function defaultNameFor(
    kind: ProjectSource['kind'],
    address: string | null,
    fallback: string
): string {
    if (address !== null) {
        try {
            const url = new URL(address)
            if (kind === 'repository') {
                return url.pathname.replace(/^\/+|\/+$/g, '') || url.hostname
            }
            if (kind === 'page' && url.pathname !== '/' && url.pathname !== '') {
                return `${url.hostname}${url.pathname}`.slice(0, 120)
            }
            return url.hostname
        } catch {
            // Fall through
        }
    }
    return fallback
}

/** What a note is called while nobody names it: its first words. */
function firstWords(text: string): string {
    const line = text
        .split('\n')
        .map(item => item.replace(/^[#>*\-\s]+/u, '').trim())
        .find(item => item !== '')
    if (line === undefined) return 'Note'
    return line.length <= 60 ? line : `${line.slice(0, 60).replace(/\s+\S*$/u, '')}…`
}

const safeInlineOriginalTypes = new Set([
    'application/pdf',
    'image/png',
    'image/jpeg',
    'image/webp',
    'image/gif',
    'image/avif',
    'text/plain',
    'text/csv',
])

function safeOriginalFilename(name: string): string {
    const cleaned = name
        .replace(/[\r\n"\\]/g, '_')
        .replace(/[^\x20-\x7e]/g, '_')
        .trim()
        .slice(0, 140)
    return cleaned || 'source'
}

function safeOriginalHeaders(
    mime: string,
    filename: string,
    extra: Record<string, string> = {}
): Record<string, string> {
    const baseMime = mime.split(';')[0]!.trim().toLowerCase()
    const inline = safeInlineOriginalTypes.has(baseMime)
    return {
        'content-type': inline ? baseMime : 'application/octet-stream',
        'content-disposition': `${inline ? 'inline' : 'attachment'}; filename="${safeOriginalFilename(filename)}"`,
        'content-security-policy': "default-src 'none'; sandbox",
        'x-content-type-options': 'nosniff',
        'cross-origin-resource-policy': 'same-origin',
        'cache-control': 'private, no-store',
        ...extra,
    }
}

function ifRangeMatches(
    ifRange: string | null,
    etag: string | null,
    lastModified: string
): boolean {
    if (ifRange === null) return true
    const trimmed = ifRange.trim()
    return (etag !== null && trimmed === etag) || trimmed === lastModified
}

export interface SourceRouteOptions {
    readonly store: ProjectSourceStore
    readonly access: AccessStore
    readonly mediaAssets?: Pick<MediaAssetStore, 'getAsset'> &
        Partial<Pick<MediaAssetStore, 'openAssetContent'>>
    readonly drive?: Pick<DriveService, 'openOriginal'>
    readonly limits?: Partial<ProjectSourceLimits>
    readonly ownOrigins?: readonly string[]
    readonly demoMode?: boolean
    readonly now?: () => number
    readonly newId?: () => string
    readonly resolveHostname?: CustomHttpEgressOptions['resolveHostname']
    /** Called after adding or refreshing a source so the background runtime picks it up immediately. */
    readonly onChanged?: () => void
}

export function registerSourceRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    options: SourceRouteOptions
) {
    const limits: ProjectSourceLimits = { ...projectSourceLimits, ...options.limits }
    const now = options.now ?? Date.now
    const newId = options.newId ?? (() => crypto.randomUUID())
    const ownHosts = new Set(
        (options.ownOrigins ?? [])
            .map(origin => {
                try {
                    return new URL(origin).hostname.toLowerCase()
                } catch {
                    return null
                }
            })
            .filter((host): host is string => host !== null)
    )

    const authorizer = createCustomHttpEndpointAuthorizer({
        privateDestinations: [],
        ...(options.resolveHostname === undefined
            ? {}
            : { resolveHostname: options.resolveHostname }),
    })

    const refuse = (code: string, message: string) => ({ error: { code, message } })

    /** An address that may be read, or why not. */
    async function checkAddress(
        kind: 'site' | 'page' | 'repository' | undefined,
        typed: string
    ): Promise<
        | { readonly kind: 'site' | 'page' | 'repository'; readonly address: string }
        | { readonly status: 400 | 403; readonly body: ReturnType<typeof refuse> }
    > {
        if (options.demoMode === true)
            return {
                status: 403,
                body: refuse('demo_restricted', 'Remote sources cannot be added in demo mode'),
            }
        const found = readSourceAddress(typed)
        try {
            const parsed = normalizePublicSourceUrl(
                found === null
                    ? typed.trim()
                    : found.kind === 'web'
                      ? (found.page ?? found.site)
                      : found.address
            )
            if (ownHosts.has(parsed.hostname.toLowerCase()))
                return {
                    status: 400,
                    body: refuse(
                        'blocked_address',
                        'Sources cannot point at this Postdot installation'
                    ),
                }
            const social = unsupportedSocialSource(parsed.hostname)
            if (social !== null)
                return {
                    status: 400,
                    body: refuse(
                        'unsupported_source',
                        `Postdot sources cannot read social profiles yet (${social}). Only public websites, pages, public GitHub or GitLab repositories, library files and notes can be added.`
                    ),
                }
            // Without a kind, the address says what it is: a repository, a whole site or one page.
            const wanted =
                kind ??
                (found?.kind === 'repository'
                    ? 'repository'
                    : found?.page == null
                      ? 'site'
                      : 'page')
            if (wanted === 'repository') {
                const repo = parseRepositoryUrl(parsed.href)
                await authorizer.authorize(new URL(repo.archiveUrl).origin)
                return { kind: wanted, address: repo.webUrl }
            }
            await authorizer.authorize(parsed.origin)
            return { kind: wanted, address: parsed.href }
        } catch (error) {
            return {
                status: 400,
                body:
                    error instanceof SourceHttpError
                        ? refuse(error.code, error.message)
                        : error instanceof CustomHttpPolicyError
                          ? refuse(
                                'blocked_address',
                                'Only public web addresses can be added as sources'
                            )
                          : error instanceof CustomHttpResolutionError
                            ? refuse('unreachable_address', 'That address could not be resolved')
                            : refuse('invalid_url', 'That is not a valid public web address'),
            }
        }
    }

    const routeGroup = app
        .get(
            '/api/projects/:projectId/sources',
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                response: {
                    200: Type.Object({
                        sources: Type.Array(sourceSchema),
                        canManage: Type.Boolean(),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'listProjectSources',
                    summary: 'List the knowledge sources of a project',
                    description:
                        'Returns every source attached to the project (sites, pages, public repositories, media library files, and notes) with its reading state, document count, and total size.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const [sources, canManage] = await Promise.all([
                    options.store.list(params.projectId),
                    options.access.canAccessProject(params.projectId, user.id, 'editor'),
                ])
                return {
                    sources: sources.map(presentSource),
                    canManage,
                }
            }
        )
        .post(
            '/api/projects/:projectId/sources',
            {
                auth: true,
                params: Type.Object({ projectId: id }),
                body: Type.Object({
                    kind: Type.Optional(kindSchema),
                    name: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
                    address: Type.Optional(Type.String({ minLength: 1, maxLength: 2_000 })),
                    mediaAssetId: Type.Optional(id),
                    file: Type.Optional(
                        Type.Object({
                            name: Type.String({ minLength: 1, maxLength: 255 }),
                            base64: Type.String({
                                minLength: 1,
                                maxLength: Math.ceil(maxPastedFileBytes / 3) * 4,
                                description:
                                    'A text, Markdown, CSV or PDF file of up to 10 MB. Only its text is kept.',
                            }),
                        })
                    ),
                    text: Type.Optional(
                        Type.String({ minLength: 1, maxLength: projectSourceLimits.maxNoteChars })
                    ),
                }),
                response: {
                    201: Type.Object({ source: sourceSchema }),
                    ...errors,
                },
                detail: {
                    operationId: 'createProjectSource',
                    summary: 'Add a knowledge source to a project',
                    description:
                        'Without a kind, the address says what it is: a repository, a whole site when it leads to a home page, one page otherwise. Attaches a public site, single page, public GitHub/GitLab repository, media library file (text, Markdown, CSV, PDF), or written note to a project. Public web addresses are checked against the outbound egress policy when added and again on every refresh.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'Only project editors can manage sources',
                        },
                    })

                const usage = await options.store.projectUsage(params.projectId)
                if (usage.sourceCount >= limits.maxSourcesPerProject) {
                    return status(409, {
                        error: {
                            code: 'source_limit_reached',
                            message: `A project can have at most ${limits.maxSourcesPerProject} sources`,
                        },
                    })
                }

                let kind = body.kind ?? (body.file === undefined ? undefined : 'file')
                let normalizedAddress: string | null = null
                let mediaAssetId: string | null = null
                let noteText: string | null = null
                let fileDocuments: FileDocumentPart[] | undefined
                let filePartial = false
                let fallbackName = 'Source'

                if (kind === undefined && body.address === undefined)
                    return status(400, refuse('invalid_source', 'Give an address or a kind'))
                if (
                    kind === undefined ||
                    kind === 'site' ||
                    kind === 'page' ||
                    kind === 'repository'
                ) {
                    if (body.address === undefined || body.address.trim() === '')
                        return status(
                            400,
                            refuse(
                                'invalid_source',
                                'A web address is required for this source kind'
                            )
                        )
                    const checked = await checkAddress(kind, body.address)
                    if ('status' in checked) return status(checked.status, checked.body)
                    ;({ kind } = checked)
                    normalizedAddress = checked.address
                    if (
                        (await options.store.list(params.projectId)).some(
                            source => source.address === checked.address && source.kind === kind
                        )
                    )
                        return status(
                            409,
                            refuse('source_exists', 'This address is already a source here')
                        )
                } else if (kind === 'file') {
                    if (body.file !== undefined) {
                        try {
                            const bytes = new Uint8Array(Buffer.from(body.file.base64, 'base64'))
                            if (bytes.byteLength > maxPastedFileBytes)
                                throw new FileSourceError(
                                    'too_large',
                                    'The file exceeds the maximum readable size for a source.'
                                )
                            const read = await readFileDocuments(
                                body.file.name,
                                '',
                                bytes,
                                limits,
                                { path: 'file.md', title: body.file.name }
                            )
                            fileDocuments = read.documents
                            filePartial = read.partial
                        } catch (error) {
                            if (!(error instanceof FileSourceError)) throw error
                            return status(400, refuse(error.code, error.message))
                        }
                        fallbackName = body.file.name
                    } else if (body.mediaAssetId === undefined) {
                        return status(400, {
                            error: {
                                code: 'invalid_source',
                                message: 'A file is required for a file source',
                            },
                        })
                    } else {
                        if (
                            (await options.store.list(params.projectId)).some(
                                source =>
                                    source.kind === 'file' &&
                                    source.mediaAssetId === body.mediaAssetId
                            )
                        )
                            return status(
                                409,
                                refuse('source_exists', 'This file is already a source here')
                            )
                        if (options.mediaAssets !== undefined) {
                            const ref = await options.mediaAssets.getAsset(
                                params.projectId,
                                body.mediaAssetId,
                                user.id
                            )
                            if (ref === null || ref.asset.deletedAt !== null) {
                                return status(404, {
                                    error: {
                                        code: 'not_found',
                                        message: 'Media library file not found in this project',
                                    },
                                })
                            }
                            fallbackName = ref.asset.originalFilename || 'File'
                        }
                    }
                    mediaAssetId = body.file === undefined ? (body.mediaAssetId ?? null) : null
                } else {
                    if (body.text === undefined || body.text.trim() === '') {
                        return status(400, {
                            error: {
                                code: 'invalid_source',
                                message: 'Note text is required for a note source',
                            },
                        })
                    }
                    if (body.text.length > limits.maxNoteChars) {
                        return status(400, {
                            error: {
                                code: 'too_large',
                                message: `Note text cannot exceed ${limits.maxNoteChars} characters`,
                            },
                        })
                    }
                    noteText = body.text
                    fallbackName = firstWords(body.text)
                }

                const name =
                    body.name?.trim() || defaultNameFor(kind, normalizedAddress, fallbackName)
                const created = await options.store.create({
                    id: newId(),
                    projectId: params.projectId,
                    kind,
                    name,
                    // A page or a site says its own name once it is read.
                    autoNamed: !body.name?.trim() && (kind === 'site' || kind === 'page'),
                    address: normalizedAddress,
                    mediaAssetId,
                    noteText,
                    ...(fileDocuments === undefined ? {} : { fileDocuments, filePartial }),
                    createdByActorId: user.id,
                    now: now(),
                })
                if (created.kind !== 'note') options.onChanged?.()
                return status(201, { source: presentSource(created) })
            }
        )
        .get(
            '/api/projects/:projectId/sources/:sourceId',
            {
                auth: true,
                params: Type.Object({ projectId: id, sourceId: id }),
                response: {
                    200: Type.Object({
                        source: sourceSchema,
                        documents: Type.Array(documentMetaSchema),
                        /** The words of a note; null for anything else. */
                        text: nullableText,
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'getProjectSource',
                    summary: 'Inspect one project source and its indexed documents',
                    description:
                        'Returns the current state, last read time, failure reason, and list of indexed document titles and addresses for a source.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const source = await options.store.get(params.projectId, params.sourceId)
                if (source === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Source not found' },
                    })
                const docs = await options.store.listDocuments(params.projectId, params.sourceId)
                return {
                    source: presentSource(source),
                    text:
                        source.kind === 'note'
                            ? await options.store.noteText(params.projectId, params.sourceId)
                            : null,
                    documents: docs.map(doc => ({
                        id: doc.id,
                        path: doc.path,
                        address: doc.address,
                        title: doc.title,
                        charCount: doc.charCount,
                        byteSize: doc.byteSize,
                        updatedAt: doc.updatedAt,
                    })),
                }
            }
        )
        .get(
            '/api/projects/:projectId/sources/:sourceId/documents/:documentId',
            {
                auth: true,
                params: Type.Object({ projectId: id, sourceId: id, documentId: id }),
                response: {
                    200: Type.Object({
                        document: Type.Object({
                            id,
                            path: Type.String(),
                            address: Type.String(),
                            title: Type.String(),
                            body: Type.String(),
                            charCount: Type.Integer(),
                            byteSize: Type.Integer(),
                            updatedAt: Type.Integer(),
                        }),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'getProjectSourceDocument',
                    summary: 'Read one document copy of a project source',
                    description:
                        'Returns the words of one stored reading copy, so a person can read a private source inside Postdot instead of opening the place it came from.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                const doc = await options.store.document(
                    params.projectId,
                    params.sourceId,
                    params.documentId
                )
                if (doc === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Document not found' },
                    })
                return {
                    document: {
                        id: doc.id,
                        path: doc.path,
                        address: doc.address,
                        title: doc.title,
                        body: doc.body,
                        charCount: doc.charCount,
                        byteSize: doc.byteSize,
                        updatedAt: doc.updatedAt,
                    },
                }
            }
        )
        .get(
            '/api/projects/:projectId/sources/:sourceId/original',
            {
                auth: true,
                params: Type.Object({ projectId: id, sourceId: id }),
                detail: {
                    operationId: 'getProjectSourceOriginal',
                    summary: 'Stream the original file of a project source',
                    description:
                        'Streams the original bytes of a library file or Google Drive source with byte-range support and sandboxed headers so untrusted files never execute in Postdot’s origin.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, request, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, refuse('not_found', 'Project not found'))
                const source = await options.store.get(params.projectId, params.sourceId)
                if (source === null) return status(404, refuse('not_found', 'Source not found'))

                const rangeHeader = request.headers.get('range')

                if (source.kind === 'file' && source.mediaAssetId !== null) {
                    if (
                        options.mediaAssets === undefined ||
                        options.mediaAssets.openAssetContent === undefined
                    )
                        return status(
                            404,
                            refuse('not_found', 'Original file is not available for this source')
                        )
                    const ref = await options.mediaAssets.getAsset(
                        params.projectId,
                        source.mediaAssetId,
                        user.id
                    )
                    if (ref === null || ref.asset.deletedAt !== null)
                        return status(404, refuse('not_found', 'Original file not found'))
                    const original = ref.representations.find(
                        rep =>
                            rep.kind === 'original' &&
                            (rep.state === 'ready' || rep.state === 'deletion_requested')
                    )
                    if (original === undefined || original.byteSize === null)
                        return status(404, refuse('not_found', 'Original file not found'))
                    if (original.byteSize > limits.maxFileBytes)
                        return status(
                            413,
                            refuse(
                                'too_large',
                                'The original file exceeds the streaming size limit'
                            )
                        )
                    const trimmedRange = rangeHeader?.trim() ?? null
                    const normalizedRange =
                        trimmedRange !== null && /^bytes=/i.test(trimmedRange)
                            ? `bytes=${trimmedRange.slice(6)}`
                            : null
                    const isSingleRange = normalizedRange !== null && !normalizedRange.includes(',')
                    const parsedRange =
                        isSingleRange && normalizedRange !== null
                            ? parseMediaByteRange(normalizedRange, original.byteSize)
                            : null
                    if (isSingleRange && parsedRange === null) {
                        return new Response(null, {
                            status: 416,
                            headers: {
                                'content-range': `bytes */${original.byteSize}`,
                                'content-security-policy': "default-src 'none'; sandbox",
                                'x-content-type-options': 'nosniff',
                                'cache-control': 'private, no-store',
                            },
                        })
                    }
                    const ifRange = request.headers.get('if-range')
                    const expectedEtag = original.sha256 ? `"${original.sha256}"` : null
                    const expectedLastModified = new Date(original.updatedAt).toUTCString()
                    const honorRange =
                        parsedRange !== null &&
                        ifRangeMatches(ifRange, expectedEtag, expectedLastModified)
                    const effectiveRange = honorRange ? parsedRange : null
                    const opened = await options.mediaAssets.openAssetContent(
                        params.projectId,
                        source.mediaAssetId,
                        user.id,
                        effectiveRange ?? undefined
                    )
                    if (opened === null)
                        return status(404, refuse('not_found', 'Original file not found'))
                    const mime =
                        original.detectedContentType ??
                        original.declaredContentType ??
                        opened.contentType
                    return new Response(opened.stream, {
                        status: effectiveRange ? 206 : 200,
                        headers: safeOriginalHeaders(
                            mime,
                            ref.asset.originalFilename || source.name,
                            {
                                'content-length': String(
                                    effectiveRange
                                        ? effectiveRange.end - effectiveRange.start
                                        : opened.size
                                ),
                                'accept-ranges': 'bytes',
                                ...(effectiveRange
                                    ? {
                                          'content-range': `bytes ${effectiveRange.start}-${effectiveRange.end - 1}/${opened.size}`,
                                      }
                                    : {}),
                                etag: `"${opened.sha256}"`,
                                'last-modified': opened.lastModified.toUTCString(),
                            }
                        ),
                    })
                }

                if (
                    source.credentialId !== null &&
                    source.address !== null &&
                    source.address.startsWith(driveAddressPrefix) &&
                    options.drive !== undefined
                ) {
                    const fileId = source.address.slice(driveAddressPrefix.length)
                    try {
                        const opened = await options.drive.openOriginal(
                            params.projectId,
                            source.credentialId,
                            fileId,
                            {
                                rangeHeader,
                                maxBytes: limits.maxFileBytes,
                                signal: request.signal,
                            }
                        )
                        if (opened.status === 416) {
                            return new Response(null, {
                                status: 416,
                                headers: {
                                    ...(opened.contentRange
                                        ? { 'content-range': opened.contentRange }
                                        : {}),
                                    'content-security-policy': "default-src 'none'; sandbox",
                                    'x-content-type-options': 'nosniff',
                                    'cache-control': 'private, no-store',
                                },
                            })
                        }
                        return new Response(opened.stream, {
                            status: opened.status,
                            headers: safeOriginalHeaders(opened.contentType, opened.filename, {
                                ...(opened.contentLength !== null
                                    ? { 'content-length': String(opened.contentLength) }
                                    : {}),
                                ...(opened.acceptRanges ? { 'accept-ranges': 'bytes' } : {}),
                                ...(opened.contentRange
                                    ? { 'content-range': opened.contentRange }
                                    : {}),
                            }),
                        })
                    } catch (error) {
                        if (error instanceof ServiceError) {
                            if (error.code === 'too_large')
                                return status(
                                    413,
                                    refuse(
                                        'too_large',
                                        'The original file exceeds the streaming size limit'
                                    )
                                )
                            if (error.code === 'not_found')
                                return status(404, refuse('not_found', 'Original file not found'))
                            if (error.code === 'access_denied' || error.code === 'reconnect')
                                return status(
                                    409,
                                    refuse(
                                        'reconnect_required',
                                        'The Google Drive connection must be reconnected to open this file'
                                    )
                                )
                        }
                        return status(
                            502,
                            refuse('upstream_unavailable', 'Google Drive could not be reached')
                        )
                    }
                }

                return status(
                    404,
                    refuse('not_found', 'Original file is not available for this source')
                )
            }
        )
        .patch(
            '/api/projects/:projectId/sources/:sourceId',
            {
                auth: true,
                params: Type.Object({ projectId: id, sourceId: id }),
                body: Type.Object({
                    name: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
                    address: Type.Optional(Type.String({ minLength: 1, maxLength: 2_000 })),
                    text: Type.Optional(
                        Type.String({ minLength: 1, maxLength: projectSourceLimits.maxNoteChars })
                    ),
                }),
                response: {
                    200: Type.Object({ source: sourceSchema }),
                    ...errors,
                },
                detail: {
                    operationId: 'updateProjectSource',
                    summary: 'Rename a project source, change its address or update a note',
                    description:
                        'Changes the display name of any source. A site, a page or a repository can take another address: what was read of the old one is erased, the new one is read, and the source is no longer marked as yours. For a note source, text can also be updated directly.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status, authMethod }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'Only project editors can manage sources',
                        },
                    })
                const existing = await options.store.get(params.projectId, params.sourceId)
                if (existing === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Source not found' },
                    })

                if (body.text !== undefined && existing.kind !== 'note') {
                    return status(400, {
                        error: {
                            code: 'invalid_source',
                            message: 'Only note sources accept direct text updates',
                        },
                    })
                }
                if (body.address !== undefined) {
                    if (
                        existing.kind !== 'site' &&
                        existing.kind !== 'page' &&
                        existing.kind !== 'repository'
                    )
                        return status(
                            400,
                            refuse('invalid_source', 'This source does not have a web address')
                        )
                    if (existing.credentialId !== null && existing.address !== body.address)
                        return status(
                            400,
                            refuse(
                                'connected_source',
                                'Add another repository from the connection instead.'
                            )
                        )
                    const checked = await checkAddress(existing.kind, body.address)
                    if ('status' in checked) return status(checked.status, checked.body)
                    if (checked.address !== existing.address) {
                        await options.store.move(params.projectId, params.sourceId, {
                            address: checked.address,
                            name: defaultNameFor(existing.kind, checked.address, existing.name),
                            now: now(),
                        })
                        options.onChanged?.()
                    }
                }
                if (body.name === undefined && body.text === undefined) {
                    if (body.address !== undefined) {
                        const moved = await options.store.get(params.projectId, params.sourceId)
                        if (moved !== null) return { source: presentSource(moved) }
                    }
                    return { source: presentSource(existing) }
                }

                const updated =
                    existing.kind === 'note'
                        ? await options.store.updateNote(params.projectId, params.sourceId, {
                              ...(body.name === undefined ? {} : { name: body.name }),
                              ...(body.text === undefined ? {} : { text: body.text }),
                              // A note edited by an agent (any API key) is no longer what the
                              // person confirmed; editing it signed in on the page keeps "ours".
                              ...(body.text !== undefined && authMethod !== 'session'
                                  ? { clearOurs: true }
                                  : {}),
                              now: now(),
                          })
                        : await options.store.rename(
                              params.projectId,
                              params.sourceId,
                              body.name!,
                              now()
                          )
                if (updated === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Source not found' },
                    })
                return { source: presentSource(updated) }
            }
        )
        .post(
            '/api/projects/:projectId/sources/:sourceId/refresh',
            {
                auth: true,
                params: Type.Object({ projectId: id, sourceId: id }),
                response: {
                    202: Type.Object({ source: sourceSchema }),
                    ...errors,
                },
                detail: {
                    operationId: 'refreshProjectSource',
                    summary: 'Queue an immediate refresh of a project source',
                    description:
                        'Marks the source as reading and schedules it for immediate background refresh.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'Only project editors can manage sources',
                        },
                    })
                const updated = await options.store.requestRefresh(
                    params.projectId,
                    params.sourceId,
                    now()
                )
                if (updated === null)
                    return status(404, {
                        error: { code: 'not_found', message: 'Source not found' },
                    })
                if (updated.kind !== 'note') options.onChanged?.()
                return status(202, { source: presentSource(updated) })
            }
        )
        .delete(
            '/api/projects/:projectId/sources/:sourceId',
            {
                auth: true,
                params: Type.Object({ projectId: id, sourceId: id }),
                response: {
                    200: Type.Object({
                        deleted: Type.Literal(true),
                        /** Until then it can be taken back. */
                        restorableUntil: Type.Integer(),
                    }),
                    ...errors,
                },
                detail: {
                    operationId: 'deleteProjectSource',
                    summary: 'Remove a project source and erase its reading copies',
                    description:
                        'The source stops being readable at once. Ten minutes later it is erased for good, with every stored reading copy and search index entry belonging to it, unless it is restored before.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, {
                        error: { code: 'not_found', message: 'Project not found' },
                    })
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(403, {
                        error: {
                            code: 'forbidden',
                            message: 'Only project editors can manage sources',
                        },
                    })
                const removed = await options.store.remove(params.projectId, params.sourceId, now())
                if (!removed)
                    return status(404, {
                        error: { code: 'not_found', message: 'Source not found' },
                    })
                return { deleted: true as const, restorableUntil: now() + sourceRemovalGraceMs }
            }
        )
        .post(
            '/api/projects/:projectId/sources/:sourceId/restore',
            {
                auth: true,
                params: Type.Object({ projectId: id, sourceId: id }),
                response: { 200: Type.Object({ source: sourceSchema }), ...errors },
                detail: {
                    operationId: 'restoreProjectSource',
                    summary: 'Take back a project source that was just removed',
                    description:
                        'Works for ten minutes after the removal, while the source is not erased yet.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, refuse('not_found', 'Project not found'))
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(
                        403,
                        refuse('forbidden', 'Only project editors can manage sources')
                    )
                const at = now()
                const source = await options.store.restore(
                    params.projectId,
                    params.sourceId,
                    at,
                    at - sourceRemovalGraceMs
                )
                if (source === null)
                    return status(404, refuse('source_erased', 'This source is already erased'))
                if (source.state === 'reading') options.onChanged?.()
                return { source: presentSource(source) }
            }
        )
        .put(
            '/api/projects/:projectId/sources/:sourceId/ours',
            {
                auth: true,
                params: Type.Object({ projectId: id, sourceId: id }),
                body: Type.Object({ ours: Type.Boolean() }),
                response: { 200: Type.Object({ source: sourceSchema }), ...errors },
                detail: {
                    operationId: 'setProjectSourceOurs',
                    summary: 'Say whether everything in a source is written by your team',
                    description:
                        'When it is, a bot that is set to act alone may read the source and then publish without asking. The issues of a repository are never covered. A person decides this, signed in or with an API key that may write automations: the Assistant and the bots cannot. A new address switches it off.',
                    tags: ['Projects'],
                },
            },
            async ({ user, params, body, status, authMethod, apiKeyName }) => {
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'viewer')))
                    return status(404, refuse('not_found', 'Project not found'))
                if (!(await options.access.canAccessProject(params.projectId, user.id, 'editor')))
                    return status(
                        403,
                        refuse('forbidden', 'Only project editors can manage sources')
                    )
                // Their key does not have the right. Should it ever, they still do not decide this.
                if (authMethod === 'user_api_key' && apiKeyName === studioAssistantKeyName)
                    return status(
                        403,
                        refuse('person_required', 'Only a person can say that a source is theirs')
                    )
                const source = await options.store.setOurs(
                    params.projectId,
                    params.sourceId,
                    body.ours ? { actorId: user.id, at: now() } : null
                )
                if (source === null) return status(404, refuse('not_found', 'Source not found'))
                return { source: presentSource(source) }
            }
        )

    return preserveAuthenticatedRoutes<Routes & (typeof routeGroup)['~Routes']>(routeGroup)
}
