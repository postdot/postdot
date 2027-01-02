// cspell:words onepick ftyp mimetypes
import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import {
    createMediaAssetStore,
    createMediaDriveImportStore,
    createProjectServiceStore,
    createSecretCipher,
    type DriveImportRecord,
} from '@postdot/db'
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
    type DriveMediaImportStorePort,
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

const tokenCalls: { grantType: string | null; refreshToken: string | null; code: string | null }[] =
    []

const driveFetcher = async (input: unknown, init?: { headers?: unknown; body?: unknown }) => {
    const url = new URL(String(input))
    const headers = new Headers(init?.headers as never)
    if (url.href === 'https://oauth2.googleapis.com/token') {
        const form = new URLSearchParams(String(init?.body))
        tokenCalls.push({
            grantType: form.get('grant_type'),
            refreshToken: form.get('refresh_token'),
            code: form.get('code'),
        })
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

async function driveHarness() {
    tokenCalls.length = 0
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
    const mediaDriveImporter: DriveMediaImporter = createDriveMediaImporter({
        media,
        drive,
        store: createMediaDriveImportStore(database),
    })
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
    return {
        app,
        database,
        services,
        drive,
        media,
        mediaDriveImporter,
        cleanup: async () => {
            await closeTestDatabase(database)
            await rm(rootDirectory, { recursive: true, force: true })
        },
    }
}

async function configuredProject(app: ReturnType<typeof createApp>) {
    const editor = await signUp(app, 'editor@example.com')
    const project = (
        (await call(app, 'POST', '/api/projects', editor, { name: 'Park' })).data as {
            project: { id: string }
        }
    ).project
    expect(
        (
            await call(app, 'PUT', '/api/settings/google-drive', editor, {
                clientId: 'client',
                clientSecret,
            })
        ).status
    ).toBe(200)
    return { editor, project }
}

async function startImport(app: ReturnType<typeof createApp>, projectId: string, cookie: string) {
    const started = await call(
        app,
        'POST',
        `/api/projects/${projectId}/media/imports/google-drive/authorize`,
        cookie,
        {}
    )
    expect(started.status).toBe(200)
    return {
        importId: String(started.data.importId),
        authorization: new URL(String(started.data.authorizationUrl)),
    }
}

function callbackPath(authorization: URL, picked: string): string {
    return (
        '/api/services/google-drive/callback?state=' +
        authorization.searchParams.get('state') +
        '&code=ok&picked_file_ids=' +
        picked
    )
}

describe('Google Drive media import over HTTP', () => {
    test('copies picked pictures and videos, refuses the rest file by file, and adds no reading source', async () => {
        const { app, services, cleanup } = await driveHarness()
        try {
            const { editor, project } = await configuredProject(app)
            const other = await signUp(app, 'other@example.com')

            const { importId, authorization } = await startImport(app, project.id, editor)
            expect(authorization.searchParams.get('scope')).toBe(scope)
            expect(authorization.searchParams.get('trigger_onepick')).toBe('true')
            expect(authorization.searchParams.get('allow_multiple')).toBe('true')
            const mimetypes = authorization.searchParams.get('mimetypes') ?? ''
            expect(mimetypes).toContain('image/png')
            expect(mimetypes).toContain('video/mp4')
            expect(mimetypes).not.toContain('google-apps')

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
            await cleanup()
        }
    })

    test('a return from another session finishes nothing and the tab says to try again', async () => {
        const { app, cleanup } = await driveHarness()
        try {
            const { editor, project } = await configuredProject(app)
            const login = await app.handle(
                new Request(`${baseURL}/api/auth/sign-in/email`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', origin: baseURL },
                    body: JSON.stringify({
                        email: 'editor@example.com',
                        password: 'Password1234!',
                    }),
                })
            )
            const secondSession = login.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
            const { importId, authorization } = await startImport(app, project.id, editor)
            const callback = callbackPath(authorization, 'photo')
            const returned = await call(app, 'GET', callback, secondSession)
            expect(returned.status).toBe(200)
            expect(returned.text).toContain('try again in Postdot')
            const polled = await call(
                app,
                'GET',
                `/api/projects/${project.id}/media/imports/google-drive/${importId}`,
                editor
            )
            expect(polled.data).toMatchObject({ status: 'waiting', files: [] })

            // The wrong-session return did not burn the flow: the starting session can still finish it.
            const accepted = await call(app, 'GET', callback, editor)
            expect(accepted.text).toContain('close this tab')
            const settled = await settledImport(app, project.id, importId, editor)
            expect(settled.files.map(file => [file.status, file.problem])).toEqual([
                ['ready', null],
            ])
        } finally {
            await cleanup()
        }
    })

    test('a replayed return copies nothing twice and a poll for another project finds nothing', async () => {
        const { app, cleanup } = await driveHarness()
        try {
            const { editor, project } = await configuredProject(app)
            const otherProject = (
                (await call(app, 'POST', '/api/projects', editor, { name: 'Other' })).data as {
                    project: { id: string }
                }
            ).project
            const { importId, authorization } = await startImport(app, project.id, editor)
            const path = callbackPath(authorization, 'photo')
            expect((await call(app, 'GET', path, editor)).text).toContain('close this tab')
            const settled = await settledImport(app, project.id, importId, editor)
            expect(settled.files).toHaveLength(1)

            const replayed = await call(app, 'GET', path, editor)
            expect(replayed.text).not.toContain('close this tab')
            expect(tokenCalls.filter(call => call.grantType === 'authorization_code')).toHaveLength(
                1
            )
            const library = await call(app, 'GET', `/api/projects/${project.id}/media`, editor)
            expect((library.data as { media: unknown[] }).media).toHaveLength(1)

            const wrongProject = await call(
                app,
                'GET',
                `/api/projects/${otherProject.id}/media/imports/google-drive/${importId}`,
                editor
            )
            expect(wrongProject.status).toBe(404)
        } finally {
            await cleanup()
        }
    })

    test('cancelling at Google answers try again and settles the import at once', async () => {
        const { app, cleanup } = await driveHarness()
        try {
            const { editor, project } = await configuredProject(app)
            const { importId, authorization } = await startImport(app, project.id, editor)
            const cancelled =
                '/api/services/google-drive/callback?state=' +
                authorization.searchParams.get('state') +
                '&error=access_denied'
            const returned = await call(app, 'GET', cancelled, editor)
            expect(returned.status).toBe(200)
            expect(returned.text).toContain('try again in Postdot')
            const polled = await call(
                app,
                'GET',
                `/api/projects/${project.id}/media/imports/google-drive/${importId}`,
                editor
            )
            expect(polled.status).toBe(404)
        } finally {
            await cleanup()
        }
    })

    test('an existing Drive connection keeps its token, its picked files and its row', async () => {
        const { app, database, services, drive, cleanup } = await driveHarness()
        try {
            const { editor, project } = await configuredProject(app)
            const editorRow = await database.sql
                .statement<{ id: string }, [string]>('select id from "user" where email = ?1')
                .get('editor@example.com')
            expect(editorRow).not.toBeNull()
            const connectionId = await services.create({
                project: project.id,
                service: 'google-drive',
                user: editorRow!.id,
                client: 'client',
                account: 'me@example.com',
                rights: scope,
                secret: JSON.stringify({
                    access: accessToken,
                    refresh: 'old-refresh-token',
                    refreshUntil: now + 3_600_000,
                    picked: ['keep1'],
                }),
                expires: now + 3_600_000,
            })
            const readRow = () =>
                database.sql
                    .statement<Record<string, unknown>, [string]>(
                        'select client_id,account,rights,expires_at,generation,encryption_key_id,nonce,ciphertext from project_services where id = ?1'
                    )
                    .get(connectionId)
            const before = await readRow()
            const { importId, authorization } = await startImport(app, project.id, editor)
            expect(
                (await call(app, 'GET', callbackPath(authorization, 'photo'), editor)).text
            ).toContain('close this tab')
            await settledImport(app, project.id, importId, editor)

            expect(await readRow()).toEqual(before)
            expect(tokenCalls.filter(call => call.refreshToken === 'old-refresh-token')).toEqual([])
            expect(tokenCalls.filter(call => call.grantType === 'refresh_token')).toEqual([])
            const listed = await drive.files(project.id, connectionId, editorRow!.id)
            expect(listed).toEqual({
                files: [expect.objectContaining({ id: 'keep1', problem: 'not_found' })],
            })
            expect(await services.list(project.id)).toHaveLength(1)
            const sources = await call(app, 'GET', `/api/projects/${project.id}/sources`, editor)
            expect(sources.data.sources).toEqual([])
        } finally {
            await cleanup()
        }
    })

    test('start, return and poll can land on different servers over one database', async () => {
        const harness = await driveHarness()
        const { app, database, media, cleanup } = harness
        try {
            // A second server: own service, Drive and importer instances over
            // the same database, as separate processes would be.
            const servicesB = createProjectServiceStore(
                database,
                createSecretCipher({
                    domain: 'postdot.project-service',
                    keyId: 'fixture',
                    key: new Uint8Array(32).fill(5),
                })
            )
            const driveB = createDriveService(servicesB, {
                fetcher: driveFetcher as never,
                apiOrigin: baseURL,
                webOrigin: baseURL,
            })
            const appB = createApp({
                auth: createAuth(database, { baseURL, secret, allowAdditionalSignups: 'members' }),
                database,
                publisher: createPublisherRuntime(database, {
                    apiOrigin: baseURL,
                    webOrigin: baseURL,
                    publisherEncryptionKey: new Uint8Array(32).fill(9),
                    publisherEncryptionKeyId: 'test-v1',
                }),
                media,
                drive: driveB,
                mediaDriveImporter: createDriveMediaImporter({
                    media,
                    drive: driveB,
                    store: createMediaDriveImportStore(database),
                }),
                manualStore: { now: () => now },
            })
            const { editor, project } = await configuredProject(app)

            // Started on the first server, finished on the second, followed on the first.
            const first = await startImport(app, project.id, editor)
            expect(
                (await call(appB, 'GET', callbackPath(first.authorization, 'photo'), editor)).text
            ).toContain('close this tab')
            const settledFirst = await settledImport(app, project.id, first.importId, editor)
            expect(settledFirst.files.map(file => [file.id, file.status])).toEqual([
                ['photo', 'ready'],
            ])

            // And the mirror image: started on the second, finished on the first, followed on the second.
            const second = await startImport(appB, project.id, editor)
            expect(
                (await call(app, 'GET', callbackPath(second.authorization, 'clip'), editor)).text
            ).toContain('close this tab')
            const settledSecond = await settledImport(appB, project.id, second.importId, editor)
            expect(settledSecond.files.map(file => [file.id, file.status])).toEqual([
                ['clip', 'ready'],
            ])
        } finally {
            await cleanup()
        }
    })
})

interface FakePortFile {
    readonly mime: string
    readonly title?: string
    readonly size?: number | null
    readonly open: (
        signal: AbortSignal
    ) => ReadableStream<Uint8Array> | Promise<ReadableStream<Uint8Array>>
    readonly error?: Error
}

type MutableDriveRecord = { -readonly [key in keyof DriveImportRecord]: DriveImportRecord[key] }

/** One shared in-memory job table: two importers over it play two servers. */
function fakeDriveImportStore(): DriveMediaImportStorePort & {
    readonly records: Map<string, MutableDriveRecord>
} {
    const records = new Map<string, MutableDriveRecord>()
    return {
        records,
        async create(input) {
            records.set(input.id, {
                id: input.id,
                projectId: input.projectId,
                userId: input.userId,
                owner: null,
                state: 'waiting',
                expiresAt: input.expiresAt,
                finishedAt: null,
                heartbeatAt: null,
                files: [],
            })
        },
        async read(id) {
            const record = records.get(id)
            return record === undefined ? null : structuredClone(record)
        },
        async claim(id, owner, files, at) {
            const record = records.get(id)
            if (record === undefined || record.state !== 'waiting') return false
            record.state = 'copying'
            record.owner = owner
            record.heartbeatAt = at
            record.files = files.map(file => ({ ...file }))
            return true
        },
        async update(id, owner, files, at) {
            const record = records.get(id)
            if (record?.state === 'copying' && record.owner === owner) {
                record.files = files.map(file => ({ ...file }))
                record.heartbeatAt = at
            }
        },
        async touch(id, owner, at) {
            const record = records.get(id)
            if (record?.state === 'copying' && record.owner === owner) record.heartbeatAt = at
        },
        async complete(id, owner, files, at) {
            const record = records.get(id)
            if (record?.state === 'copying' && record.owner === owner) {
                record.state = 'done'
                record.owner = null
                record.finishedAt = at
                record.heartbeatAt = at
                record.files = files.map(file => ({ ...file }))
            }
        },
        async failStale(id, staleBefore, at) {
            const record = records.get(id)
            if (
                record === undefined ||
                record.state !== 'copying' ||
                (record.heartbeatAt !== null && record.heartbeatAt > staleBefore)
            )
                return false
            record.files = record.files.map(file =>
                file.status === 'ready' || file.status === 'failed'
                    ? file
                    : { ...file, status: 'failed' as const, problem: 'unavailable' }
            )
            record.state = 'done'
            record.owner = null
            record.finishedAt = at
            return true
        },
        async dropWaiting(id, userId) {
            const record = records.get(id)
            if (record?.state === 'waiting' && record.userId === userId) records.delete(id)
        },
        async prune(at, retainedMs) {
            for (const [id, record] of records) {
                if (
                    (record.state === 'waiting' && record.expiresAt <= at) ||
                    (record.state === 'done' &&
                        record.finishedAt !== null &&
                        record.finishedAt < at - retainedMs)
                )
                    records.delete(id)
            }
        },
    }
}

function fakeImporter(options: {
    readonly files: Record<string, FakePortFile>
    readonly maxFileSize?: number
    readonly quota?: {
        exceedsWorkspaceQuota(projectId: string, additionalBytes: number): Promise<boolean>
    }
    readonly idleTimeoutMs?: number
    readonly firstUploadDelayMs?: number
    readonly store?: DriveMediaImportStorePort
    readonly now?: () => number
    readonly heartbeatMs?: number
}) {
    const state = {
        active: 0,
        maxActive: 0,
        reserved: 0,
        uploads: new Map<string, unknown>(),
        filenames: [] as string[],
    }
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
            return { title: file.title ?? id, mime: file.mime, size: file.size ?? null }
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
        async reserveUpload(input: { originalFilename: string }) {
            state.filenames.push(input.originalFilename)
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
        store: options.store ?? fakeDriveImportStore(),
        ...(options.quota === undefined ? {} : { quota: options.quota }),
        ...(options.idleTimeoutMs === undefined ? {} : { idleTimeoutMs: options.idleTimeoutMs }),
        ...(options.now === undefined ? {} : { now: options.now }),
        ...(options.heartbeatMs === undefined ? {} : { heartbeatMs: options.heartbeatMs }),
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
        const job = await importer.get('project', started.importId, 'user')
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
        expect('grant' in job).toBe(false)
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

    test('a download that never answers fails at the idle timeout instead of hanging the import', async () => {
        const abortError = () => {
            const error = new Error('aborted')
            error.name = 'AbortError'
            return error
        }
        const { importer } = fakeImporter({
            idleTimeoutMs: 30,
            files: {
                silent: {
                    mime: 'video/mp4',
                    open: signal =>
                        new Promise<ReadableStream<Uint8Array>>((_resolve, reject) => {
                            signal.addEventListener('abort', () => reject(abortError()))
                        }),
                },
                after: { mime: 'image/png', open: () => chunked(pngHeader) },
            },
        })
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
        const settled = await Promise.race([
            (async () => {
                for (let attempt = 0; attempt < 400; attempt += 1) {
                    const job = await importer.get('project', started.importId, 'user')
                    if (job?.status === 'done') return job
                    await Bun.sleep(5)
                }
                return null
            })(),
            Bun.sleep(3_000).then(() => 'timeout' as const),
        ])
        expect(settled).not.toBe('timeout')
        if (settled === 'timeout') throw new Error('unreachable')
        expect(settled?.files.map(file => [file.id, file.status, file.problem])).toEqual([
            ['silent', 'failed', 'unavailable'],
            ['after', 'ready', null],
        ])
    })

    test('a hostile Drive name carries no path, control or bidi characters into the library', async () => {
        const { importer, state } = fakeImporter({
            files: {
                hostile: {
                    mime: 'image/png',
                    title: '../../etc/evil\u202egnp.png',
                    open: () => chunked(pngHeader),
                },
            },
        })
        const job = await finishAndSettle(importer)
        expect(job.files.map(file => file.status)).toEqual(['ready'])
        expect(state.filenames).toHaveLength(1)
        expect(state.filenames[0]).not.toContain('/')
        expect(state.filenames[0]).not.toContain('\\')
        expect(
            [...state.filenames[0]!].some(character => {
                const code = character.codePointAt(0) ?? 0
                return (
                    code < 32 ||
                    code === 127 ||
                    code === 0x061c ||
                    code === 0x200e ||
                    code === 0x200f ||
                    (code >= 0x202a && code <= 0x202e) ||
                    (code >= 0x2066 && code <= 0x2069) ||
                    code === 0xfeff
                )
            })
        ).toBe(false)
    })

    test('a poll on another server settles the files when the copying server stops', async () => {
        let clock = 1_000_000
        const now = () => clock
        const files = {
            stuck: {
                mime: 'video/mp4',
                open: () => new Promise<ReadableStream<Uint8Array>>(() => {}),
            },
            later: { mime: 'image/png', open: () => chunked(pngHeader) },
        }
        const store = fakeDriveImportStore()
        const alive = { value: true }
        const copierStore: DriveMediaImportStorePort = {
            ...store,
            touch: async (id, owner, at) => {
                if (alive.value) await store.touch(id, owner, at)
            },
        }
        const copier = fakeImporter({
            files,
            store: copierStore,
            now,
            heartbeatMs: 10,
            idleTimeoutMs: 30,
        }).importer
        const watcher = fakeImporter({ files, store, now }).importer

        const started = await copier.start({
            projectId: 'project',
            userId: 'user',
            sessionId: 'session',
        })
        await copier.finish(
            new URL('https://localhost/callback'),
            'user',
            'session',
            async () => true
        )
        // The second file lands while the first copy is stuck.
        for (let attempt = 0; attempt < 200; attempt += 1) {
            const job = await watcher.get('project', started.importId, 'user')
            if (job?.files.find(file => file.id === 'later')?.status === 'ready') break
            await Bun.sleep(5)
        }
        const copying = await watcher.get('project', started.importId, 'user')
        expect(copying?.status).toBe('copying')

        // The copying server stops: its heartbeat goes silent and time passes.
        alive.value = false
        clock += 200_000
        const settled = await watcher.get('project', started.importId, 'user')
        expect(settled?.status).toBe('done')
        expect(settled?.files.map(file => [file.id, file.status, file.problem])).toEqual([
            ['stuck', 'failed', 'unavailable'],
            ['later', 'ready', null],
        ])
    })
})

describe('Google Drive download redirects', () => {
    // Emulates undici: with redirect follow the client lands on the target itself;
    // with manual or error the 302 answer is handed back.
    function redirectingFetch(
        target: string,
        calls: { url: string; authorization: string | null }[]
    ) {
        return async (input: unknown, init?: { headers?: unknown; redirect?: string }) => {
            const url = String(input)
            const headers = new Headers(init?.headers as never)
            if (init?.redirect === 'manual' || init?.redirect === 'error') {
                if (
                    url ===
                    'https://www.googleapis.com/drive/v3/files/photo?alt=media&supportsAllDrives=true'
                )
                    return new Response(null, { status: 302, headers: { location: target } })
                calls.push({ url, authorization: headers.get('authorization') })
                return new Response(chunked(pngBytes))
            }
            calls.push({ url, authorization: headers.get('authorization') })
            calls.push({ url: target, authorization: headers.get('authorization') })
            return new Response(chunked(pngBytes))
        }
    }

    async function driveService() {
        const database = (await openTestDatabase()).database
        const services = createProjectServiceStore(
            database,
            createSecretCipher({
                domain: 'postdot.project-service',
                keyId: 'fixture',
                key: new Uint8Array(32).fill(5),
            })
        )
        return {
            database,
            drive: createDriveService(services, { apiOrigin: baseURL, webOrigin: baseURL }),
        }
    }

    const grant = {
        access: 'media-access',
        refresh: null,
        refreshUntil: null,
        expires: Date.now() + 3_600_000,
    }

    test('refuses a redirect away from Google instead of following it', async () => {
        const { database, drive } = await driveService()
        const calls: { url: string; authorization: string | null }[] = []
        const original = globalThis.fetch
        globalThis.fetch = redirectingFetch(
            'https://169.254.169.254/latest/meta-data/',
            calls
        ) as never
        try {
            await expect(
                drive.mediaOpen(grant, 'photo', new AbortController().signal)
            ).rejects.toBeInstanceOf(ServiceError)
            expect(calls.map(call => call.url)).not.toContain(
                'https://169.254.169.254/latest/meta-data/'
            )
        } finally {
            globalThis.fetch = original
            await closeTestDatabase(database)
        }
    })

    test('follows a redirect inside Google without resending the bearer token', async () => {
        const { database, drive } = await driveService()
        const calls: { url: string; authorization: string | null }[] = []
        const target = 'https://drive.usercontent.google.com/download?id=photo'
        const original = globalThis.fetch
        globalThis.fetch = redirectingFetch(target, calls) as never
        try {
            const body = await drive.mediaOpen(grant, 'photo', new AbortController().signal)
            const bytes = new Uint8Array(await new Response(body).arrayBuffer())
            expect(bytes.byteLength).toBe(pngBytes.byteLength)
            expect(calls).toHaveLength(1)
            expect(calls[0]?.url).toBe(target)
            expect(calls[0]?.authorization).toBeNull()
        } finally {
            globalThis.fetch = original
            await closeTestDatabase(database)
        }
    })
})
