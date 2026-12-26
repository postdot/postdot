import { describe, expect, it } from 'bun:test'

import type { PostdotAuth } from '@postdot/auth'
import { ProjectArchiveVersionError } from '@postdot/core'
import type { AccessStore, ProjectArchiveStore, ProjectExportRecord } from '@postdot/db'
import type { MediaStore } from '@postdot/media'

import { createAuthenticatedElysia } from '../../plugins/auth'
import { canApiKeyAccessRequest } from '../projects/api-key-permissions'
import { decodedBase64Length, registerExportRoutes, type ExportRouteOptions } from './export-routes'
import { ProjectArchiveImportError } from './project-archive'

const baseURL = 'http://localhost:3000'
const archiveBase64 = Buffer.from('archive-bytes').toString('base64')
const now = 1_800_000_000_000
const projectA = 'project-a'
const projectB = 'project-b'

type Role = 'viewer' | 'editor' | 'owner'
const ranks: Record<Role, number> = { viewer: 1, editor: 2, owner: 3 }

interface KeyRecord {
    readonly keyId: string
    readonly name: string | null
    readonly projectIds: readonly string[] | null
    readonly ownerUserId: string
    readonly displayName: string
    readonly permissions: Record<string, readonly string[]> | null
}

function record(overrides: Partial<ProjectExportRecord>): ProjectExportRecord {
    return {
        id: 'export-a1',
        projectId: projectA,
        status: 'ready',
        token: 'tok_ready_aaaaaaaa',
        mediaKey: 'exports/project-a/export-a1.zip',
        bytes: 9,
        error: null,
        createdAt: now - 1_000,
        completedAt: now - 500,
        expiresAt: now + 60_000,
        ...overrides,
    }
}

function setup(
    options: {
        readonly importer?: ExportRouteOptions['importer']
        readonly maxImportArchiveBytes?: number
    } = {}
) {
    const memberships = new Map<string, Map<string, Role>>([
        ['editor-1', new Map([[projectA, 'editor']])],
        ['viewer-1', new Map([[projectA, 'viewer']])],
        ['outsider-1', new Map([[projectB, 'editor']])],
    ])
    const records: ProjectExportRecord[] = [
        record({}),
        record({
            id: 'export-a2',
            token: 'tok_expired_aaaaaa',
            expiresAt: now - 1,
        }),
        record({
            id: 'export-a3',
            token: 'tok_queued_aaaaaa',
            status: 'queued',
            mediaKey: null,
            bytes: null,
            completedAt: null,
        }),
        record({ id: 'export-b1', projectId: projectB, token: 'tok_ready_bbbbbbb' }),
        // Expired and already swept: the object is gone and the key cleared.
        record({
            id: 'export-a4',
            token: 'tok_expired_cleaned',
            mediaKey: null,
            expiresAt: now - 1,
        }),
    ]
    const files = new Map([['exports/project-a/export-a1.zip', 'zip-bytes']])
    const keys = new Map<string, KeyRecord>([
        [
            'key-scoped-a',
            {
                keyId: 'key-a',
                name: 'Scoped A',
                projectIds: [projectA],
                ownerUserId: 'editor-1',
                displayName: 'Editor',
                permissions: null,
            },
        ],
        [
            'key-scoped-b',
            {
                keyId: 'key-b',
                name: 'Scoped B',
                projectIds: [projectB],
                ownerUserId: 'editor-1',
                displayName: 'Editor',
                permissions: null,
            },
        ],
        [
            'key-manage-only',
            {
                keyId: 'key-c',
                name: 'Manage only',
                projectIds: [projectA],
                ownerUserId: 'editor-1',
                displayName: 'Editor',
                permissions: { project: ['manage'] },
            },
        ],
    ])
    const access = {
        canAccessProject: async (projectId: string, userId: string, role?: Role) => {
            const held = memberships.get(userId)?.get(projectId)
            if (held === undefined) return false
            return role === undefined ? true : ranks[held] >= ranks[role]
        },
        getDefaultWorkspaceForUser: async (userId: string) =>
            userId === 'editor-1' ? { id: 'ws-1' } : null,
        canManageWorkspace: async (workspaceId: string, userId: string) =>
            workspaceId === 'ws-1' && userId === 'editor-1',
        ensureProjectOwnerMembership: async ({ userId }: { readonly userId: string }) => ({
            userId,
            role: 'owner',
        }),
    } as unknown as AccessStore
    const store = {
        list: async (projectId: string) => records.filter(row => row.projectId === projectId),
        get: async (projectId: string, exportId: string) =>
            records.find(row => row.projectId === projectId && row.id === exportId) ?? null,
        byToken: async (token: string) => records.find(row => row.token === token) ?? null,
        request: async (input: {
            readonly id: string
            readonly projectId: string
            readonly requestedByUserId: string
            readonly token: string
            readonly createdAt: number
            readonly expiresAt: number
        }) => {
            const created: ProjectExportRecord = {
                ...input,
                status: 'queued',
                mediaKey: null,
                bytes: null,
                error: null,
                completedAt: null,
            }
            records.push(created)
            return created
        },
    } as unknown as ProjectArchiveStore
    const media = {
        open: async (key: string) => {
            const body = files.get(key)
            if (body === undefined) return null
            return {
                metadata: { key, size: body.length, lastModified: new Date(now) },
                range: null,
                stream: new ReadableStream<Uint8Array>({
                    start(controller) {
                        controller.enqueue(new TextEncoder().encode(body))
                        controller.close()
                    },
                }),
            }
        },
    } as unknown as MediaStore
    const auth = {
        api: {
            getSession: async ({ headers }: { readonly headers: Headers }) => {
                const id = headers.get('x-test-user')
                if (id === null) return null
                return {
                    user: { id, name: id, email: null, twoFactorEnabled: true },
                    session: { id: `session-${id}` },
                }
            },
        },
    } as unknown as PostdotAuth
    const authenticated = createAuthenticatedElysia(auth, {
        authenticateBetterAuthProjectApiKey: async (token: string) => keys.get(token) ?? null,
        authorizeUserApiKeyRequest: (method, path, permissions, projectIds) =>
            canApiKeyAccessRequest(method, path, permissions, projectIds ?? null),
        authorizeProjectAccess: async (projectId, userId) =>
            access.canAccessProject(projectId, userId),
    })
    let counter = 0
    const app = registerExportRoutes(authenticated, {
        store,
        access,
        media,
        manualStore: {} as never,
        database: {} as never,
        now: () => now,
        newId: () => `new-${++counter}`,
        ...(options.importer === undefined ? {} : { importer: options.importer }),
        ...(options.maxImportArchiveBytes === undefined
            ? {}
            : { maxImportArchiveBytes: options.maxImportArchiveBytes }),
    } satisfies ExportRouteOptions)
    return { app, memberships }
}

const asUser = (userId: string) => ({ 'x-test-user': userId })
const asKey = (token: string) => ({ authorization: `Bearer ${token}` })

function get(path: string, headers: Record<string, string>) {
    return new Request(`${baseURL}${path}`, { headers })
}

function postImport(body: unknown, headers: Record<string, string>) {
    return new Request(`${baseURL}/api/exports/import`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify(body),
    })
}

describe('project archive access', () => {
    it('lets a project editor list, read and download', async () => {
        const { app } = setup()
        const list = await app.handle(get(`/api/projects/${projectA}/exports`, asUser('editor-1')))
        expect(list.status).toBe(200)
        const listed = (await list.json()) as {
            readonly exports: readonly { readonly downloadUrl: string | null }[]
        }
        expect(listed.exports[0]?.downloadUrl).toBe('/api/project-exports/tok_ready_aaaaaaaa')

        const read = await app.handle(
            get(`/api/projects/${projectA}/exports/export-a1`, asUser('editor-1'))
        )
        expect(read.status).toBe(200)

        const download = await app.handle(
            get('/api/project-exports/tok_ready_aaaaaaaa', asUser('editor-1'))
        )
        expect(download.status).toBe(200)
        expect(await download.text()).toBe('zip-bytes')
    })

    it('denies a viewer the list, the read and the download', async () => {
        const { app } = setup()
        for (const path of [
            `/api/projects/${projectA}/exports`,
            `/api/projects/${projectA}/exports/export-a1`,
            '/api/project-exports/tok_ready_aaaaaaaa',
        ]) {
            const response = await app.handle(get(path, asUser('viewer-1')))
            expect(response.status, path).toBe(404)
        }
        // A known token must not reveal expiry or state to a viewer either.
        const expired = await app.handle(
            get('/api/project-exports/tok_expired_aaaaaa', asUser('viewer-1'))
        )
        expect(expired.status).toBe(404)
        const queued = await app.handle(
            get('/api/project-exports/tok_queued_aaaaaa', asUser('viewer-1'))
        )
        expect(queued.status).toBe(404)
    })

    it('denies a member of another project', async () => {
        const { app } = setup()
        const list = await app.handle(
            get(`/api/projects/${projectA}/exports`, asUser('outsider-1'))
        )
        expect(list.status).toBe(404)
        const download = await app.handle(
            get('/api/project-exports/tok_ready_aaaaaaaa', asUser('outsider-1'))
        )
        expect(download.status).toBe(404)
    })

    it('denies download after membership is revoked', async () => {
        const { app, memberships } = setup()
        const before = await app.handle(
            get('/api/project-exports/tok_ready_aaaaaaaa', asUser('editor-1'))
        )
        expect(before.status).toBe(200)
        memberships.get('editor-1')?.delete(projectA)
        const after = await app.handle(
            get('/api/project-exports/tok_ready_aaaaaaaa', asUser('editor-1'))
        )
        expect(after.status).toBe(404)
        const list = await app.handle(get(`/api/projects/${projectA}/exports`, asUser('editor-1')))
        expect(list.status).toBe(404)
    })

    it('still answers expired and not-ready to an editor with access', async () => {
        const { app } = setup()
        const expired = await app.handle(
            get('/api/project-exports/tok_expired_aaaaaa', asUser('editor-1'))
        )
        expect(expired.status).toBe(410)
        // A swept expiry (key cleared) still answers expired, never not-ready.
        const swept = await app.handle(
            get('/api/project-exports/tok_expired_cleaned', asUser('editor-1'))
        )
        expect(swept.status).toBe(410)
        const queued = await app.handle(
            get('/api/project-exports/tok_queued_aaaaaa', asUser('editor-1'))
        )
        expect(queued.status).toBe(409)
        const missing = await app.handle(
            get('/api/project-exports/tok_unknown_aaaaaa', asUser('editor-1'))
        )
        expect(missing.status).toBe(404)
    })

    it('requires authentication for a download', async () => {
        const { app } = setup()
        const anonymous = await app.handle(get('/api/project-exports/tok_ready_aaaaaaaa', {}))
        expect(anonymous.status).toBe(401)
        const badKey = await app.handle(
            get('/api/project-exports/tok_ready_aaaaaaaa', asKey('key-nope'))
        )
        expect(badKey.status).toBe(401)
    })
})

describe('project archive API keys', () => {
    it('lets a key scoped to the project download', async () => {
        const { app } = setup()
        const response = await app.handle(
            get('/api/project-exports/tok_ready_aaaaaaaa', asKey('key-scoped-a'))
        )
        expect(response.status).toBe(200)
        expect(await response.text()).toBe('zip-bytes')
    })

    it('denies a key scoped to another project without revealing state', async () => {
        const { app } = setup()
        // The key owner edits project A; the key itself is scoped to project B.
        const ready = await app.handle(
            get('/api/project-exports/tok_ready_aaaaaaaa', asKey('key-scoped-b'))
        )
        expect(ready.status).toBe(404)
        const expired = await app.handle(
            get('/api/project-exports/tok_expired_aaaaaa', asKey('key-scoped-b'))
        )
        expect(expired.status).toBe(404)
        const queued = await app.handle(
            get('/api/project-exports/tok_queued_aaaaaa', asKey('key-scoped-b'))
        )
        expect(queued.status).toBe(404)
    })

    it('denies a key without the download capability', async () => {
        const { app } = setup()
        const response = await app.handle(
            get('/api/project-exports/tok_ready_aaaaaaaa', asKey('key-manage-only'))
        )
        expect(response.status).toBe(403)
    })

    it('denies a revoked owner through its key', async () => {
        const { app, memberships } = setup()
        memberships.get('editor-1')?.delete(projectA)
        const response = await app.handle(
            get('/api/project-exports/tok_ready_aaaaaaaa', asKey('key-scoped-a'))
        )
        expect(response.status).toBe(404)
    })
})

describe('project archive import boundary', () => {
    it('maps an unsupported archive version to 422', async () => {
        const { app } = setup({
            importer: async () => {
                throw new ProjectArchiveVersionError(2, 1)
            },
        })
        const response = await app.handle(
            postImport({ archive: archiveBase64 }, asUser('editor-1'))
        )
        expect(response.status).toBe(422)
        const body = (await response.json()) as { readonly error: { readonly code: string } }
        expect(body.error.code).toBe('unsupported_archive_version')
    })

    it('maps an invalid archive to 422', async () => {
        const { app } = setup({
            importer: async () => {
                throw new ProjectArchiveImportError(
                    'not_a_postdot_archive',
                    'The archive is damaged'
                )
            },
        })
        const response = await app.handle(
            postImport({ archive: archiveBase64 }, asUser('editor-1'))
        )
        expect(response.status).toBe(422)
    })

    it('rejects malformed base64 before the importer runs', async () => {
        let called = false
        const { app } = setup({
            importer: async () => {
                called = true
                throw new Error('unreachable')
            },
        })
        const response = await app.handle(
            postImport({ archive: 'a'.repeat(10) }, asUser('editor-1'))
        )
        expect(response.status).toBe(422)
        expect(called).toBe(false)
    })

    it('requires a workspace manager and never reaches the importer without one', async () => {
        let called = false
        const { app } = setup({
            importer: async () => {
                called = true
                throw new Error('unreachable')
            },
        })
        const response = await app.handle(
            postImport({ archive: archiveBase64, workspaceId: 'ws-1' }, asUser('viewer-1'))
        )
        expect(response.status).toBe(403)
        expect(called).toBe(false)
    })

    it('imports a binary zip body and hands its bytes to the importer', async () => {
        const seen: string[] = []
        const { app } = setup({
            importer: async input => {
                for await (const chunk of input.source) seen.push(new TextDecoder().decode(chunk))
                return { projectId: 'project-new', counts: { posts: 1 }, skipped: ['channels'] }
            },
        })
        const response = await app.handle(
            new Request(`${baseURL}/api/exports/import?workspaceId=ws-1&name=Imported`, {
                method: 'POST',
                headers: { 'content-type': 'application/zip', ...asUser('editor-1') },
                body: 'archive-bytes',
            })
        )
        expect(response.status).toBe(201)
        expect(seen.join('')).toBe('archive-bytes')
        const body = (await response.json()) as { readonly projectId: string }
        expect(body.projectId).toBe('project-new')
    })

    it('refuses a binary zip past the import ceiling before the importer runs', async () => {
        let called = false
        const { app } = setup({
            maxImportArchiveBytes: 8,
            importer: async () => {
                called = true
                throw new Error('unreachable')
            },
        })
        const response = await app.handle(
            new Request(`${baseURL}/api/exports/import?workspaceId=ws-1`, {
                method: 'POST',
                headers: { 'content-type': 'application/zip', ...asUser('editor-1') },
                body: 'archive-bytes-past-eight',
            })
        )
        expect(response.status).toBe(413)
        const body = (await response.json()) as { readonly error: { readonly code: string } }
        expect(body.error.code).toBe('payload_too_large')
        expect(called).toBe(false)
    })

    it('requires a workspace manager for a binary import too', async () => {
        let called = false
        const { app } = setup({
            importer: async () => {
                called = true
                throw new Error('unreachable')
            },
        })
        const response = await app.handle(
            new Request(`${baseURL}/api/exports/import?workspaceId=ws-1`, {
                method: 'POST',
                headers: { 'content-type': 'application/zip', ...asUser('viewer-1') },
                body: 'archive-bytes',
            })
        )
        expect(response.status).toBe(403)
        expect(called).toBe(false)
    })

    it('keeps the JSON base64 form working for small archives', async () => {
        const seen: string[] = []
        const { app } = setup({
            importer: async input => {
                for await (const chunk of input.source) seen.push(new TextDecoder().decode(chunk))
                return { projectId: 'project-json', counts: {}, skipped: [] }
            },
        })
        const response = await app.handle(
            postImport({ archive: archiveBase64, workspaceId: 'ws-1' }, asUser('editor-1'))
        )
        expect(response.status).toBe(201)
        expect(seen.join('')).toBe('archive-bytes')
    })

    it('bounds the decoded archive by the base64 length alone', () => {
        expect(decodedBase64Length(4, 2)).toBe(1)
        expect(decodedBase64Length(4, 0)).toBe(3)
        // The largest base64 text for the core limit decodes to at most the limit.
        const maxBytes = 128 * 1024 * 1024
        const characters = Math.ceil(maxBytes / 3) * 4
        expect(decodedBase64Length(characters, 1)).toBeLessThanOrEqual(maxBytes)
        expect(decodedBase64Length(characters + 4, 0)).toBeGreaterThan(maxBytes)
    })
})
