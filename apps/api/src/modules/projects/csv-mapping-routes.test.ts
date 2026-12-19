import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import type { MediaUrlImporter } from '../media/url-import'
import { MediaUrlImportError } from '../media/url-import'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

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
            '"02/25/2027 09:30","Hello from Hootsuite",',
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
        const csv = ['Date,Message,Link', '"02/25/2027 09:30","Created via mapping",'].join('\r\n')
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

const accountMapping = {
    text: 'Content',
    scheduledAt: 'When',
    title: null,
    channels: 'Account',
    mediaUrl: null,
    link: null,
    tags: null,
} as const

test('preview and import honor channelNameToId over auto-resolved names', async () => {
    await fixture(async f => {
        const [main, instagram, facebook] = f.channels as [
            { id: string; name: string },
            { id: string; name: string },
            { id: string; name: string },
        ]
        const csv = [
            'Content,When,Account',
            'First mapped,2027-02-25T09:30:00Z,Main channel',
            'Second mapped,2027-03-01T14:00:00Z,Press account',
        ].join('\r\n')
        const channelNameToId = {
            // Auto-resolution would pick Main channel itself; the explicit
            // selection must win in both preview and real import.
            'Main channel': facebook.id,
            'Press account': instagram.id,
        }
        const preview = await f.importCsv({
            csv,
            mapping: accountMapping,
            dateFormat: 'iso',
            dryRun: true,
            channelNameToId,
        })
        expect(preview.status).toBe(200)
        const previewBody = (await preview.json()) as {
            failedCount: number
            rows: { status: string; resolvedChannels: { id: string }[] }[]
        }
        expect(previewBody.failedCount).toBe(0)
        expect(previewBody.rows.map(row => row.resolvedChannels.map(c => c.id))).toEqual([
            [facebook.id],
            [instagram.id],
        ])

        const created = await f.importCsv({
            csv,
            mapping: accountMapping,
            dateFormat: 'iso',
            channelNameToId,
        })
        expect(created.status).toBe(200)
        const createdBody = (await created.json()) as { createdCount: number }
        expect(createdBody.createdCount).toBe(2)
        const publications = await f.call(`${f.root}/publications?limit=100`)
        const page = (await publications.json()) as {
            publications: { channelId: string }[]
        }
        expect(page.publications.map(item => item.channelId).sort()).toEqual(
            [facebook.id, instagram.id].sort()
        )
        expect(main.name).toBe('Main channel')
    })
})

test('channelNameToId alone applies to a canonical CSV', async () => {
    await fixture(async f => {
        const [, instagram] = f.channels as [
            { id: string; name: string },
            { id: string; name: string },
            { id: string; name: string },
        ]
        const csv = [
            'text,channels,scheduled_at,title',
            'Canonical row,Press account,2027-02-25T09:30:00Z,',
        ].join('\n')
        const response = await f.importCsv({
            csv,
            dryRun: true,
            channelNameToId: { 'Press account': instagram.id },
        })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            rows: { status: string; resolvedChannels: { name: string }[] }[]
        }
        expect(body.rows[0]).toMatchObject({
            status: 'valid',
            resolvedChannels: [{ name: 'Instagram' }],
        })
    })
})

test('channelNameToId rejects IDs outside the project and inactive channels', async () => {
    await fixture(async f => {
        const csv = ['Content,When,Account', 'Hello,2027-02-25T09:30:00Z,Press account'].join(
            '\r\n'
        )
        const unknown = await f.importCsv({
            csv,
            mapping: accountMapping,
            dryRun: true,
            channelNameToId: { 'Press account': 'no-such-channel' },
        })
        expect(unknown.status).toBe(400)
        const unknownBody = (await unknown.json()) as { error: { message: string } }
        expect(unknownBody.error.message).toContain('no-such-channel')
        expect(unknownBody.error.message).toContain('not a channel in this project')

        const dormantResponse = await f.call(`${f.root}/channels`, 'POST', { name: 'Dormant' })
        expect(dormantResponse.status).toBe(201)
        const dormant = (
            (await dormantResponse.json()) as {
                channel: { id: string; revision: number }
            }
        ).channel
        const archived = await f.call(`${f.root}/channels/${dormant.id}/archive`, 'POST', {
            expectedRevision: dormant.revision,
        })
        expect(archived.status).toBe(200)

        const inactive = await f.importCsv({
            csv,
            mapping: accountMapping,
            dryRun: true,
            channelNameToId: { 'Press account': dormant.id },
        })
        expect(inactive.status).toBe(400)
        const inactiveBody = (await inactive.json()) as { error: { message: string } }
        expect(inactiveBody.error.message).toContain('not active')
    })
})

test('explicit mapping channel column wins over metricool network flags', async () => {
    await fixture(async f => {
        const csv = [
            'Date,Time,Caption,Instagram,Facebook,Account',
            '2027-02-25,09:30:00,Flag says Instagram,TRUE,FALSE,Facebook',
        ].join('\r\n')
        const response = await f.importCsv({
            csv,
            preset: 'metricool',
            mapping: {
                text: 'Caption',
                scheduledAt: 'Date',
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
            rows: {
                status: string
                textPreview: string
                resolvedChannels: { name: string }[]
                scheduledAt: number | null
            }[]
        }
        expect(body.failedCount).toBe(0)
        expect(body.rows[0]).toMatchObject({
            status: 'valid',
            textPreview: 'Flag says Instagram',
            resolvedChannels: [{ name: 'Facebook' }],
            scheduledAt: Date.UTC(2027, 1, 25, 9, 30),
        })
    })
})

test('ambiguous same-name network flag rejects the import', async () => {
    await fixture(async f => {
        const duplicate = await f.call(`${f.root}/channels`, 'POST', { name: 'Instagram' })
        expect(duplicate.status).toBe(201)
        const csv = [
            'Date,Time,Text,Instagram,Facebook,Picture Url 1',
            '2027-02-25,09:30:00,Hello,TRUE,FALSE,',
        ].join('\r\n')
        const response = await f.importCsv({ csv, preset: 'metricool', dryRun: true })
        expect(response.status).toBe(400)
        const body = (await response.json()) as { error: { message: string } }
        expect(body.error.message).toContain('Instagram')
        expect(body.error.message).toContain('matches 2 channels')
    })
})

test('a mapped link is an explicit row error instead of silent loss', async () => {
    await fixture(async f => {
        const csv = [
            'Date,Message,Link',
            '"02/25/2027 09:30","Row with a link",https://example.com/post',
            '"12/31/2027 14:00","Row without a link",',
        ].join('\r\n')
        const preview = await f.importCsv({
            csv,
            preset: 'hootsuite',
            dryRun: true,
            defaultChannelIds: [f.channels[0]!.id],
        })
        expect(preview.status).toBe(200)
        const previewBody = (await preview.json()) as {
            rows: { status: string; error?: string }[]
        }
        expect(previewBody.rows[0]).toMatchObject({ status: 'error' })
        expect(previewBody.rows[0]?.error).toContain('link')
        expect(previewBody.rows[1]).toMatchObject({ status: 'valid' })

        const created = await f.importCsv({
            csv,
            preset: 'hootsuite',
            defaultChannelIds: [f.channels[0]!.id],
        })
        const createdBody = (await created.json()) as { createdCount: number; failedCount: number }
        expect(createdBody).toMatchObject({ createdCount: 1, failedCount: 1 })
    })
})

test('mapped tags resolve to project tags and unknown tags are row errors', async () => {
    await fixture(async f => {
        const tagResponse = await f.call(`${f.root}/tags`, 'POST', { name: 'Launch' })
        expect(tagResponse.status).toBe(201)
        const mapping = { ...accountMapping, tags: 'Labels' }
        const csv = [
            'Content,When,Account,Labels',
            'Tagged row,2027-02-25T09:30:00Z,Main channel,Launch',
            'Unknown tag row,2027-03-01T14:00:00Z,Main channel,Missing tag',
        ].join('\r\n')
        const preview = await f.importCsv({ csv, mapping, dateFormat: 'iso', dryRun: true })
        expect(preview.status).toBe(200)
        const previewBody = (await preview.json()) as {
            rows: { status: string; error?: string }[]
        }
        expect(previewBody.rows[0]).toMatchObject({ status: 'valid' })
        expect(previewBody.rows[1]).toMatchObject({ status: 'error' })
        expect(previewBody.rows[1]?.error).toContain('Missing tag')

        const single = [
            'Content,When,Account,Labels',
            'Tagged row,2027-02-25T09:30:00Z,Main channel,Launch',
        ].join('\r\n')
        const created = await f.importCsv({ csv: single, mapping, dateFormat: 'iso' })
        expect(created.status).toBe(200)
        const createdBody = (await created.json()) as {
            createdCount: number
            rows: { postId?: string }[]
        }
        expect(createdBody.createdCount).toBe(1)
        const publications = await f.call(`${f.root}/publications?limit=100`)
        const page = (await publications.json()) as {
            publications: { id: string; tagIds: string[] }[]
        }
        expect(page.publications).toHaveLength(1)
        const tags = await f.call(`${f.root}/publications/${page.publications[0]!.id}/tags`)
        expect(tags.status).toBe(200)
        const tagPage = (await tags.json()) as { tags: { name: string }[] }
        expect(tagPage.tags.map(tag => tag.name)).toEqual(['Launch'])
    })
})

test('media URL without an importer is a structured row error', async () => {
    await fixture(async f => {
        const csv = [
            'Date,Time,Text,Instagram,Facebook,Picture Url 1',
            '2027-02-25,09:30:00,With media,TRUE,FALSE,https://example.com/p.jpg',
        ].join('\r\n')
        for (const dryRun of [true, false]) {
            const response = await f.importCsv({ csv, preset: 'metricool', dryRun })
            expect(response.status).toBe(200)
            const body = (await response.json()) as {
                createdCount: number
                rows: { status: string; errorCode?: string }[]
            }
            expect(body.createdCount).toBe(0)
            expect(body.rows[0]).toMatchObject({
                status: 'error',
                errorCode: 'media_importer_missing',
            })
        }
        const publications = await f.call(`${f.root}/publications?limit=100`)
        const page = (await publications.json()) as { publications: unknown[] }
        expect(page.publications).toHaveLength(0)
    })
})

test('preview never fetches media and pending or failed imports are structured errors', async () => {
    let calls = 0
    let mode: 'pending' | 'failed' = 'pending'
    const importer: MediaUrlImporter = {
        importUrl: async () => {
            calls++
            return mode === 'pending'
                ? { kind: 'pending', reservation: {} as never }
                : {
                      kind: 'failed',
                      reservation: {
                          asset: { id: 'asset-1', failureMessage: 'The file is too large.' },
                      } as never,
                  }
        },
    }
    await fixture(async f => {
        const csv = [
            'Date,Time,Text,Instagram,Facebook,Picture Url 1',
            '2027-02-25,09:30:00,With media,TRUE,FALSE,https://example.com/p.jpg',
        ].join('\r\n')
        const preview = await f.importCsv({ csv, preset: 'metricool', dryRun: true })
        expect(preview.status).toBe(200)
        const previewBody = (await preview.json()) as { rows: { status: string }[] }
        expect(previewBody.rows[0]).toMatchObject({ status: 'valid' })
        expect(calls).toBe(0)

        const pending = await f.importCsv({ csv, preset: 'metricool' })
        expect(pending.status).toBe(200)
        const pendingBody = (await pending.json()) as {
            createdCount: number
            rows: { status: string; errorCode?: string }[]
        }
        expect(pendingBody.createdCount).toBe(0)
        expect(pendingBody.rows[0]).toMatchObject({
            status: 'error',
            errorCode: 'media_url_pending',
        })
        expect(calls).toBe(1)

        mode = 'failed'
        const failed = await f.importCsv({ csv, preset: 'metricool' })
        const failedBody = (await failed.json()) as {
            rows: { status: string; error?: string; errorCode?: string }[]
        }
        expect(failedBody.rows[0]).toMatchObject({
            status: 'error',
            error: 'The file is too large.',
            errorCode: 'media_url_failed',
        })
        expect(calls).toBe(2)
    }, importer)
})

test('media importer errors keep their code and dispatch permission precedes any fetch', async () => {
    let calls = 0
    const importer: MediaUrlImporter = {
        importUrl: async () => {
            calls++
            throw new MediaUrlImportError(
                'media_url_unavailable',
                502,
                'The media URL could not be reached'
            )
        },
    }
    await fixture(async f => {
        const csv = [
            'Date,Time,Text,Instagram,Facebook,Picture Url 1',
            '2027-02-25,09:30:00,With media,TRUE,FALSE,https://example.com/p.jpg',
        ].join('\r\n')
        const failed = await f.importCsv({ csv, preset: 'metricool' })
        expect(failed.status).toBe(200)
        const failedBody = (await failed.json()) as {
            rows: { status: string; error?: string; errorCode?: string }[]
        }
        expect(failedBody.rows[0]).toMatchObject({
            status: 'error',
            errorCode: 'media_url_unavailable',
        })
        expect(failedBody.rows[0]?.error).toContain('expired')
        expect(calls).toBe(1)

        const keyResponse = await f.call('/api/api-keys', 'POST', {
            name: 'Media import access',
            projectIds: [f.projectId],
            actionAccess: ['publication:manage'],
        })
        expect(keyResponse.status).toBe(201)
        const credential = `Bearer ${((await keyResponse.json()) as { token: string }).token}`
        const denied = await f.call(
            `${f.root}/posts/import-csv`,
            'POST',
            {
                csv,
                preset: 'metricool',
            },
            credential
        )
        expect(denied.status).toBe(403)
        expect(((await denied.json()) as { error: { code: string } }).error.code).toBe(
            'insufficient_api_key_permissions'
        )
        expect(calls).toBe(1)
    }, importer)
})

test('timeZone is validated and mapped imports accept a valid zone', async () => {
    await fixture(async f => {
        const csv = [
            'Content,When,Account',
            'Naive time,2027-02-25T09:30:00,Main channel',
            'Offset time,2027-02-25T09:30:00+01:00,Main channel',
        ].join('\r\n')
        const invalid = await f.importCsv({
            csv,
            mapping: accountMapping,
            dateFormat: 'iso',
            dryRun: true,
            timeZone: 'Not/AZone',
        })
        expect(invalid.status).toBe(400)
        const invalidBody = (await invalid.json()) as { error: { message: string } }
        expect(invalidBody.error.message).toContain('time zone')

        const valid = await f.importCsv({
            csv,
            mapping: accountMapping,
            dateFormat: 'iso',
            dryRun: true,
            timeZone: 'Europe/Paris',
        })
        expect(valid.status).toBe(200)
        const validBody = (await valid.json()) as {
            rows: { status: string; scheduledAt: number | null }[]
        }
        expect(validBody.rows.map(row => row.status)).toEqual(['valid', 'valid'])
        expect(validBody.rows[1]?.scheduledAt).toBe(Date.UTC(2027, 1, 25, 8, 30))
    })
})

test('mapped dates require a clear order and use the selected zone before preview', async () => {
    await fixture(async f => {
        const preview = (date: string) =>
            f.importCsv({
                csv: 'Date,Message,Link\n' + date + ',Paris post,',
                preset: 'hootsuite',
                timeZone: 'Europe/Paris',
                dryRun: true,
                defaultChannelIds: [f.channels[0]!.id],
            })
        expect((await preview('03/04/2027 09:30')).status).toBe(400)
        expect((await preview('31/02/2027 09:30')).status).toBe(400)
        const valid = await preview('25/02/2027 09:30')
        expect(valid.status).toBe(200)
        expect(await valid.json()).toMatchObject({
            rows: [{ scheduledAt: Date.UTC(2027, 1, 25, 8, 30) }],
        })
    })
})
