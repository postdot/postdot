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
        secret: 'csv-import-test-secret-over-thirty-two-chars',
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'csv-import',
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
            { name: 'CSV operator', email, password: 'csv-import-password-123' },
            ''
        )
        expect(response.status).toBe(200)
        const body = (await response.json()) as { user: { id: string } }
        return { id: body.user.id, cookie: response.headers.get('set-cookie')!.split(';', 1)[0]! }
    }
    cookie = (await signup('csv-import@postdot.local')).cookie
    const projectResponse = await call('/api/projects', 'POST', { name: 'CSV project' })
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
    const key = async (actions: string[]) => {
        const response = await call('/api/api-keys', 'POST', {
            name: 'CSV import access',
            projectIds: [projectId],
            actionAccess: actions,
        })
        expect(response.status).toBe(201)
        return `Bearer ${((await response.json()) as { token: string }).token}`
    }
    const importCsv = (body: unknown, credential?: string) =>
        call(`${root}/posts/import-csv`, 'POST', body, credential)
    return { database, access, call, signup, projectId, root, channels, key, importCsv }
}

test('dryRun validates every row and creates nothing', async () => {
    await fixture(async f => {
        const csv = [
            'text,channels,scheduled_at,title',
            'First post,Main channel,2027-02-01T09:00:00Z,First',
            'Second post,missing channel,,',
            'Third post,Main channel,not-a-date,',
            'Fourth post,Main channel,2020-01-01T09:00:00Z,',
            ',Main channel,,',
            'Sixth post,,,',
        ].join('\n')
        const response = await f.importCsv({ csv, dryRun: true })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            dryRun: boolean
            createdCount: number
            failedCount: number
            rows: {
                rowNumber: number
                status: string
                error?: string
                resolvedChannels: { id: string; name: string }[]
                scheduledAt: number | null
                textPreview: string
            }[]
        }
        expect(body.dryRun).toBe(true)
        expect(body.createdCount).toBe(0)
        expect(body.failedCount).toBe(5)
        expect(body.rows.map(row => row.status)).toEqual([
            'valid',
            'error',
            'error',
            'error',
            'error',
            'error',
        ])
        expect(body.rows[0]).toMatchObject({
            rowNumber: 2,
            scheduledAt: Date.UTC(2027, 1, 1, 9),
            resolvedChannels: [{ id: f.channels[0]!.id, name: 'Main channel' }],
            textPreview: 'First post',
        })
        expect(body.rows[1]?.error).toContain('missing channel')
        expect(body.rows[2]?.error).toContain('not a valid date')
        expect(body.rows[3]?.error).toContain('in the past')
        expect(body.rows[4]?.error).toContain('text is empty')
        expect(body.rows[5]?.error).toContain('no channel')

        const publications = await f.call(`${f.root}/publications?limit=100`)
        expect(publications.status).toBe(200)
        const page = (await publications.json()) as { publications: unknown[] }
        expect(page.publications).toHaveLength(0)
    })
})

test('import creates drafts and scheduled posts through normal creation', async () => {
    await fixture(async f => {
        const csv = [
            'TEXT,Channels,Scheduled_At,Title',
            '"Draft, with a comma",main channel,,Draft title',
            `Scheduled,${f.channels[0]!.id};${f.channels[1]!.id},2027-03-01T10:30:00,`,
            'Broken,Unknown channel,,',
        ].join('\n')
        const response = await f.importCsv({ csv })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            dryRun: boolean
            createdCount: number
            failedCount: number
            rows: { status: string; postId?: string; resolvedChannels: { name: string }[] }[]
        }
        expect(body).toMatchObject({ dryRun: false, createdCount: 2, failedCount: 1 })
        expect(body.rows.map(row => row.status)).toEqual(['created', 'created', 'error'])
        expect(body.rows[0]?.postId).toBeString()
        expect(body.rows[1]?.resolvedChannels.map(channel => channel.name)).toEqual([
            'Main channel',
            'Second channel',
        ])

        const publications = await f.call(`${f.root}/publications?limit=100`)
        const page = (await publications.json()) as {
            publications: { postTitle: string | null; state: string; scheduledAt: number | null }[]
        }
        expect(page.publications).toHaveLength(3)
        const titles = page.publications.map(item => item.postTitle).sort()
        expect(titles).toContain('Draft title')
        const states = page.publications.map(item => item.state).sort()
        expect(states).toEqual(['draft', 'scheduled', 'scheduled'])
    })
})

test('default channels cover rows without a channels value', async () => {
    await fixture(async f => {
        const csv = 'text,channels\nUses the default,'
        const response = await f.importCsv({
            csv,
            dryRun: true,
            defaultChannelIds: [f.channels[1]!.id],
        })
        expect(response.status).toBe(200)
        const body = (await response.json()) as {
            rows: { status: string; resolvedChannels: { name: string }[] }[]
        }
        expect(body.rows[0]).toMatchObject({
            status: 'valid',
            resolvedChannels: [{ name: 'Second channel' }],
        })

        const unknown = await f.importCsv({
            csv,
            dryRun: true,
            defaultChannelIds: ['no-such-channel'],
        })
        const unknownBody = (await unknown.json()) as { rows: { status: string }[] }
        expect(unknownBody.rows[0]?.status).toBe('error')
    })
})

test('rejects a missing text column, too many rows and an oversized payload', async () => {
    await fixture(async f => {
        const missing = await f.importCsv({ csv: 'channels\nMain channel' })
        expect(missing.status).toBe(400)

        const many = ['text', ...Array.from({ length: 101 }, (_, index) => `Post ${index}`)].join(
            '\n'
        )
        const capped = await f.importCsv({ csv: many, dryRun: true })
        expect(capped.status).toBe(400)
        expect(((await capped.json()) as { error: { message: string } }).error.message).toContain(
            '100 rows'
        )

        // Over the schema character cap: validation rejects it (422)
        // before the handler runs.
        const oversized = await f.importCsv({
            csv: `text\n${'x'.repeat(512 * 1024 + 1)}`,
            dryRun: true,
        })
        expect(oversized.status).toBe(422)

        // Under the character cap but over 512 KiB in UTF-8 bytes: the
        // handler byte limit answers 413.
        const byteOversized = await f.importCsv({
            csv: `text\n${'é'.repeat(300_000)}`,
            dryRun: true,
        })
        expect(byteOversized.status).toBe(413)
    })
})

test('requires editor access and the matching API key capabilities', async () => {
    await fixture(async f => {
        const csv = 'text,channels,scheduled_at\nFuture post,Main channel,2027-02-01T09:00:00Z'
        expect((await f.importCsv({ csv, dryRun: true }, '')).status).toBe(401)

        const viewer = await f.signup('csv-viewer@postdot.local')
        await f.access.grantProjectUserAccess({
            projectId: f.projectId,
            userId: viewer.id,
            role: 'viewer',
        })
        expect((await f.importCsv({ csv, dryRun: true }, viewer.cookie)).status).toBe(403)

        const readOnly = await f.key(['project:read'])
        expect((await f.importCsv({ csv, dryRun: true }, readOnly)).status).toBe(403)

        const manageOnly = await f.key(['publication:manage'])
        expect((await f.importCsv({ csv, dryRun: true }, manageOnly)).status).toBe(200)
        const scheduled = await f.importCsv({ csv }, manageOnly)
        expect(scheduled.status).toBe(403)
        expect(((await scheduled.json()) as { error: { code: string } }).error.code).toBe(
            'insufficient_api_key_permissions'
        )

        const dispatch = await f.key(['publication:manage', 'publication:dispatch'])
        expect((await f.importCsv({ csv }, dispatch)).status).toBe(200)
    })
})

test('publishing now takes the server clock and the same rights as scheduling', async () => {
    await fixture(async f => {
        const create = (publication: object, credential?: string) =>
            f.call(
                `${f.root}/posts`,
                'POST',
                {
                    sourceContent: { body: { text: 'Now', format: 'plain_text' }, media: [] },
                    publications: [
                        { channelId: f.channels[0]!.id, deliveryMode: 'manual', ...publication },
                    ],
                },
                credential
            )
        const created = await create({ publishNow: true })
        expect(created.status).toBe(201)
        const { publications } = (await created.json()) as {
            publications: { state: string; scheduledAt: number; createdAt: number }[]
        }
        expect(publications[0]).toMatchObject({ state: 'scheduled' })
        expect(publications[0]!.scheduledAt).toBe(publications[0]!.createdAt)
        // It replaces a time, so it cannot come with one.
        expect((await create({ publishNow: true, scheduledAt: now + 60_000 })).status).toBe(400)

        const manageOnly = await f.key(['publication:manage'])
        expect((await create({ publishNow: true }, manageOnly)).status).toBe(403)
        const dispatch = await f.key(['publication:manage', 'publication:dispatch'])
        expect((await create({ publishNow: true }, dispatch)).status).toBe(201)
    })
})

test('repeating a creation with its name returns the same post', async () => {
    await fixture(async f => {
        const create = (submissionId: string, text = 'Once', credential?: string) =>
            f.call(
                `${f.root}/posts`,
                'POST',
                {
                    submissionId,
                    sourceContent: { body: { text, format: 'plain_text' }, media: [] },
                    publications: [
                        {
                            channelId: f.channels[0]!.id,
                            deliveryMode: 'manual',
                            publishNow: true,
                        },
                    ],
                },
                credential
            )
        const postOf = async (response: Response) => {
            expect(response.status).toBe(201)
            const body = (await response.json()) as {
                post: { id: string }
                publications: { id: string }[]
            }
            return { post: body.post.id, publications: body.publications.map(({ id }) => id) }
        }
        const first = await postOf(await create('submission-one'))
        expect(await postOf(await create('submission-one'))).toEqual(first)

        // Both on their way at once: one post, two identical answers.
        const together = await Promise.all([
            create('submission-two').then(postOf),
            create('submission-two').then(postOf),
        ])
        expect(together[0]).toEqual(together[1]!)
        expect(together[0]!.post).not.toBe(first.post)

        // The name belongs to its person: another member's identical name is another post.
        const other = await f.signup('submission-editor@postdot.local')
        await f.access.grantProjectUserAccess({
            projectId: f.projectId,
            userId: other.id,
            role: 'editor',
        })
        const theirs = await postOf(await create('submission-one', 'Theirs', other.cookie))
        expect(theirs.post).not.toBe(first.post)
    })
})
