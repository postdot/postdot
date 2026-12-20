import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import type { MediaUrlImporter, MediaUrlImportResult } from '../media/url-import'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

interface ImportRowBody {
    rowNumber: number
    status: string
    error?: string
    errorCode?: string
    postId?: string
    replayed?: boolean
}

interface ImportBody {
    dryRun: boolean
    createdCount: number
    failedCount: number
    rows: ImportRowBody[]
}

async function fixture(
    run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>,
    mediaUrlImporter?: MediaUrlImporter
) {
    const f = await setup(mediaUrlImporter)
    try {
        await run(f)
    } finally {
        await closeTestDatabase(f.database)
    }
}

async function setup(mediaUrlImporter?: MediaUrlImporter) {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'csv-receipts-test-secret-over-thirty-two-chars',
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'csv-receipts',
    })
    const app = createApp({
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
        ...(mediaUrlImporter === undefined ? {} : { mediaUrlImporter }),
    })
    let cookie = ''
    const call = (path: string, method = 'GET', body?: unknown, credential = cookie) =>
        app.handle(
            new Request(origin + path, {
                method,
                headers: {
                    origin,
                    'content-type': 'application/json',
                    ...(credential.startsWith('Bearer ')
                        ? { authorization: credential }
                        : { cookie: credential }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
    const signup = await call(
        '/api/auth/sign-up/email',
        'POST',
        {
            name: 'CSV operator',
            email: 'csv-receipts@postdot.local',
            password: 'csv-receipts-pass-123',
        },
        ''
    )
    expect(signup.status).toBe(200)
    cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!
    const projectResponse = await call('/api/projects', 'POST', { name: 'Receipts project' })
    expect(projectResponse.status).toBe(201)
    const projectId = ((await projectResponse.json()) as { project: { id: string } }).project.id
    const root = `/api/projects/${projectId}`
    const channelResponse = await call(`${root}/channels`, 'POST', { name: 'Main channel' })
    expect(channelResponse.status).toBe(201)
    const importCsv = async (body: unknown): Promise<ImportBody> => {
        const response = await call(`${root}/posts/import-csv`, 'POST', body)
        expect(response.status).toBe(200)
        return (await response.json()) as ImportBody
    }
    const publicationCount = async () => {
        const response = await call(`${root}/publications?limit=100`)
        expect(response.status).toBe(200)
        return ((await response.json()) as { publications: unknown[] }).publications.length
    }
    return { database, call, projectId, root, importCsv, publicationCount }
}

const twoRowCsv = [
    'text,channels,scheduled_at,title',
    'First scheduled,Main channel,2027-02-25T09:00:00Z,',
    'Second draft,Main channel,,',
].join('\n')

test('a lost response replays the same posts, and a fresh import id imports again', async () => {
    await fixture(async f => {
        // A preview claims nothing under the import id.
        const preview = await f.importCsv({ csv: twoRowCsv, dryRun: true, importId: 'import-1' })
        expect(preview.rows.map(row => row.status)).toEqual(['valid', 'valid'])
        expect(await f.publicationCount()).toBe(0)

        const first = await f.importCsv({ csv: twoRowCsv, importId: 'import-1' })
        expect(first.createdCount).toBe(2)
        expect(first.rows.map(row => row.status)).toEqual(['created', 'created'])
        expect(first.rows.every(row => row.replayed === undefined)).toBe(true)
        const firstPostIds = first.rows.map(row => row.postId)
        expect(await f.publicationCount()).toBe(2)

        // The first response never arrived; resending the same import
        // replays both posts instead of creating duplicates.
        const replay = await f.importCsv({ csv: twoRowCsv, importId: 'import-1' })
        expect(replay.rows.map(row => row.status)).toEqual(['created', 'created'])
        expect(replay.rows.every(row => row.replayed === true)).toBe(true)
        expect(replay.rows.map(row => row.postId)).toEqual(firstPostIds)
        expect(await f.publicationCount()).toBe(2)

        // A fresh import id is a deliberate re-import of the same file.
        const again = await f.importCsv({ csv: twoRowCsv, importId: 'import-2' })
        expect(again.rows.every(row => row.replayed === undefined)).toBe(true)
        expect(again.rows.map(row => row.postId)).not.toEqual(firstPostIds)
        expect(await f.publicationCount()).toBe(4)
    })
})

test('a corrected failed row retries under the same import id while created rows replay', async () => {
    await fixture(async f => {
        const broken = ['text,channels', 'Good row,Main channel', 'Bad row,Missing channel'].join(
            '\n'
        )
        const first = await f.importCsv({ csv: broken, importId: 'import-1' })
        expect(first.rows.map(row => row.status)).toEqual(['created', 'error'])
        expect(first.rows[1]?.error).toContain('Missing channel')
        const goodPostId = first.rows[0]!.postId
        expect(await f.publicationCount()).toBe(1)

        const corrected = ['text,channels', 'Good row,Main channel', 'Bad row,Main channel'].join(
            '\n'
        )
        const retry = await f.importCsv({ csv: corrected, importId: 'import-1' })
        expect(retry.rows.map(row => row.status)).toEqual(['created', 'created'])
        expect(retry.rows[0]).toMatchObject({ postId: goodPostId, replayed: true })
        expect(retry.rows[1]?.postId).toBeTruthy()
        expect(retry.rows[1]?.postId).not.toBe(goodPostId)
        expect(await f.publicationCount()).toBe(2)
    })
})

test('a concurrent request sees the row in progress while the first import fetches media', async () => {
    let calls = 0
    let markStarted!: () => void
    let release!: (result: MediaUrlImportResult) => void
    const started = new Promise<void>(resolve => {
        markStarted = resolve
    })
    const gate = new Promise<MediaUrlImportResult>(resolve => {
        release = resolve
    })
    const importer: MediaUrlImporter = {
        importUrl: async () => {
            calls++
            markStarted()
            return gate
        },
    }
    await fixture(async f => {
        const csv = 'text,channels,media_url\nWith media,Main channel,https://example.com/p.jpg'
        const body = { csv, importId: 'import-1' }

        const firstRequest = f.call(`${f.root}/posts/import-csv`, 'POST', body)
        await started

        const concurrent = await f.importCsv(body)
        expect(concurrent.createdCount).toBe(0)
        expect(concurrent.rows[0]).toMatchObject({ status: 'in_progress' })
        expect(calls).toBe(1)
        expect(await f.publicationCount()).toBe(0)

        release({
            kind: 'failed',
            reservation: {
                asset: { id: 'asset-1', failureMessage: 'The file is too large.' },
            } as never,
        })
        const firstResponse = await firstRequest
        expect(firstResponse.status).toBe(200)
        const first = (await firstResponse.json()) as ImportBody
        expect(first.rows[0]).toMatchObject({ status: 'error', errorCode: 'media_url_failed' })

        // The failed row is retryable under the same import id: the media
        // importer is asked again (and fails again) instead of the row
        // replaying or reporting in progress.
        const retry = await f.importCsv(body)
        expect(retry.rows[0]).toMatchObject({ status: 'error', errorCode: 'media_url_failed' })
        expect(calls).toBe(2)
        expect(await f.publicationCount()).toBe(0)
    }, importer)
})

test('a blank import id is refused and an import without one still works', async () => {
    await fixture(async f => {
        const blank = await f.call(`${f.root}/posts/import-csv`, 'POST', {
            csv: twoRowCsv,
            importId: '   ',
        })
        expect(blank.status).toBe(400)
        const blankBody = (await blank.json()) as { error: { code: string } }
        expect(blankBody.error.code).toBe('invalid_input')

        const plain = await f.importCsv({ csv: twoRowCsv })
        expect(plain.createdCount).toBe(2)
        expect(await f.publicationCount()).toBe(2)
    })
})
