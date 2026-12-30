import { projectSourceLimits, type ProjectSource, type ProjectSourceLimits } from '@postdot/core'
import {
    createCustomHttpEndpointAuthorizer,
    CustomHttpPolicyError,
    CustomHttpResolutionError,
    type CustomHttpEgressOptions,
} from '@postdot/custom-http'
import type { AccessStore, MediaAssetStore, ProjectSourceStore } from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes } from '../../plugins/auth'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { parseRepositoryUrl } from './repo-reader'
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

export interface SourceRouteOptions {
    readonly store: ProjectSourceStore
    readonly access: AccessStore
    readonly mediaAssets?: Pick<MediaAssetStore, 'getAsset'>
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
                    kind: kindSchema,
                    name: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
                    address: Type.Optional(Type.String({ minLength: 1, maxLength: 2_000 })),
                    mediaAssetId: Type.Optional(id),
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
                        'Attaches a public site, single page, public GitHub/GitLab repository, media library file (text, Markdown, CSV, PDF), or written note to a project. Public web addresses are checked against the outbound egress policy when added and again on every refresh.',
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

                let normalizedAddress: string | null = null
                let mediaAssetId: string | null = null
                let noteText: string | null = null
                let fallbackName = 'Source'

                if (body.kind === 'site' || body.kind === 'page' || body.kind === 'repository') {
                    if (options.demoMode === true) {
                        return status(403, {
                            error: {
                                code: 'demo_restricted',
                                message: 'Remote sources cannot be added in demo mode',
                            },
                        })
                    }
                    if (body.address === undefined || body.address.trim() === '') {
                        return status(400, {
                            error: {
                                code: 'invalid_source',
                                message: 'A web address is required for this source kind',
                            },
                        })
                    }
                    try {
                        const parsed = normalizePublicSourceUrl(body.address.trim())
                        if (ownHosts.has(parsed.hostname.toLowerCase())) {
                            return status(400, {
                                error: {
                                    code: 'blocked_address',
                                    message: 'Sources cannot point at this Postdot installation',
                                },
                            })
                        }
                        if (body.kind === 'repository') {
                            const repo = parseRepositoryUrl(parsed.href)
                            normalizedAddress = repo.webUrl
                            await authorizer.authorize(new URL(repo.archiveUrl).origin)
                        } else {
                            normalizedAddress = parsed.href
                            await authorizer.authorize(parsed.origin)
                        }
                    } catch (error) {
                        if (error instanceof SourceHttpError) {
                            return status(400, {
                                error: { code: error.code, message: error.message },
                            })
                        }
                        if (error instanceof CustomHttpPolicyError) {
                            return status(400, {
                                error: {
                                    code: 'blocked_address',
                                    message: 'Only public web addresses can be added as sources',
                                },
                            })
                        }
                        if (error instanceof CustomHttpResolutionError) {
                            return status(400, {
                                error: {
                                    code: 'unreachable_address',
                                    message: 'That address could not be resolved',
                                },
                            })
                        }
                        return status(400, {
                            error: {
                                code: 'invalid_url',
                                message: 'That is not a valid public web address',
                            },
                        })
                    }
                } else if (body.kind === 'file') {
                    if (body.mediaAssetId === undefined) {
                        return status(400, {
                            error: {
                                code: 'invalid_source',
                                message: 'A media library file id is required for a file source',
                            },
                        })
                    }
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
                    mediaAssetId = body.mediaAssetId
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
                    fallbackName = 'Note'
                }

                const name =
                    body.name?.trim() || defaultNameFor(body.kind, normalizedAddress, fallbackName)
                const created = await options.store.create({
                    id: newId(),
                    projectId: params.projectId,
                    kind: body.kind,
                    name,
                    address: normalizedAddress,
                    mediaAssetId,
                    noteText,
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
        .patch(
            '/api/projects/:projectId/sources/:sourceId',
            {
                auth: true,
                params: Type.Object({ projectId: id, sourceId: id }),
                body: Type.Object({
                    name: Type.Optional(Type.String({ minLength: 1, maxLength: 160 })),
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
                    summary: 'Rename a project source or update a note source',
                    description:
                        'Changes the display name of any source. For a note source, text can also be updated directly.',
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
                if (body.name === undefined && body.text === undefined) {
                    return { source: presentSource(existing) }
                }

                const updated =
                    existing.kind === 'note'
                        ? await options.store.updateNote(params.projectId, params.sourceId, {
                              ...(body.name === undefined ? {} : { name: body.name }),
                              ...(body.text === undefined ? {} : { text: body.text }),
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
                    200: Type.Object({ deleted: Type.Literal(true) }),
                    ...errors,
                },
                detail: {
                    operationId: 'deleteProjectSource',
                    summary: 'Remove a project source and erase its reading copies',
                    description:
                        'Deletes the source and every stored reading copy and search index entry belonging to it.',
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
                const removed = await options.store.remove(params.projectId, params.sourceId)
                if (!removed)
                    return status(404, {
                        error: { code: 'not_found', message: 'Source not found' },
                    })
                return { deleted: true as const }
            }
        )

    return preserveAuthenticatedRoutes<Routes & (typeof routeGroup)['~Routes']>(routeGroup)
}
