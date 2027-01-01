import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { parseCsvRecords } from './csv-parser'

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
        secret: 'csv-export-test-secret-over-thirty-two-chars',
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'csv-export',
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
            { name: 'CSV operator', email, password: 'csv-export-password-123' },
            ''
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as { user: { id: string } }
        return { id: body.user.id, cookie: response.headers.get('set-cookie')!.split(';', 1)[0]! }
    }
    cookie = (await signup('csv-export@postdot.local')).cookie
    const projectResponse = await call('/api/projects', 'POST', { name: 'CSV export project' })
    expect(projectResponse.status).toBe(201)
    const projectId = ((await projectResponse.json()) as { project: { id: string } }).project.id
    const root = `/api/projects/${projectId}`
    const channels: { id: string; name: string }[] = []
    for (const name of ['Main channel', 'Second channel']) {
        const response = await call(`${root}/channels`, 'POST', { name })
        expect(response.status).toBe(201)
        channels.push(
            ((await response.json()) as { channel: { id: string; name: string } }).channel
        )
    }
    const createPost = async (input: {
        title?: string
        text: string
        channelId: string
        deliveryMode?: 'manual' | 'automatic'
        scheduledAt?: number | null
    }) => {
        const response = await call(`${root}/posts`, 'POST', {
            title: input.title,
            sourceContent: { body: { text: input.text, format: 'plain_text' }, media: [] },
            publications: [
                {
                    channelId: input.channelId,
                    deliveryMode: input.deliveryMode ?? 'manual',
                    scheduledAt: input.scheduledAt ?? null,
                },
            ],
        })
        expect(response.status).toBe(201)
        const body = (await response.json()) as {
            post: { id: string }
            publications: { id: string }[]
        }
        return { postId: body.post.id, publicationId: body.publications[0]!.id }
    }
    const key = async (actions: string[]) => {
        const response = await call('/api/api-keys', 'POST', {
            name: 'CSV export access',
            projectIds: [projectId],
            actionAccess: actions,
        })
        expect(response.status).toBe(201)
        return `Bearer ${((await response.json()) as { token: string }).token}`
    }
    const exportCsv = (query = '', credential?: string) =>
        call(`${root}/publications/export.csv${query}`, 'GET', undefined, credential)
    return {
        database,
        access,
        call,
        signup,
        projectId,
        root,
        channels,
        createPost,
        key,
        exportCsv,
    }
}

async function csvRows(response: Response) {
    return parseCsvRecords(await response.text())
}

test('exports every publication with the documented columns and headers', async () => {
    await fixture(async f => {
        const scheduled = await f.createPost({
            title: 'Friday collection',
            text: 'Our new collection arrives on Friday.',
            channelId: f.channels[0]!.id,
            scheduledAt: Date.UTC(2027, 1, 1, 9),
        })
        const draft = await f.createPost({
            text: 'A draft without a time.',
            channelId: f.channels[1]!.id,
            deliveryMode: 'manual',
        })
        // Publishing normally comes from the dispatcher; the export only reads
        // the stored outcome, so the row is moved directly.
        await f.database.sql
            .statement(
                "update publications set state = 'published', external_id = ?1, published_at = ?2, published_by_actor_id = created_by_actor_id, external_url = ?3 where id = ?4"
            )
            .run(
                '42',
                Date.UTC(2027, 0, 5, 12),
                'https://social.example/@postdot/1',
                scheduled.publicationId
            )
        const tags = await f.call(`${f.root}/tags`, 'POST', { name: 'Launch' })
        expect(tags.status).toBe(201)
        const tagId = ((await tags.json()) as { tag: { id: string } }).tag.id
        await f.call(`${f.root}/publications/${draft.publicationId}/tags`, 'PUT', {
            tagIds: [tagId],
        })

        const response = await f.exportCsv()
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
        expect(response.headers.get('content-disposition')).toBe(
            'attachment; filename="postdot-publications.csv"'
        )
        expect(response.headers.get('cache-control')).toBe('no-store')

        const rows = await csvRows(response)
        expect(rows[0]).toEqual([
            'id',
            'channel',
            'status',
            'scheduled_at',
            'published_at',
            'title',
            'body',
            'tags',
            'platform_url',
        ])
        expect(rows).toHaveLength(3)
        // Earliest due time first; a row without a due time comes last.
        expect(rows[1]).toEqual([
            scheduled.publicationId,
            'Main channel',
            'published',
            '2027-02-01T09:00:00.000Z',
            '2027-01-05T12:00:00.000Z',
            'Friday collection',
            'Our new collection arrives on Friday.',
            '',
            'https://social.example/@postdot/1',
        ])
        expect(rows[2]).toEqual([
            draft.publicationId,
            'Second channel',
            'draft',
            '',
            '',
            '',
            'A draft without a time.',
            'Launch',
            '',
        ])
    })
})

test('neutralizes a cell a spreadsheet could read as a formula', async () => {
    await fixture(async f => {
        const titled = await f.createPost({
            title: '=HYPERLINK("x","y")',
            text: '=1+1',
            channelId: f.channels[0]!.id,
        })
        const newlineLed = await f.createPost({
            text: '\n=1+1',
            channelId: f.channels[0]!.id,
        })

        const rows = await csvRows(await f.exportCsv())
        const byId = new Map(rows.slice(1).map(row => [row[0], row]))
        expect(byId.get(titled.publicationId)?.[5]).toBe('\'=HYPERLINK("x","y")')
        expect(byId.get(titled.publicationId)?.[6]).toBe("'=1+1")
        // A line feed before the trigger must not hide it from the neutralizer.
        expect(byId.get(newlineLed.publicationId)?.[6]).toBe("'\n=1+1")
    })
})

test('exports the channel version tailored for its channel over the shared source', async () => {
    await fixture(async f => {
        const sharedText = 'The collection arrives on Friday.'
        const tailored = await f.createPost({
            title: 'Launch week',
            text: sharedText,
            channelId: f.channels[0]!.id,
        })
        const shared = await f.createPost({
            title: 'Launch week',
            text: sharedText,
            channelId: f.channels[1]!.id,
        })
        const editor = await f.call(`${f.root}/publications/${tailored.publicationId}/editor`)
        expect(editor.status).toBe(200)
        const revision = ((await editor.json()) as { editor: { draft: { revision: number } } })
            .editor.draft.revision
        // Writing the channel version leaves the shared post source untouched.
        const saved = await f.call(
            `${f.root}/publications/${tailored.publicationId}/draft`,
            'PATCH',
            {
                expectedRevision: revision,
                targetContent: {
                    body: 'Friday, one collection, Main channel first.',
                    headline: 'Launch week',
                    media: [],
                },
            }
        )
        expect(saved.status).toBe(200)

        const rows = await csvRows(await f.exportCsv())
        const bodyById = new Map(rows.slice(1).map(row => [row[0], row[6]]))
        expect(bodyById.get(tailored.publicationId)).toBe(
            'Friday, one collection, Main channel first.'
        )
        expect(bodyById.get(shared.publicationId)).toBe(sharedText)
    })
})

test('exports the committed channel version over a later working draft', async () => {
    await fixture(async f => {
        const scheduled = await f.createPost({
            title: 'Launch week',
            text: 'The collection arrives on Friday.',
            channelId: f.channels[0]!.id,
            scheduledAt: Date.UTC(2027, 1, 10, 9),
        })
        const editor = await f.call(`${f.root}/publications/${scheduled.publicationId}/editor`)
        expect(editor.status).toBe(200)
        const revision = ((await editor.json()) as { editor: { draft: { revision: number } } })
            .editor.draft.revision
        // Editing the working draft after scheduling must not rewrite what
        // the channel is committed to send.
        const saved = await f.call(
            `${f.root}/publications/${scheduled.publicationId}/draft`,
            'PATCH',
            {
                expectedRevision: revision,
                targetContent: {
                    body: 'A later working draft that was never committed.',
                    headline: 'Launch week',
                    media: [],
                },
            }
        )
        expect(saved.status).toBe(200)

        const rows = await csvRows(await f.exportCsv())
        const bodyById = new Map(rows.slice(1).map(row => [row[0], row[6]]))
        expect(bodyById.get(scheduled.publicationId)).toBe('The collection arrives on Friday.')
    })
})

test('filters by status, channel and an ISO 8601 date range', async () => {
    await fixture(async f => {
        const early = await f.createPost({
            text: 'Early scheduled post',
            channelId: f.channels[0]!.id,
            scheduledAt: Date.UTC(2027, 1, 10, 9),
        })
        const late = await f.createPost({
            text: 'Late scheduled post',
            channelId: f.channels[1]!.id,
            scheduledAt: Date.UTC(2027, 5, 10, 9),
        })
        const draft = await f.createPost({
            text: 'Draft post',
            channelId: f.channels[0]!.id,
            deliveryMode: 'manual',
        })

        const drafts = await csvRows(await f.exportCsv('?status=draft'))
        expect(drafts.slice(1).map(row => row[0])).toEqual([draft.publicationId])

        const secondChannel = await csvRows(await f.exportCsv(`?channelId=${f.channels[1]!.id}`))
        expect(secondChannel.slice(1).map(row => row[0])).toEqual([late.publicationId])

        const february = await csvRows(
            await f.exportCsv('?from=2027-02-01&to=2027-03-01T00:00:00Z')
        )
        expect(february.slice(1).map(row => row[0])).toEqual([early.publicationId])

        const fromMarch = await csvRows(await f.exportCsv('?from=2027-03-01T00:00:00Z'))
        expect(fromMarch.slice(1).map(row => row[0])).toEqual([late.publicationId])

        const limited = await csvRows(await f.exportCsv('?limit=1'))
        expect(limited).toHaveLength(2)
        expect(limited[1]?.[0]).toBe(early.publicationId)
    })
})

test('rejects a limit or a date outside the accepted range', async () => {
    await fixture(async f => {
        for (const query of ['?limit=0', '?limit=5001', '?limit=abc', '?limit=-1']) {
            expect((await f.exportCsv(query)).status).toBe(422)
        }
        for (const query of ['?from=yesterday', '?to=2027-02-30', '?from=2027-13-01']) {
            const response = await f.exportCsv(query)
            expect(response.status).toBe(422)
            const body = (await response.json()) as {
                error: { code: string; message: string }
            }
            expect(body.error.code).toBe('invalid_input')
            expect(body.error.message).toContain('ISO 8601')
        }
        const reversed = await f.exportCsv('?from=2027-06-01&to=2027-01-01')
        expect(reversed.status).toBe(422)
        expect(((await reversed.json()) as { error: { message: string } }).error.message).toContain(
            'to date must be after'
        )
    })
})

test('writes a headers-only file for a project without publications', async () => {
    await fixture(async f => {
        const response = await f.call('/api/projects', 'POST', { name: 'Empty project' })
        expect(response.status).toBe(201)
        const emptyProjectId = ((await response.json()) as { project: { id: string } }).project.id

        const exported = await f.call(`/api/projects/${emptyProjectId}/publications/export.csv`)
        expect(exported.status).toBe(200)
        expect(exported.headers.get('content-type')).toBe('text/csv; charset=utf-8')
        expect(await exported.text()).toBe(
            'id,channel,status,scheduled_at,published_at,title,body,tags,platform_url\r\n'
        )
    })
})

test('requires a signed-in reader with access to the project', async () => {
    await fixture(async f => {
        expect((await f.exportCsv('', '')).status).toBe(401)

        const viewer = await f.signup('csv-export-viewer@postdot.local')
        await f.access.grantProjectUserAccess({
            projectId: f.projectId,
            userId: viewer.id,
            role: 'viewer',
        })
        expect((await f.exportCsv('', viewer.cookie)).status).toBe(200)

        const outsider = await f.signup('csv-export-outsider@postdot.local')
        expect((await f.exportCsv('', outsider.cookie)).status).toBe(404)
        expect((await f.exportCsv('', outsider.cookie)).headers.get('content-type')).toContain(
            'application/json'
        )

        const readKey = await f.key(['project:read'])
        expect((await f.exportCsv('', readKey)).status).toBe(200)
        const dispatchKey = await f.key(['publication:dispatch'])
        const denied = await f.exportCsv('', dispatchKey)
        expect(denied.status).toBe(403)
        expect(((await denied.json()) as { error: { code: string } }).error.code).toBe(
            'insufficient_api_key_permissions'
        )
    })
})

test('serves the import template with the columns the importer reads', async () => {
    await fixture(async f => {
        const path = `${f.root}/posts/import/template.csv`
        expect((await f.call(path, 'GET', undefined, '')).status).toBe(401)

        const response = await f.call(path)
        expect(response.status).toBe(200)
        expect(response.headers.get('content-type')).toBe('text/csv; charset=utf-8')
        expect(response.headers.get('content-disposition')).toBe(
            'attachment; filename="postdot-import-template.csv"'
        )
        expect(response.headers.get('cache-control')).toBe('no-store')

        const template = await response.text()
        const rows = parseCsvRecords(template)
        expect(rows[0]).toEqual(['text', 'channels', 'scheduled_at', 'title'])
        expect(rows).toHaveLength(2)
        expect(['Main channel', 'Second channel']).toContain(rows[1]?.[1] ?? '')
        expect(rows[1]?.[2]).toBe('')

        const viewer = await f.signup('csv-template-viewer@postdot.local')
        await f.access.grantProjectUserAccess({
            projectId: f.projectId,
            userId: viewer.id,
            role: 'viewer',
        })
        expect((await f.call(path, 'GET', undefined, viewer.cookie)).status).toBe(200)
        expect((await f.call(path, 'GET', undefined, await f.key(['project:read']))).status).toBe(
            200
        )

        const outsider = await f.signup('csv-template-outsider@postdot.local')
        expect((await f.call(path, 'GET', undefined, outsider.cookie)).status).toBe(404)

        const validated = await f.call(`${f.root}/posts/import-csv`, 'POST', {
            csv: template,
            dryRun: true,
        })
        expect(validated.status).toBe(200)
        const preview = (await validated.json()) as {
            dryRun: boolean
            createdCount: number
            failedCount: number
            rows: { rowNumber: number; status: string }[]
        }
        // The downloaded example imports as a valid draft without edits.
        expect(preview).toMatchObject({ dryRun: true, createdCount: 0, failedCount: 0 })
        expect(preview.rows).toEqual([expect.objectContaining({ status: 'valid' })])
    })
})
