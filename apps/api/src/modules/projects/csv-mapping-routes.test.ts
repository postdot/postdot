import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

async function fixture(run: (f: Awaited<ReturnType<typeof setup>>) => Promise<void>) {
    const f = await setup()
    try {
        await run(f)
    } finally {
        await closeTestDatabase(f.database)
    }
}

async function setup() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'csv-mapping-test-secret-over-thirty-two-chars',
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'csv-mapping',
    })
    const app = createApp({
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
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
    const signup = async (email: string) => {
        const response = await call(
            '/api/auth/sign-up/email',
            'POST',
            { name: 'CSV operator', email, password: 'csv-mapping-password-123' },
            ''
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as { user: { id: string } }
        return { id: body.user.id, cookie: response.headers.get('set-cookie')!.split(';', 1)[0]! }
    }
    cookie = (await signup('csv-mapping@postdot.local')).cookie
    const projectResponse = await call('/api/projects', 'POST', { name: 'CSV project' })
    expect(projectResponse.status).toBe(201)
    const projectId = ((await projectResponse.json()) as { project: { id: string } }).project.id
    const root = `/api/projects/${projectId}`
    const channels: { id: string; name: string }[] = []
    for (const name of ['Main channel', 'Instagram', 'Facebook']) {
        const response = await call(`${root}/channels`, 'POST', { name })
        expect(response.status).toBe(201)
        channels.push(
            ((await response.json()) as { channel: { id: string; name: string } }).channel
        )
    }
    const importCsv = (body: unknown) => call(`${root}/posts/import-csv`, 'POST', body)
    const detectCsv = (body: unknown) => call(`${root}/posts/import-csv/detect`, 'POST', body)
    return { database, call, projectId, root, channels, importCsv, detectCsv }
}

test('detect returns headers, mapping, preset and date format for a Hootsuite export', async () => {
    await fixture(async f => {
        const csv = [
            'Date,Message,Link',
            '"02/25/2026 09:30","Hello world",https://example.com',
            '"12/31/2026 14:00","Second post",',
        ].join('\r\n')
        const response = await f.detectCsv({ csv })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            headers: string[]
            detected: { text: string | null; scheduledAt: string | null; link: string | null }
            preset: { id: string; label: string; verified: boolean } | null
            dateFormat: string
            dateFormatAmbiguous: boolean
            channelValues: string[]
            rowCount: number
        }
        expect(body.headers).toEqual(['Date', 'Message', 'Link'])
        expect(body.detected.text).toBe('Message')
        expect(body.detected.scheduledAt).toBe('Date')
        expect(body.detected.link).toBe('Link')
        expect(body.preset?.id).toBe('hootsuite')
        expect(body.preset?.verified).toBe(true)
        expect(body.dateFormat).toBe('us')
        expect(body.rowCount).toBe(2)
    })
})

test('detect returns the Metricool preset for its documented layout', async () => {
    await fixture(async f => {
        const csv = [
            'Date,Time,Text,Instagram,Facebook,Picture Url 1',
            '2026-02-25,09:30:00,Hello,TRUE,FALSE,https://example.com/p.jpg',
        ].join('\r\n')
        const response = await f.detectCsv({ csv })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            preset: { id: string } | null
            dateFormat: string
            detected: { text: string | null; mediaUrl: string | null }
        }
        expect(body.preset?.id).toBe('metricool')
        expect(body.dateFormat).toBe('iso')
        expect(body.detected.text).toBe('Text')
        expect(body.detected.mediaUrl).toBe('Picture Url 1')
    })
})

test('detect flags ambiguous US/EU slashed dates', async () => {
    await fixture(async f => {
        const csv = ['Date,Message', '"03/04/2026 09:00","Ambiguous date"'].join('\r\n')
        const response = await f.detectCsv({ csv })
        expect(response.status).toBe(200)
        const body = (await response.json()) as { dateFormatAmbiguous: boolean }
        expect(body.dateFormatAmbiguous).toBe(true)
    })
})

test('detect rejects a CSV with no data rows', async () => {
    await fixture(async f => {
        const response = await f.detectCsv({ csv: '\n' })
        expect(response.status).toBe(400)
    })
})

test('import with hootsuite preset rewrites columns and creates posts', async () => {
    await fixture(async f => {
        const csv = [
            'Date,Message,Link',
            '"02/25/2027 09:30","Hello from Hootsuite",https://example.com',
            '"12/31/2027 14:00","New year post",',
        ].join('\r\n')
        const response = await f.importCsv({
            csv,
            preset: 'hootsuite',
            dryRun: true,
            defaultChannelIds: [f.channels[0]!.id],
        })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            dryRun: boolean
            createdCount: number
            failedCount: number
            rows: {
                rowNumber: number
                status: string
                textPreview: string
                scheduledAt: number | null
            }[]
        }
        expect(body.dryRun).toBe(true)
        expect(body.failedCount).toBe(0)
        expect(body.rows).toHaveLength(2)
        expect(body.rows[0]!.status).toBe('valid')
        expect(body.rows[0]!.textPreview).toBe('Hello from Hootsuite')
        expect(body.rows[0]!.scheduledAt).toBe(Date.UTC(2027, 1, 25, 9, 30))
        expect(body.rows[1]!.scheduledAt).toBe(Date.UTC(2027, 11, 31, 14, 0))
    })
})

test('import with metricool preset maps network flags to channels', async () => {
    await fixture(async f => {
        const csv = [
            'Date,Time,Text,Instagram,Facebook,Picture Url 1',
            '2027-02-25,09:30:00,Hello Metricool,TRUE,FALSE,',
            '2027-03-01,14:00:00,Second post,FALSE,TRUE,',
        ].join('\r\n')
        const response = await f.importCsv({
            csv,
            preset: 'metricool',
            dryRun: true,
        })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            failedCount: number
            rows: {
                status: string
                resolvedChannels: { name: string }[]
                scheduledAt: number | null
            }[]
        }
        expect(body.failedCount).toBe(0)
        expect(body.rows[0]!.resolvedChannels.map(c => c.name)).toEqual(['Instagram'])
        expect(body.rows[0]!.scheduledAt).toBe(Date.UTC(2027, 1, 25, 9, 30))
        expect(body.rows[1]!.resolvedChannels.map(c => c.name)).toEqual(['Facebook'])
    })
})

test('import with explicit mapping and channel name resolution', async () => {
    await fixture(async f => {
        const csv = [
            'Content,When,Account',
            'Hello world,2027-02-25T09:30:00Z,Main channel',
            'Second post,2027-03-01T14:00:00Z,Unknown account',
        ].join('\r\n')
        const response = await f.importCsv({
            csv,
            mapping: {
                text: 'Content',
                scheduledAt: 'When',
                title: null,
                channels: 'Account',
                mediaUrl: null,
                link: null,
                tags: null,
            },
            dateFormat: 'iso',
            dryRun: true,
        })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            failedCount: number
            rows: { status: string; error?: string; resolvedChannels: { name: string }[] }[]
        }
        expect(body.rows[0]!.status).toBe('valid')
        expect(body.rows[0]!.resolvedChannels.map(c => c.name)).toEqual(['Main channel'])
        expect(body.rows[1]!.status).toBe('error')
        expect(body.rows[1]!.error).toContain('Unknown account')
    })
})

test('import rejects an unknown preset id', async () => {
    await fixture(async f => {
        const response = await f.importCsv({
            csv: 'text,channels\nHello,Main channel\n',
            preset: 'nonexistent',
            dryRun: true,
        })
        expect(response.status).toBe(400)
        const body = (await response.json()) as { error: { message: string } }
        expect(body.error.message).toContain('Unknown preset')
    })
})

test('import with mapping creates posts end to end', async () => {
    await fixture(async f => {
        const csv = [
            'Date,Message,Link',
            '"02/25/2027 09:30","Created via mapping",https://example.com',
        ].join('\r\n')
        const response = await f.importCsv({
            csv,
            preset: 'hootsuite',
            defaultChannelIds: [f.channels[0]!.id],
        })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            createdCount: number
            failedCount: number
            rows: { status: string; postId?: string }[]
        }
        expect(body.createdCount).toBe(1)
        expect(body.failedCount).toBe(0)
        expect(body.rows[0]!.status).toBe('created')
        expect(body.rows[0]!.postId).toBeString()

        const publications = await f.call(`${f.root}/publications?limit=100`)
        const page = (await publications.json()) as { publications: unknown[] }
        expect(page.publications).toHaveLength(1)
    })
})
