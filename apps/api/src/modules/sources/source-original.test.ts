import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { sourcePageAtOffset } from '@postdot/core'
import {
    createAccessStore,
    createMediaAssetStore,
    createProjectServiceStore,
    createProjectSourceStore,
    createSecretCipher,
} from '@postdot/db'
import { openTestDatabase, seedTestProject } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'
import { Elysia } from 'elysia'

import { createDriveService } from './google-drive'
import { registerSourceRoutes } from './source-routes'
import { runProjectSourceTool } from './source-tools'

function createAuthApp(userId: string) {
    return new Elysia().derive(() => ({
        user: {
            id: userId,
            email: `${userId}@example.test`,
            name: userId,
            role: 'user' as const,
        },
        session: { id: `session-${userId}`, userId },
    }))
}

describe('source original streaming and page citations', () => {
    test('resolves exact 1-based page numbers from page markers and path fallback', () => {
        const body =
            '<!-- page 1 -->\nIntro text\n<!-- page 2 -->\nSecond page clause\n<!-- page 3 -->\nThird page total'
        expect(sourcePageAtOffset(body, 0, 'manual.pdf')).toBe(1)
        expect(sourcePageAtOffset(body, body.indexOf('Intro'), 'manual.pdf')).toBe(1)
        expect(sourcePageAtOffset(body, body.indexOf('Second page'), 'manual.pdf')).toBe(2)
        expect(sourcePageAtOffset(body, body.indexOf('Third page'), 'manual.pdf')).toBe(3)
        expect(sourcePageAtOffset('Legacy body text', 5, 'manual.pdf#pages-0012')).toBe(12)
        expect(sourcePageAtOffset('Legacy range', 5, 'manual.pdf#pages-0012-0015')).toBeUndefined()
        expect(sourcePageAtOffset('<!-- page 7 -->\nNote', 20, 'notes.md')).toBeUndefined()
    })

    test('search_sources and read_source return exact page numbers in citations', async () => {
        const db = await openTestDatabase()
        try {
            const { project, actor } = await seedTestProject(db.database, {
                name: 'Handbook Project',
                subjectId: 'u-page-1',
                displayName: 'Alice',
            })
            const store = createProjectSourceStore(db.database)
            const source = await store.create({
                id: 'src-pdf',
                projectId: project.id,
                kind: 'file',
                name: 'Handbook.pdf',
                address: 'media://asset-1',
                mediaAssetId: 'asset-1',
                createdByActorId: actor.id,
                now: 1_000,
            })
            await store.replaceDocuments({
                projectId: project.id,
                sourceId: source.id,
                etag: null,
                lastModified: null,
                readAt: 1_000,
                nextRefreshAt: null,
                documents: [
                    {
                        id: 'doc-1',
                        path: 'Handbook.pdf#pages-0001-0003',
                        address: 'media://asset-1',
                        title: 'Handbook.pdf, p. 1-3',
                        body: '<!-- page 1 -->\nWelcome\n<!-- page 2 -->\nRefund policy is thirty days.\n<!-- page 3 -->\nContact desk.',
                    },
                ],
            })

            const searchRes = await runProjectSourceTool(
                'search_sources',
                { query: 'Refund policy' },
                {
                    store,
                    canAccessProject: async () => true,
                    defaultProjectId: project.id,
                    shellEnabled: async () => false,
                }
            )
            expect(searchRes.isError).toBeUndefined()
            expect(searchRes.text).toContain('page: 2')
            expect(searchRes.text).not.toContain('<!-- page')
            expect(searchRes.reads?.[0]?.page).toBe(2)

            const readRes = await runProjectSourceTool(
                'read_source',
                { documentId: 'doc-1', offset: 83 },
                {
                    store,
                    canAccessProject: async () => true,
                    defaultProjectId: project.id,
                    shellEnabled: async () => false,
                }
            )
            expect(readRes.isError).toBeUndefined()
            expect(readRes.text).toContain('Page: 3')
            expect(readRes.text).toContain('Contact desk.')
            expect(readRes.text).not.toContain('<!-- page')
            expect(readRes.reads?.[0]?.page).toBe(3)
        } finally {
            await db.close()
        }
    })

    test('streams library PDF with Range support, safe sandboxed headers, and access control', async () => {
        const dir = mkdtempSync(join(tmpdir(), 'postdot-src-orig-'))
        const db = await openTestDatabase()
        try {
            const { project, actor } = await seedTestProject(db.database, {
                name: 'Alpha',
                subjectId: 'viewer-1',
                displayName: 'Viewer',
            })
            await seedTestProject(db.database, {
                name: 'Beta',
                subjectId: 'stranger-1',
                displayName: 'Stranger',
            })
            const access = createAccessStore(db.database)
            const sources = createProjectSourceStore(db.database)
            const mediaStore = createLocalMediaStore({
                rootDirectory: dir,
                storeId: 'local-test',
                maxObjectBytes: 1024 * 1024,
            })
            const media = createMediaAssetStore(db.database, mediaStore)

            const pngBytes = Buffer.from(
                'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
                'base64'
            )
            const reserved = await media.reserveUpload({
                projectId: project.id,
                subjectId: 'viewer-1',
                originalFilename: 'chart.png',
                contentType: 'image/png',
                expectedSize: pngBytes.byteLength,
            })
            expect(reserved).not.toBeNull()
            if (reserved === null) throw new Error('reserve failed')
            const intentId = reserved.intent.id
            const uploaded = await media.upload({
                projectId: project.id,
                intentId,
                subjectId: 'viewer-1',
                source: new ReadableStream({
                    start(c) {
                        c.enqueue(new Uint8Array(pngBytes))
                        c.close()
                    },
                }),
            })
            expect(uploaded.kind).toBe('uploaded')
            const finalized = await media.finalizeUpload({
                projectId: project.id,
                intentId,
                subjectId: 'viewer-1',
            })
            expect(finalized.kind).toBe('ready')
            if (finalized.kind !== 'ready') throw new Error('finalize failed')

            const source = await sources.create({
                id: 'src-file',
                projectId: project.id,
                kind: 'file',
                name: 'chart.png',
                address: `media://${reserved.asset.id}`,
                mediaAssetId: reserved.asset.id,
                createdByActorId: actor.id,
                now: 1_000,
            })
            const noteSource = await sources.create({
                id: 'src-note',
                projectId: project.id,
                kind: 'note',
                name: 'Quick note',
                address: null,
                createdByActorId: actor.id,
                now: 1_000,
            })

            const projectAccess = {
                ...access,
                canAccessProject: async (pid: string, uid: string) =>
                    pid === project.id && uid === 'viewer-1',
            }
            const viewerApp = registerSourceRoutes(createAuthApp('viewer-1') as never, {
                store: sources,
                access: projectAccess,
                mediaAssets: media,
            })
            const strangerApp = registerSourceRoutes(createAuthApp('stranger-1') as never, {
                store: sources,
                access: projectAccess,
                mediaAssets: media,
            })

            const full = await viewerApp.handle(
                new Request(
                    `http://localhost/api/projects/${project.id}/sources/${source.id}/original`
                )
            )
            expect(full.status).toBe(200)
            expect(full.headers.get('content-type')).toBe('image/png')
            expect(full.headers.get('content-disposition')).toBe('inline; filename="chart.png"')
            expect(full.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
            expect(full.headers.get('x-content-type-options')).toBe('nosniff')
            expect(full.headers.get('cross-origin-resource-policy')).toBe('same-origin')
            expect(full.headers.get('accept-ranges')).toBe('bytes')
            expect(new Uint8Array(await full.arrayBuffer())).toEqual(new Uint8Array(pngBytes))

            const partial = await viewerApp.handle(
                new Request(
                    `http://localhost/api/projects/${project.id}/sources/${source.id}/original`,
                    { headers: { range: 'bytes=0-7' } }
                )
            )
            expect(partial.status).toBe(206)
            expect(partial.headers.get('content-range')).toBe(`bytes 0-7/${pngBytes.byteLength}`)
            expect(new Uint8Array(await partial.arrayBuffer())).toEqual(
                new Uint8Array(pngBytes.subarray(0, 8))
            )

            const staleIfRange = await viewerApp.handle(
                new Request(
                    `http://localhost/api/projects/${project.id}/sources/${source.id}/original`,
                    { headers: { range: 'bytes=0-7', 'if-range': '"stale-etag"' } }
                )
            )
            expect(staleIfRange.status).toBe(200)
            expect(new Uint8Array(await staleIfRange.arrayBuffer())).toEqual(
                new Uint8Array(pngBytes)
            )

            const badRange = await viewerApp.handle(
                new Request(
                    `http://localhost/api/projects/${project.id}/sources/${source.id}/original`,
                    { headers: { range: 'bytes=9999-10000' } }
                )
            )
            expect(badRange.status).toBe(416)

            const denied = await strangerApp.handle(
                new Request(
                    `http://localhost/api/projects/${project.id}/sources/${source.id}/original`
                )
            )
            expect(denied.status).toBe(404)

            const noteResp = await viewerApp.handle(
                new Request(
                    `http://localhost/api/projects/${project.id}/sources/${noteSource.id}/original`
                )
            )
            expect(noteResp.status).toBe(404)
        } finally {
            await db.close()
            rmSync(dir, { recursive: true, force: true })
        }
    })

    test('streams Google Drive originals with Range forwarding and forces attachment on unsafe MIME', async () => {
        const db = await openTestDatabase()
        try {
            const { project } = await seedTestProject(db.database, {
                name: 'Alpha',
                subjectId: 'viewer-1',
                displayName: 'Viewer',
            })
            const access = createAccessStore(db.database)
            const sources = createProjectSourceStore(db.database)
            const cipher = createSecretCipher({
                domain: 'postdot.project-service',
                keyId: 'test',
                key: new Uint8Array(32).fill(5),
            })
            const serviceStore = createProjectServiceStore(db.database, cipher)

            await db.database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, ?4, ?4)`
                )
                .run('viewer-1', 'Viewer', 'viewer@example.test', 1_000)
            const conn = await serviceStore.create({
                project: project.id,
                service: 'google-drive',
                account: 'Google Drive',
                rights: 'https://www.googleapis.com/auth/drive.file',
                secret: JSON.stringify({
                    access: 'drive-token',
                    refresh: 'drive-refresh',
                    refreshUntil: null,
                }),
                expires: Date.now() + 3600_000,
                client: 'client-1',
                user: 'viewer-1',
            })

            const drive = createDriveService(serviceStore, {
                apiOrigin: 'http://localhost:3000',
                webOrigin: 'http://localhost:3000',
                fetcher: async (input, init) => {
                    const url = String(input)
                    if (url.includes('fields=id,name,mimeType,trashed,size')) {
                        return Response.json({
                            id: 'fileHtml1',
                            name: 'phish.html',
                            mimeType: 'text/html',
                            trashed: false,
                            size: '27',
                        })
                    }
                    const headers = new Headers(init?.headers)
                    expect(headers.get('range')).toBe('bytes=0-10')
                    return new Response('<script>1</', {
                        status: 206,
                        headers: {
                            'content-type': 'text/html; charset=utf-8',
                            'content-length': '11',
                            'content-range': 'bytes 0-10/27',
                        },
                    })
                },
            })

            const src = await sources.create({
                id: 'src-drive',
                projectId: project.id,
                kind: 'page',
                name: 'phish.html',
                address: 'https://drive.google.com/open?id=fileHtml1',
                credentialId: conn,
                createdByActorId: 'viewer-1',
                now: Date.now(),
            })

            const app = registerSourceRoutes(createAuthApp('viewer-1') as never, {
                store: sources,
                access: {
                    ...access,
                    canAccessProject: async (pid: string, uid: string) =>
                        pid === project.id && uid === 'viewer-1',
                },
                drive,
            })
            const res = await app.handle(
                new Request(
                    `http://localhost/api/projects/${project.id}/sources/${src.id}/original`,
                    { headers: { range: 'bytes=0-10' } }
                )
            )
            if (res.status !== 206)
                throw new Error(`Expected 206, got ${res.status}: ${await res.text()}`)
            expect(res.status).toBe(206)
            expect(res.headers.get('content-type')).toBe('application/octet-stream')
            expect(res.headers.get('content-disposition')).toBe('attachment; filename="phish.html"')
            expect(res.headers.get('content-security-policy')).toBe("default-src 'none'; sandbox")
            expect(await res.text()).toBe('<script>1</')
        } finally {
            await db.close()
        }
    })

    test('does not forward malformed bytes=- Range to Drive and maps Drive 401 to reconnect_required', async () => {
        const db = await openTestDatabase()
        try {
            const { project } = await seedTestProject(db.database, {
                name: 'Alpha',
                subjectId: 'viewer-1',
                displayName: 'Viewer',
            })
            const access = createAccessStore(db.database)
            const sources = createProjectSourceStore(db.database)
            const cipher = createSecretCipher({
                domain: 'postdot.project-service',
                keyId: 'test',
                key: new Uint8Array(32).fill(6),
            })
            const serviceStore = createProjectServiceStore(db.database, cipher)

            await db.database.sql
                .statement(
                    `insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?2, ?3, 1, ?4, ?4)`
                )
                .run('viewer-1', 'Viewer', 'viewer@example.test', 1_000)
            const conn = await serviceStore.create({
                project: project.id,
                service: 'google-drive',
                account: 'Google Drive',
                rights: 'https://www.googleapis.com/auth/drive.file',
                secret: JSON.stringify({
                    access: 'drive-token',
                    refresh: 'drive-refresh',
                    refreshUntil: null,
                }),
                expires: Date.now() + 3600_000,
                client: 'client-1',
                user: 'viewer-1',
            })

            let seenRange: string | null = null
            const drive = createDriveService(serviceStore, {
                apiOrigin: 'http://localhost:3000',
                webOrigin: 'http://localhost:3000',
                fetcher: async (input, init) => {
                    const url = String(input)
                    if (url.includes('fields=id,name,mimeType,trashed,size')) {
                        return Response.json({
                            id: 'fileAuth1',
                            name: 'deck.pdf',
                            mimeType: 'application/pdf',
                            trashed: false,
                            size: '100',
                        })
                    }
                    seenRange = new Headers(init?.headers).get('range')
                    return new Response('unauthorized', { status: 401 })
                },
            })

            const src = await sources.create({
                id: 'src-drive-auth',
                projectId: project.id,
                kind: 'page',
                name: 'deck.pdf',
                address: 'https://drive.google.com/open?id=fileAuth1',
                credentialId: conn,
                createdByActorId: 'viewer-1',
                now: Date.now(),
            })

            const app = registerSourceRoutes(createAuthApp('viewer-1') as never, {
                store: sources,
                access: {
                    ...access,
                    canAccessProject: async (pid: string, uid: string) =>
                        pid === project.id && uid === 'viewer-1',
                },
                drive,
            })
            const res = await app.handle(
                new Request(
                    `http://localhost/api/projects/${project.id}/sources/${src.id}/original`,
                    { headers: { range: 'bytes=-' } }
                )
            )
            expect(seenRange).toBeNull()
            expect(res.status).toBe(409)
            expect(await res.json()).toMatchObject({ error: { code: 'reconnect_required' } })
        } finally {
            await db.close()
        }
    })
})
