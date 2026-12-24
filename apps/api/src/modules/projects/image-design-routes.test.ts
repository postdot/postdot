import { expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createBlankDocument, createImage, createText } from '@postdot/image-model'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000
const pixel =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='

interface Design {
    id: string
    name: string
    isTemplate: boolean
    revision: number
}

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
        secret: 'image-design-routes-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'image-design-routes',
    })
    const app = createApp({
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
    })
    const person = async (name: string) => {
        let cookie = ''
        const call = (path: string, method = 'GET', body?: unknown) =>
            app.handle(
                new Request(origin + path, {
                    method,
                    headers: { origin, 'content-type': 'application/json', cookie },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )
        const signup = await call('/api/auth/sign-up/email', 'POST', {
            name,
            email: `${name}@postdot.local`,
            password: 'image-design-password-123',
        })
        expect(signup.status).toBe(200)
        cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!
        return { call, id: ((await signup.json()) as { user: { id: string } }).user.id }
    }
    const { call } = await person('designer')
    const project = async (name: string) =>
        (
            (await (await call('/api/projects', 'POST', { name })).json()) as {
                project: { id: string }
            }
        ).project.id
    const root = `/api/projects/${await project('Designs')}`
    const other = `/api/projects/${await project('Elsewhere')}`
    return { call, person, root, other, access, database }
}

const poster = (text: string) =>
    JSON.stringify({ ...createBlankDocument(), layers: [createText({ text })] })

test('a design is kept, opened, saved again and deleted', async () => {
    await fixture(async ({ call, root }) => {
        const created = await call(`${root}/image-designs`, 'POST', {
            name: '  Tide poster ',
            document: poster('Low tide'),
            preview: pixel,
        })
        expect(created.status).toBe(201)
        const design = (await created.json()) as Design
        expect(design).toMatchObject({ name: 'Tide poster', isTemplate: false, revision: 1 })

        const preview = await call(`${root}/image-designs/${design.id}/preview`)
        expect(preview.headers.get('content-type')).toBe('image/png')
        expect(preview.headers.get('x-content-type-options')).toBe('nosniff')

        const saved = await call(`${root}/image-designs/${design.id}`, 'PATCH', {
            document: poster('High tide'),
            revision: 1,
        })
        expect(saved.status).toBe(200)
        const opened = (await (await call(`${root}/image-designs/${design.id}`)).json()) as {
            document: string
        }
        expect(opened.document).toContain('High tide')
        // The old picture would no longer look like it.
        expect((await call(`${root}/image-designs/${design.id}/preview`)).status).toBe(404)

        const late = await call(`${root}/image-designs/${design.id}`, 'PATCH', {
            document: poster('Lost'),
            revision: 1,
        })
        expect(late.status).toBe(409)

        const template = await call(`${root}/image-designs/${design.id}`, 'PATCH', {
            isTemplate: true,
            revision: 2,
        })
        expect(await template.json()).toMatchObject({ isTemplate: true, name: 'Tide poster' })

        for (let time = 0; time < 2; time += 1)
            expect((await call(`${root}/image-designs/${design.id}`, 'DELETE')).status).toBe(200)
        expect(await (await call(`${root}/image-designs`)).json()).toEqual({
            designs: [],
            canManage: true,
        })
    })
})

test('a design the editor could not open whole is refused', async () => {
    await fixture(async ({ call, root }) => {
        const blank = createBlankDocument()
        for (const [document, preview] of [
            ['not json', undefined],
            ['null', undefined],
            [JSON.stringify({ ...blank, layers: [{ kind: 'spell' }] }), undefined],
            [JSON.stringify(blank), Buffer.from('<svg onload="x">').toString('base64')],
        ] as const)
            expect(
                (
                    await call(`${root}/image-designs`, 'POST', {
                        name: 'No',
                        document,
                        ...(preview === undefined ? {} : { preview }),
                    })
                ).status
            ).toBe(400)
    })
})

test('a design only uses pictures of its project, and stays in it', async () => {
    await fixture(async ({ call, person, root, other, access, database }) => {
        const stolen = await call(`${root}/image-designs`, 'POST', {
            name: 'Stolen',
            document: JSON.stringify({
                ...createBlankDocument(),
                layers: [createImage('asset-of-somebody-else', { width: 10, height: 10 })],
            }),
        })
        expect(stolen.status).toBe(400)
        expect(await stolen.json()).toMatchObject({
            error: { code: 'image_design_media_missing' },
        })

        const design = (await (
            await call(`${root}/image-designs`, 'POST', {
                name: 'Mine',
                document: poster('Mine'),
            })
        ).json()) as Design
        expect((await call(`${other}/image-designs/${design.id}`)).status).toBe(404)

        // Every account of this fixture begins as an administrator: this one is left with nothing.
        const someone = await person('someone')
        const demoted = await call(`/api/access/members/${someone.id}`, 'PATCH', { role: 'member' })
        expect(demoted.status).toBe(200)
        await database.sql
            .statement("update member set role = 'member' where user_id = ?")
            .run(someone.id)
        const answers = async () => {
            const at = `${root}/image-designs/${design.id}`
            return [
                (await someone.call(`${root}/image-designs`)).status,
                (await someone.call(at)).status,
                (await someone.call(at, 'PATCH', { name: 'Theirs', revision: 1 })).status,
                (await someone.call(at, 'DELETE')).status,
            ]
        }
        for (const status of await answers()) expect([403, 404]).toContain(status)
        await access.grantProjectUserAccess({
            projectId: root.split('/').at(-1)!,
            userId: someone.id,
            role: 'viewer',
        })
        expect(await answers()).toEqual([200, 200, 403, 403])
        expect(await (await call(`${root}/image-designs/${design.id}`)).json()).toMatchObject({
            design: { name: 'Mine', revision: 1 },
        })
    })
})
