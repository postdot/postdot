// cspell:words onepick ftyp mimetypes
import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import { createMediaAssetStore, createProjectServiceStore, createSecretCipher } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createLocalMediaStore } from '@postdot/media'

import { previewFixturePng } from '../../../../../packages/db/src/image-preview-fixture'
import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { createDriveService } from '../sources/google-drive'
import { ServiceError } from '../sources/service'
import {
    createDriveMediaImporter,
    type DriveMediaImporter,
    type DriveMediaPort,
} from './drive-import'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const scope = 'https://www.googleapis.com/auth/drive.file'
const clientSecret = 'drive-client-secret-for-tests'
const accessToken = 'drive-access-token-for-tests'
const refreshToken = 'drive-refresh-token-for-tests'
const maxBytes = 2_000_000
const now = 1_800_000_000_000

const pngBytes = previewFixturePng()
const mp4Bytes = new Uint8Array(
    await Bun.file(
        new URL('../../../../../packages/db/src/fixtures/video-h264.mp4', import.meta.url)
    ).arrayBuffer()
)

interface FakeFile {
    readonly mime: string
    readonly size?: number
    readonly bytes?: Uint8Array
    readonly status?: number
}

const fakeFiles: Record<string, FakeFile> = {
    photo: { mime: 'image/png', bytes: pngBytes },
    clip: { mime: 'video/mp4', bytes: mp4Bytes },
    doc: { mime: 'application/vnd.google-apps.document', bytes: new TextEncoder().encode('words') },
    fake: { mime: 'image/png', bytes: new TextEncoder().encode('this is not a picture at all') },
    big: { mime: 'image/png', size: maxBytes + 1, bytes: pngBytes },
    gone: { mime: 'image/png', status: 404 },
    denied: { mime: 'image/png', status: 403 },
}

function chunked(bytes: Uint8Array, size = 8192): ReadableStream<Uint8Array> {
    let offset = 0
    return new ReadableStream({
        pull(controller) {
            if (offset >= bytes.byteLength) {
                controller.close()
                return
            }
            controller.enqueue(bytes.subarray(offset, offset + size))
            offset += size
        },
    })
}

const driveFetcher = async (input: unknown, init?: { headers?: unknown; body?: unknown }) => {
    const url = new URL(String(input))
    const headers = new Headers(init?.headers as never)
    if (url.href === 'https://oauth2.googleapis.com/token') {
        const form = new URLSearchParams(String(init?.body))
        if (form.get('grant_type') === 'refresh_token')
            return Response.json({ access_token: accessToken, expires_in: 3600 })
        return Response.json({
            access_token: accessToken,
            refresh_token: refreshToken,
            expires_in: 3600,
            scope,
        })
    }
    if (headers.get('authorization') !== 'Bearer ' + accessToken)
        throw new Error('Missing bearer token')
    if (url.origin !== 'https://www.googleapis.com' || !url.pathname.startsWith('/drive/v3/files/'))
        throw new Error('Unexpected Google request ' + url.href)
    const id = url.pathname.split('/')[4]!
    const file = fakeFiles[id]
    if (file === undefined) return new Response('missing', { status: 404 })
    if (url.searchParams.has('fields')) {
        if (file.status !== undefined) return new Response('no', { status: file.status })
        return Response.json({
            id,
            name: id,
            mimeType: file.mime,
            ...(file.size === undefined ? {} : { size: String(file.size) }),
        })
    }
    if (url.searchParams.get('alt') === 'media') {
        if (file.status !== undefined) return new Response('no', { status: file.status })
        return new Response(chunked(file.bytes ?? new Uint8Array()))
    }
    throw new Error('Unexpected download ' + url.href)
}

async function signUp(app: ReturnType<typeof createApp>, email: string): Promise<string> {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({ name: email, email, password: 'Password1234!' }),
        })
    )
    expect(response.status).toBe(200)
    return response.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
}

async function call(
    app: ReturnType<typeof createApp>,
    method: string,
    path: string,
    cookie: string,
    body?: unknown
) {
    const response = await app.handle(
        new Request(`${baseURL}${path}`, {
            method,
            headers: {
                cookie,
                origin: baseURL,
                ...(body === undefined ? {} : { 'content-type': 'application/json' }),
            },
            ...(body === undefined ? {} : { body: JSON.stringify(body) }),
        })
    )
    const text = await response.text()
    for (const leaked of [accessToken, refreshToken, clientSecret])
        expect(text).not.toContain(leaked)
    let data: Record<string, unknown> = {}
    try {
        data = text ? (JSON.parse(text) as Record<string, unknown>) : {}
    } catch {
        data = {}
    }
    return { status: response.status, text, data, response }
}

interface SettledFile {
    readonly id: string
    readonly title: string | null
    readonly status: string
    readonly problem: string | null
    readonly media?: { readonly asset: { readonly id: string } }
}

async function settledImport(
    app: ReturnType<typeof createApp>,
    projectId: string,
    importId: string,
    cookie: string
): Promise<{ readonly status: string; readonly files: SettledFile[] }> {
    for (let attempt = 0; attempt < 400; attempt += 1) {
        const polled = await call(
            app,
            'GET',
            `/api/projects/${projectId}/media/imports/google-drive/${importId}`,
            cookie
        )
        if (polled.status === 200 && polled.data.status === 'done') return polled.data as never
        await Bun.sleep(5)
    }
    throw new Error('The import did not settle')
}

describe('Google Drive media import over HTTP', () => {
    test('copies picked pictures and videos, refuses the rest file by file, and adds no reading source', async () => {
        const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-drive-media-'))
        const database = (await openTestDatabase()).database
        const services = createProjectServiceStore(
            database,
            createSecretCipher({
                domain: 'postdot.project-service',
                keyId: 'fixture',
                key: new Uint8Array(32).fill(5),
            })
        )
        const drive = createDriveService(services, {
            fetcher: driveFetcher as never,
            apiOrigin: baseURL,
            webOrigin: baseURL,
        })
        const media = createMediaAssetStore(
            database,
            createLocalMediaStore({
                storeId: 'local-test',
                rootDirectory,
                maxObjectBytes: maxBytes,
            }),
            { now: () => now, maxSourceBytes: maxBytes * 10 }
        )
        const mediaDriveImporter: DriveMediaImporter = createDriveMediaImporter({ media, drive })
        const app = createApp({
            auth: createAuth(database, { baseURL, secret, allowAdditionalSignups: 'members' }),
            database,
            publisher: createPublisherRuntime(database, {
                apiOrigin: baseURL,
                webOrigin: baseURL,
                publisherEncryptionKey: new Uint8Array(32).fill(9),
                publisherEncryptionKeyId: 'test-v1',
            }),
            media,
            drive,
            mediaDriveImporter,
            manualStore: { now: () => now },
        })
        try {
            const editor = await signUp(app, 'editor@example.com')
            const other = await signUp(app, 'other@example.com')
            const project = (
                (await call(app, 'POST', '/api/projects', editor, { name: 'Park' })).data as {
                    project: { id: string }
                }
            ).project

            const configured = await call(app, 'PUT', '/api/settings/google-drive', editor, {
                clientId: 'client',
                clientSecret,
            })
            expect(configured.status).toBe(200)

            const started = await call(
                app,
                'POST',
                `/api/projects/${project.id}/media/imports/google-drive/authorize`,
                editor,
                {}
            )
            expect(started.status).toBe(200)
            const authorization = new URL(String(started.data.authorizationUrl))
            expect(authorization.searchParams.get('scope')).toBe(scope)
            expect(authorization.searchParams.get('trigger_onepick')).toBe('true')
            expect(authorization.searchParams.get('allow_multiple')).toBe('true')
            const mimetypes = authorization.searchParams.get('mimetypes') ?? ''
            expect(mimetypes).toContain('image/png')
            expect(mimetypes).toContain('video/mp4')
            expect(mimetypes).not.toContain('google-apps')
            const importId = String(started.data.importId)

            const waiting = await call(
                app,
                'GET',
                `/api/projects/${project.id}/media/imports/google-drive/${importId}`,
                editor
            )
            expect(waiting.data).toMatchObject({ status: 'waiting', files: [] })
            expect(
                (
                    await call(
                        app,
                        'GET',
                        `/api/projects/${project.id}/media/imports/google-drive/${importId}`,
                        other
                    )
                ).status
            ).toBe(404)

            const callback =
                '/api/services/google-drive/callback?state=' +
                authorization.searchParams.get('state') +
                '&code=ok&picked_file_ids=photo,doc,clip,fake,big,gone,denied'
            const returned = await call(app, 'GET', callback, editor)
            expect(returned.status).toBe(200)
            expect(returned.response.headers.get('content-type')).toContain('text/html')
            expect(returned.response.headers.get('location')).toBeNull()
            expect(returned.text).toContain('close this tab')
            expect(returned.text).toContain('window.close()')

            const settled = await settledImport(app, project.id, importId, editor)
            expect(settled.files.map((file: { id: string }) => file.id)).toEqual([
                'photo',
                'doc',
                'clip',
                'fake',
                'big',
                'gone',
                'denied',
            ])
            expect(
                settled.files.map((file: { status: string; problem: string | null }) => [
                    file.status,
                    file.problem,
                ])
            ).toEqual([
                ['ready', null],
                ['failed', 'unsupported'],
                ['ready', null],
                ['failed', 'unsupported'],
                ['failed', 'too_large'],
                ['failed', 'gone'],
                ['failed', 'access'],
            ])
            expect(settled.files[0]?.title).toBe('photo')
            const readyIds = settled.files.flatMap(file =>
                file.media === undefined ? [] : [file.media.asset.id]
            )
            expect(readyIds).toHaveLength(2)

            const library = await call(app, 'GET', `/api/projects/${project.id}/media`, editor)
            expect(
                (library.data as { media: { asset: { id: string } }[] }).media
                    .map(item => item.asset.id)
                    .sort()
            ).toEqual([...readyIds].sort())

            // Nothing was shared with the project: no connection, no source to read.
            expect(await services.list(project.id)).toEqual([])
            const sources = await call(app, 'GET', `/api/projects/${project.id}/sources`, editor)
            expect(sources.data.sources).toEqual([])

            const sourcesOffered = await call(
                app,
                'GET',
                `/api/projects/${project.id}/media/sources`,
                editor
            )
            expect(
                (sourcesOffered.data as { sources: { id: string }[] }).sources.map(
                    source => source.id
                )
            ).toContain('google-drive')
        } finally {
            await closeTestDatabase(database)
            await rm(rootDirectory, { recursive: true, force: true })
        }
    })

    test('a return from another session finishes nothing and the tab says to try again', async () => {
        const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-drive-media-'))
        const database = (await openTestDatabase()).database
        const services = createProjectServiceStore(
            database,
            createSecretCipher({
                domain: 'postdot.project-service',
                keyId: 'fixture',
                key: new Uint8Array(32).fill(5),
            })
        )
        const drive = createDriveService(services, {
            fetcher: driveFetcher as never,
            apiOrigin: baseURL,
            webOrigin: baseURL,
        })
        const media = createMediaAssetStore(
            database,
            createLocalMediaStore({
                storeId: 'local-test',
                rootDirectory,
                maxObjectBytes: maxBytes,
            }),
            { now: () => now, maxSourceBytes: maxBytes * 10 }
        )
        const app = createApp({
            auth: createAuth(database, { baseURL, secret, allowAdditionalSignups: 'members' }),
            database,
            publisher: createPublisherRuntime(database, {
                apiOrigin: baseURL,
                webOrigin: baseURL,
                publisherEncryptionKey: new Uint8Array(32).fill(9),
                publisherEncryptionKeyId: 'test-v1',
            }),
            media,
            drive,
            mediaDriveImporter: createDriveMediaImporter({ media, drive }),
            manualStore: { now: () => now },
        })
        try {
            const editor = await signUp(app, 'editor@example.com')
            const secondSession = await signUp(app, 'editor@example.com').catch(async () => {
                const response = await app.handle(
                    new Request(`${baseURL}/api/auth/sign-in/email`, {
                        method: 'POST',
                        headers: { 'content-type': 'application/json', origin: baseURL },
                        body: JSON.stringify({
                            email: 'editor@example.com',
                            password: 'Password1234!',
                        }),
                    })
                )
                return response.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
            })
            const project = (
                (await call(app, 'POST', '/api/projects', editor, { name: 'Park' })).data as {
                    project: { id: string }
                }
            ).project
            await call(app, 'PUT', '/api/settings/google-drive', editor, {
                clientId: 'client',
                clientSecret,
            })
            const started = await call(
                app,
                'POST',
                `/api/projects/${project.id}/media/imports/google-drive/authorize`,
                editor,
                {}
            )
            const authorization = new URL(String(started.data.authorizationUrl))
            const callback =
                '/api/services/google-drive/callback?state=' +
                authorization.searchParams.get('state') +
                '&code=ok&picked_file_ids=photo'
            const returned = await call(app, 'GET', callback, secondSession)
            expect(returned.status).toBe(200)
            expect(returned.text).toContain('try again in Postdot')
            const importId = String(started.data.importId)
            const polled = await call(
                app,
                'GET',
                `/api/projects/${project.id}/media/imports/google-drive/${importId}`,
                editor
            )
            expect(polled.data).toMatchObject({ status: 'waiting', files: [] })
        } finally {
            await closeTestDatabase(database)
            await rm(rootDirectory, { recursive: true, force: true })
        }
    })
})

interface FakePortFile {
    readonly mime: string
    readonly size?: number | null
    readonly open: (signal: AbortSignal) => ReadableStream<Uint8Array>
    readonly error?: Error
}

function fakeImporter(options: {
    readonly files: Record<string, FakePortFile>
    readonly maxFileSize?: number
    readonly quota?: {
        exceedsWorkspaceQuota(projectId: string, additionalBytes: number): Promise<boolean>
    }
    readonly idleTimeoutMs?: number
    readonly firstUploadDelayMs?: number
}) {
    const state = { active: 0, maxActive: 0, reserved: 0, uploads: new Map<string, unknown>() }
    let startedId = ''
    const port: DriveMediaPort = {
        async startMedia(_project, _user, _session, importId) {
            startedId = importId
            return {
                authorizationUrl: 'https://accounts.google.com/picked',
                expiresAt: Date.now() + 600_000,
            }
        },
        async finishMedia() {
            return {
                project: 'project',
                importId: startedId,
                picked: Object.keys(options.files),
                grant: {
                    access: 'access',
                    refresh: 'refresh',
                    refreshUntil: null,
                    expires: Date.now() + 3_600_000,
                },
            }
        },
        async mediaMetadata(_grant, id) {
            const file = options.files[id]!
            if (file.error !== undefined) throw file.error
            return { title: id, mime: file.mime, size: file.size ?? null }
        },
        async mediaOpen(_grant, id, signal) {
            return options.files[id]!.open(signal)
        },
        async importId() {
            return startedId
        },
    }
    const media = {
        async getUploadPolicy() {
            return {
                allowedContentTypes: ['image/png', 'image/jpeg', 'image/webp', 'video/mp4'],
                maxFileSize: options.maxFileSize ?? 10_000_000,
            }
        },
        async reserveUpload() {
            state.reserved += 1
            const id = String(state.reserved)
            return { intent: { id: `intent-${id}` }, asset: { id: `asset-${id}` } }
        },
        async upload(input: { intentId: string; source: ReadableStream<Uint8Array> }) {
            state.active += 1
            state.maxActive = Math.max(state.maxActive, state.active)
            try {
                const reader = input.source.getReader()
                for (;;) {
                    const next = await reader.read()
                    if (next.done) break
                }
                if (options.firstUploadDelayMs !== undefined && input.intentId === 'intent-1')
                    await Bun.sleep(options.firstUploadDelayMs)
                const reservation = { intent: { id: input.intentId }, asset: { id: 'asset' } }
                state.uploads.set(input.intentId, reservation)
                return { kind: 'uploaded', reservation }
            } finally {
                state.active -= 1
            }
        },
        async finalizeUpload(input: { intentId: string }) {
            return { kind: 'ready', reservation: state.uploads.get(input.intentId) }
        },
        async requestDeletion() {},
        async permanentlyDeleteAsset() {},
    }
    const importer = createDriveMediaImporter({
        media: media as never,
        drive: port,
        ...(options.quota === undefined ? {} : { quota: options.quota }),
        ...(options.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: options.idleTimeoutMs }),
    })
    return { importer, state }
}

async function finishAndSettle(importer: DriveMediaImporter) {
    const started = await importer.start({
        projectId: 'project',
        userId: 'user',
        sessionId: 'session',
    })
    await importer.finish(
        new URL('https://localhost/callback'),
        'user',
        'session',
        async () => true
    )
    for (let attempt = 0; attempt < 400; attempt += 1) {
        const job = importer.get('project', started.importId, 'user')
        if (job?.status === 'done') return job
        await Bun.sleep(5)
    }
    throw new Error('The import did not settle')
}

const pngHeader = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0])

describe('Google Drive media importer copies', () => {
    test('copies two files at a time and keeps the picked order', async () => {
        const { importer, state } = fakeImporter({
            firstUploadDelayMs: 80,
            files: {
                slow: { mime: 'image/png', open: () => chunked(pngHeader) },
                fast: { mime: 'image/png', open: () => chunked(pngHeader) },
                third: { mime: 'image/png', open: () => chunked(pngHeader) },
            },
        })
        const job = await finishAndSettle(importer)
        expect(job.files.map(file => [file.id, file.status])).toEqual([
            ['slow', 'ready'],
            ['fast', 'ready'],
            ['third', 'ready'],
        ])
        expect(state.maxActive).toBe(2)
        expect(state.maxActive).toBeLessThanOrEqual(2)
        expect(job.grant).toBeNull()
    })

    test('a copy that stops making progress fails that file and the next file still copies', async () => {
        const { importer } = fakeImporter({
            idleTimeoutMs: 30,
            files: {
                stall: {
                    mime: 'video/mp4',
                    open: signal =>
                        new ReadableStream<Uint8Array>({
                            start(controller) {
                                signal.addEventListener('abort', () => {
                                    const error = new Error('aborted')
                                    error.name = 'AbortError'
                                    controller.error(error)
                                })
                            },
                        }),
                },
                after: { mime: 'image/png', open: () => chunked(pngHeader) },
            },
        })
        const job = await finishAndSettle(importer)
        expect(job.files.map(file => [file.id, file.status, file.problem])).toEqual([
            ['stall', 'failed', 'unavailable'],
            ['after', 'ready', null],
        ])
    })

    test('quota and a streamed over-limit file fail without stopping the others', async () => {
        const huge = new Uint8Array(5_000)
        huge.set(pngHeader)
        const { importer, state } = fakeImporter({
            maxFileSize: 1_000,
            quota: {
                async exceedsWorkspaceQuota(_projectId, additionalBytes) {
                    return additionalBytes > 0
                },
            },
            files: {
                quota: { mime: 'image/png', size: 100, open: () => chunked(pngHeader) },
                huge: { mime: 'image/png', size: null, open: () => chunked(huge, 100) },
                gone: {
                    mime: 'image/png',
                    error: new ServiceError('not_found'),
                    open: () => chunked(pngHeader),
                },
            },
        })
        const job = await finishAndSettle(importer)
        expect(job.files.map(file => [file.id, file.status, file.problem])).toEqual([
            ['quota', 'failed', 'quota'],
            ['huge', 'failed', 'too_large'],
            ['gone', 'failed', 'gone'],
        ])
        // Only the streamed file reached the store: quota refused before a reservation.
        expect(state.reserved).toBe(1)
    })
})
