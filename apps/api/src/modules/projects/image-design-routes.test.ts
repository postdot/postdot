import { expect, test } from 'bun:test'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createImageDesignStore,
    createMediaAssetStore,
    type DatabaseHandle,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'
import { createDesignRenderer } from '@postdot/design-renderer'
import { createBlankDocument, createImage, createText } from '@postdot/image-model'
import { createLocalMediaStore } from '@postdot/media'

import { createApp } from '../../app'
import { designRendererCommand } from '../../design-renderer'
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

async function setup(
    options: (database: DatabaseHandle) => Partial<Parameters<typeof createApp>[0]> = () => ({})
) {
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
        ...options(database),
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
        const send = (path: string, body: Uint8Array) =>
            app.handle(
                new Request(origin + path, {
                    method: 'POST',
                    headers: { origin, 'content-type': 'application/octet-stream', cookie },
                    body: new Blob([body as Uint8Array<ArrayBuffer>]),
                })
            )
        const signup = await call('/api/auth/sign-up/email', 'POST', {
            name,
            email: `${name}@postdot.local`,
            password: 'image-design-password-123',
        })
        expect(signup.status).toBe(200)
        cookie = signup.headers.get('set-cookie')!.split(';', 1)[0]!
        return { call, send, id: ((await signup.json()) as { user: { id: string } }).user.id }
    }
    const { call, send } = await person('designer')
    const project = async (name: string) =>
        (
            (await (await call('/api/projects', 'POST', { name })).json()) as {
                project: { id: string }
            }
        ).project.id
    const projectId = await project('Designs')
    const root = `/api/projects/${projectId}`
    const other = `/api/projects/${await project('Elsewhere')}`
    return { call, send, person, root, other, access, database, projectId }
}

const poster = (text: string) =>
    JSON.stringify({ ...createBlankDocument(), layers: [createText({ text })] })

test('a design is kept, opened, saved again and deleted', async () => {
    await fixture(async ({ call, root, database, projectId }) => {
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
        // A render of revision one finishes after the second save.
        await createImageDesignStore(database).setPreview(
            projectId,
            design.id,
            pixel,
            design.revision
        )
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

test('an agent composes a design, sees it, corrects it and exports it', async () => {
    const rootDirectory = await mkdtemp(join(tmpdir(), 'postdot-designs-'))
    const designRenderer = createDesignRenderer({ command: designRendererCommand(undefined)! })
    const { call, send, root, other, database } = await setup(handle => ({
        designRenderer,
        media: createMediaAssetStore(
            handle,
            createLocalMediaStore({ storeId: 'local', rootDirectory, maxObjectBytes: 5_000_000 })
        ),
    }))
    try {
        const composed = await call(`${root}/image-designs/compose`, 'POST', {
            name: 'Tide poster',
            changes: [
                { do: 'page', width: 1200, height: 600, color: '#0b3d3a' },
                {
                    do: 'add',
                    layer: { kind: 'text', text: 'Low tide', fontSize: 90, color: '#ffffff' },
                    place: { x: 'center', y: 'middle' },
                },
            ],
        })
        expect(composed.status).toBe(201)
        const { design, added, layers } = (await composed.json()) as {
            design: Design
            added: string[]
            layers: { id: string; x: number; width: number }[]
        }
        // Centered on what the text really measures.
        const [text] = layers
        expect(text!.id).toBe(added[0]!)
        expect(text!.width).toBeGreaterThan(250)
        expect(Math.abs(text!.x + text!.width / 2 - 600)).toBeLessThan(2)

        const seen = await call(`${root}/image-designs/${design.id}/picture`)
        expect(seen.headers.get('content-type')).toBe('image/png')
        const small = new DataView(await seen.arrayBuffer())
        expect([small.getUint32(16), small.getUint32(20)]).toEqual([512, 256])
        // The library shows it although no browser drew it.
        const preview = await call(`${root}/image-designs/${design.id}/preview`)
        expect(preview.headers.get('content-type')).toBe('image/webp')

        const wrong = await call(`${root}/image-designs/${design.id}/changes`, 'POST', {
            revision: 1,
            changes: [{ do: 'set', id: text!.id, layer: { color: 'yellow' } }],
        })
        expect(wrong.status).toBe(400)
        expect(((await wrong.json()) as { error: { message: string } }).error.message).toContain(
            'color cannot be "yellow"'
        )
        const right = await call(`${root}/image-designs/${design.id}/changes`, 'POST', {
            revision: 1,
            changes: [{ do: 'set', id: text!.id, layer: { color: '#ffd60a', text: 'High tide' } }],
        })
        expect(await right.json()).toMatchObject({ design: { revision: 2 } })

        // A path is written by its points, and says what is wrong with them.
        const drawn = async (points: unknown) =>
            call(`${root}/image-designs/compose`, 'POST', {
                name: 'Wave',
                changes: [
                    {
                        do: 'add',
                        layer: { kind: 'path', points, stroke: '#0b3d3a', cap: 'butt' },
                    },
                ],
            })
        const wave = await drawn([
            { x: 100, y: 200, out: { x: 0, y: -100 } },
            { x: 300, y: 200, in: { x: 0, y: -100 } },
        ])
        expect(await wave.json()).toMatchObject({
            layers: [{ kind: 'path', x: 100, y: 125, width: 200, height: 75 }],
        })
        expect((await drawn([{ x: 100, y: 200 }])).status).toBe(400)
        expect((await drawn([{ x: 100, y: 'low' }])).status).toBe(422)

        const undone = await call(`${root}/image-designs/${design.id}/undo`, 'POST', {
            revision: 2,
        })
        expect(await undone.json()).toMatchObject({ revision: 3, hasPrevious: true })
        const documentOf = async (id: string) =>
            ((await (await call(`${root}/image-designs/${id}`)).json()) as { document: string })
                .document
        expect(await documentOf(design.id)).toContain('Low tide')

        const copy = await call(`${root}/image-designs/compose`, 'POST', {
            name: 'From the first',
            from: design.id,
            changes: [{ do: 'set', id: text!.id, layer: { text: 'Neap tide' } }],
        })
        const copied = (await copy.json()) as { design: Design & { hasPrevious: boolean } }
        expect(copied.design).toMatchObject({ revision: 1, hasPrevious: false })
        expect(await documentOf(copied.design.id)).toContain('Neap tide')
        expect(await documentOf(design.id)).toContain('Low tide')
        expect(
            (await call(`${root}/image-designs/${copied.design.id}/undo`, 'POST', { revision: 1 }))
                .status
        ).toBe(409)

        const exported = await call(`${root}/image-designs/${design.id}/export`, 'POST', {
            format: 'jpeg',
        })
        expect(exported.status).toBe(201)
        const exportedBody = (await exported.json()) as { asset: { id: string } }
        expect(exportedBody).toMatchObject({
            asset: { originalFilename: 'Tide poster.jpg', state: 'ready' },
            representations: expect.arrayContaining([
                expect.objectContaining({ kind: 'original', width: 1200, height: 600 }),
            ]),
        })

        // As a drawing: whole, with its words as outlines, and never as a page of Studio.
        const svg = await call(`${root}/image-designs/${design.id}/picture?format=svg`)
        expect(svg.headers.get('content-security-policy')).toContain('sandbox')
        expect(svg.headers.get('content-disposition')).toContain('Tide poster.svg')
        const drawing = await svg.text()
        expect(drawing).toContain('width="1200"')
        expect(drawing).not.toContain('<text')

        // Elsewhere: the file brings its picture along, under a new id.
        const { asset } = exportedBody
        await call(`${root}/image-designs/${design.id}/changes`, 'POST', {
            revision: 3,
            changes: [{ do: 'add', layer: { kind: 'image', assetId: asset.id } }],
        })
        const file = await call(`${root}/image-designs/${design.id}/file`)
        expect(file.headers.get('content-disposition')).toContain('Tide poster.postdot')
        const carried = await file.bytes()
        const there = await send(`${other}/image-designs/file`, carried)
        expect(there.status).toBe(201)
        const opened = (await there.json()) as Design
        expect(opened).toMatchObject({ name: 'Tide poster', revision: 1 })
        const document = JSON.parse(
            (
                (await (await call(`${other}/image-designs/${opened.id}`)).json()) as {
                    document: string
                }
            ).document
        ) as { layers: { kind: string; assetId?: string }[] }
        const picture = document.layers.at(-1)!
        expect(picture.assetId).not.toBe(asset.id)
        expect((await call(`${other}/media/${picture.assetId}`)).status).toBe(200)

        // A damaged file, or something else, adds nothing.
        const middle = carried.length >> 1
        const damaged = carried.with(middle, carried[middle]! ^ 1)
        for (const wrong of [damaged, carried.slice(0, middle), new Uint8Array([1, 2, 3])])
            expect((await send(`${other}/image-designs/file`, wrong)).status).toBe(400)
        const kept = (await (await call(`${other}/image-designs`)).json()) as { designs: unknown[] }
        expect(kept.designs).toHaveLength(1)

        // An administrator spares the memory: what is drawn stops at once, changes go on.
        const settings = (await (await call('/api/settings/media')).json()) as object
        expect(settings).toMatchObject({ drawDesigns: true })
        await call('/api/settings/media', 'PUT', { ...settings, drawDesigns: false })
        expect((await call(`${root}/image-designs/${design.id}/picture`)).status).toBe(503)
        const changed = await call(`${root}/image-designs/${design.id}/changes`, 'POST', {
            revision: 4,
            changes: [{ do: 'page', color: '#ffffff' }],
        })
        expect(changed.status).toBe(200)

        // The last version still needs its picture for undo, including after a rename.
        const path = `${root}/image-designs/${design.id}`
        const removePicture = () => call(`${root}/media/${asset.id}`, 'DELETE')
        expect(
            (await call(path, 'PATCH', { revision: 5, document: poster('No photo') })).status
        ).toBe(200)
        expect((await call(path, 'PATCH', { revision: 6, name: 'New name' })).status).toBe(200)
        expect((await removePicture()).status).toBe(409)
        expect((await call(`${path}/undo`, 'POST', { revision: 7 })).status).toBe(200)
        expect(await documentOf(design.id)).toContain(asset.id)
        for (const revision of [8, 9])
            expect(
                (await call(path, 'PATCH', { revision, document: poster(String(revision)) })).status
            ).toBe(200)
        expect((await removePicture()).status).toBe(202)
    } finally {
        designRenderer.stop()
        await closeTestDatabase(database)
        await rm(rootDirectory, { recursive: true, force: true })
    }
}, 30_000)

test('without a renderer designs can still be changed, and say why they are not drawn', async () => {
    await fixture(async ({ call, root }) => {
        const composed = await call(`${root}/image-designs/compose`, 'POST', {
            name: 'Plain',
            changes: [{ do: 'add', layer: { kind: 'shape' }, place: { x: 'right', margin: 0 } }],
        })
        expect(composed.status).toBe(201)
        const { design } = (await composed.json()) as { design: Design }
        const seen = await call(`${root}/image-designs/${design.id}/picture`)
        expect(seen.status).toBe(503)
        expect(await seen.json()).toMatchObject({
            error: { code: 'image_design_renderer_unavailable' },
        })
    })
})
