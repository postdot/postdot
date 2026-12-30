import { describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { readZipEntries } from '@postdot/core'
import { createAccessStore, createProjectArchiveStore, createProjectSourceStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { assistantKeyCapabilities } from '../assistant/assistant-tools'
import { writeProjectArchive } from '../exports/project-archive'
import { canApiKeyAccessRequest, permissionsForCapabilities } from '../projects/api-key-permissions'
import { createPublisherRuntime } from '../publishers/runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

async function setup() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const store = createProjectSourceStore(database)
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'source-routes-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: true,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'source-routes',
    })
    let nudged = 0
    const app = createApp({
        database,
        access,
        auth,
        publisher,
        manualStore: { now: () => now },
        sourceOwnOrigins: ['https://postdot.local'],
        sourceResolveHostname: async hostname => {
            if (hostname === 'internal.example')
                return [{ address: '10.0.0.8', family: 4 as const }]
            return [{ address: '93.184.216.34', family: 4 as const }]
        },
        onSourceChanged: () => {
            nudged += 1
        },
    })

    async function signUp(name: string, email: string) {
        const res = await app.handle(
            new Request(`${origin}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin },
                body: JSON.stringify({ name, email, password: 'Password1234!' }),
            })
        )
        const setCookie = res.headers.get('set-cookie') ?? ''
        const cookie = setCookie.split(';')[0] ?? ''
        const data = (await res.json()) as { user: { id: string } }
        return { cookie, userId: data.user.id }
    }

    const call = (method: string, path: string, cookie: string, body?: unknown) =>
        app.handle(
            new Request(`${origin}${path}`, {
                method,
                headers: {
                    cookie,
                    origin,
                    ...(body === undefined ? {} : { 'content-type': 'application/json' }),
                },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )

    const editor = await signUp('Editor', 'editor@example.com')
    const viewer = await signUp('Viewer', 'viewer@example.com')
    const other = await signUp('Other', 'other@example.com')

    const p1Res = await call('POST', '/api/projects', editor.cookie, {
        name: 'Park',
        timeZone: 'UTC',
    })
    const p1 = ((await p1Res.json()) as { project: { id: string } }).project

    await access.grantProjectUserAccess({
        projectId: p1.id,
        userId: viewer.userId,
        role: 'viewer',
    })

    return {
        database,
        access,
        store,
        p1,
        editor,
        viewer,
        other,
        call,
        getNudged: () => nudged,
    }
}

describe('project source routes', () => {
    test('enforces editor/viewer permissions, project isolation, egress policy, access withdrawal, and export', async () => {
        const ctx = await setup()
        try {
            // Viewer cannot add a source (403).
            const viewerAdd = await ctx.call(
                'POST',
                `/api/projects/${ctx.p1.id}/sources`,
                ctx.viewer.cookie,
                { kind: 'note', name: 'Rules', text: 'Bikes allowed' }
            )
            expect(viewerAdd.status).toBe(403)

            // Editor cannot add an internal network address (400).
            const badAdd = await ctx.call(
                'POST',
                `/api/projects/${ctx.p1.id}/sources`,
                ctx.editor.cookie,
                { kind: 'site', address: 'https://internal.example' }
            )
            expect(badAdd.status).toBe(400)

            // Editor adds a site and a note.
            const addSite = await ctx.call(
                'POST',
                `/api/projects/${ctx.p1.id}/sources`,
                ctx.editor.cookie,
                { kind: 'site', name: 'Park website', address: 'https://park.example' }
            )
            expect(addSite.status).toBe(201)
            const siteJson = (await addSite.json()) as { source: { id: string; state: string } }
            expect(siteJson.source.state).toBe('reading')
            expect(ctx.getNudged()).toBe(1)

            const addNote = await ctx.call(
                'POST',
                `/api/projects/${ctx.p1.id}/sources`,
                ctx.editor.cookie,
                {
                    kind: 'note',
                    name: 'FAQ note',
                    text: 'Child bicycles are welcome on green paths.',
                }
            )
            expect(addNote.status).toBe(201)
            const noteJson = (await addNote.json()) as { source: { id: string; state: string } }
            expect(noteJson.source.state).toBe('ready')

            // Viewer can list and inspect sources.
            const listRes = await ctx.call(
                'GET',
                `/api/projects/${ctx.p1.id}/sources`,
                ctx.viewer.cookie
            )
            expect(listRes.status).toBe(200)
            const listJson = (await listRes.json()) as {
                sources: { id: string }[]
                canManage: boolean
            }
            expect(listJson.sources).toHaveLength(2)
            expect(listJson.canManage).toBe(false)

            // Other project's user cannot see p1's sources (404).
            const crossRes = await ctx.call(
                'GET',
                `/api/projects/${ctx.p1.id}/sources`,
                ctx.other.cookie
            )
            expect(crossRes.status).toBe(404)

            // Rename and refresh work for editor.
            const renameRes = await ctx.call(
                'PATCH',
                `/api/projects/${ctx.p1.id}/sources/${siteJson.source.id}`,
                ctx.editor.cookie,
                { name: 'Official park site' }
            )
            expect(renameRes.status).toBe(200)
            expect(((await renameRes.json()) as { source: { name: string } }).source.name).toBe(
                'Official park site'
            )

            const refreshRes = await ctx.call(
                'POST',
                `/api/projects/${ctx.p1.id}/sources/${siteJson.source.id}/refresh`,
                ctx.editor.cookie
            )
            expect(refreshRes.status).toBe(202)
            expect(ctx.getNudged()).toBe(2)

            // Withdrawing viewer's membership revokes access immediately (404).
            await ctx.access.removeProjectUserAccess(ctx.p1.id, ctx.viewer.userId)
            const afterRevoke = await ctx.call(
                'GET',
                `/api/projects/${ctx.p1.id}/sources`,
                ctx.viewer.cookie
            )
            expect(afterRevoke.status).toBe(404)

            // Project export includes the list of sources, NOT the reading copies.
            const archiveStore = createProjectArchiveStore(ctx.database)
            const chunks: Uint8Array[] = []
            const { manifest } = await writeProjectArchive({
                projectId: ctx.p1.id,
                store: archiveStore,
                media: {
                    storeId: 'test',
                    maxObjectBytes: 1024,
                    async put() {
                        return { key: '', size: 0, sha256: '', lastModified: new Date(0) }
                    },
                    async stat() {
                        return null
                    },
                    async open() {
                        return null
                    },
                    async delete() {
                        return
                    },
                },
                mediaObjects: [],
                write: chunk => {
                    chunks.push(chunk.slice())
                },
                now: () => 10_000,
                generator: 'test',
            })
            expect(manifest.counts.sources).toBe(2)
            const entries = await readZipEntries(chunks)
            const sourcesEntry = entries.find(e => e.name === 'collections/sources.json')
            expect(sourcesEntry).toBeDefined()
            const exportedText = new TextDecoder().decode(sourcesEntry!.bytes)
            expect(exportedText).toContain('Official park site')
            expect(exportedText).not.toContain('Child bicycles are welcome')

            // Delete removes source and its reading copies.
            const delRes = await ctx.call(
                'DELETE',
                `/api/projects/${ctx.p1.id}/sources/${noteJson.source.id}`,
                ctx.editor.cookie
            )
            expect(delRes.status).toBe(200)
            expect(await ctx.store.search(ctx.p1.id, 'child bicycles')).toHaveLength(0)
        } finally {
            await closeTestDatabase(ctx.database)
        }
    })

    test('tells what an address is, refuses it twice, and takes back what was just removed', async () => {
        const ctx = await setup()
        try {
            const at = `/api/projects/${ctx.p1.id}/sources`
            const add = async (address: string) => {
                const response = await ctx.call('POST', at, ctx.editor.cookie, { address })
                return { status: response.status, body: await response.json() }
            }
            expect(await add('github.com/park/rules')).toMatchObject({
                status: 201,
                body: { source: { kind: 'repository', name: 'park/rules', ours: false } },
            })
            expect(await add('park.example/rules')).toMatchObject({
                status: 201,
                body: { source: { kind: 'page', address: 'https://park.example/rules' } },
            })
            const site = await add('park.example')
            expect(site).toMatchObject({ status: 201, body: { source: { kind: 'site' } } })
            expect(await add('https://park.example/')).toMatchObject({
                status: 409,
                body: { error: { code: 'source_exists' } },
            })

            const file = (name: string, text: string) =>
                ctx.call('POST', at, ctx.editor.cookie, {
                    file: { name, base64: Buffer.from(text).toString('base64') },
                })
            const sent = await file('rules.md', '# Rules\nTandems are welcome.')
            expect(sent.status).toBe(201)
            expect(await sent.json()).toMatchObject({
                source: { kind: 'file', name: 'rules.md', state: 'ready', documentCount: 1 },
            })
            expect(await ctx.store.search(ctx.p1.id, 'tandems')).toHaveLength(1)
            expect((await file('photo.md', 'a\0b')).status).toBe(400)

            const one = `${at}/${(site.body as { source: { id: string } }).source.id}`
            const removed = await ctx.call('DELETE', one, ctx.editor.cookie)
            expect(removed.status).toBe(200)
            expect((await ctx.call('GET', one, ctx.editor.cookie)).status).toBe(404)
            expect((await ctx.call('POST', `${one}/restore`, ctx.viewer.cookie)).status).toBe(403)
            expect((await ctx.call('POST', `${one}/restore`, ctx.editor.cookie)).status).toBe(200)
            expect((await ctx.call('GET', one, ctx.editor.cookie)).status).toBe(200)
        } finally {
            await closeTestDatabase(ctx.database)
        }
    })

    test('lets a person say that a source is theirs, and nobody else', async () => {
        const ctx = await setup()
        try {
            const at = `/api/projects/${ctx.p1.id}/sources`
            const added = (await (
                await ctx.call('POST', at, ctx.editor.cookie, { address: 'park.example' })
            ).json()) as { source: { id: string } }
            const one = `${at}/${added.source.id}`
            const say = (cookie: string, ours: boolean) =>
                ctx.call('PUT', `${one}/ours`, cookie, { ours })
            const ours = async () =>
                (
                    (await (await ctx.call('GET', one, ctx.editor.cookie)).json()) as {
                        source: { ours: boolean }
                    }
                ).source.ours

            expect(await ours()).toBe(false)
            expect((await say(ctx.viewer.cookie, true)).status).toBe(403)
            expect((await say(ctx.other.cookie, true)).status).toBe(404)
            expect((await say(ctx.editor.cookie, true)).status).toBe(200)
            expect(await ours()).toBe(true)

            await ctx.call('PATCH', one, ctx.editor.cookie, { name: 'Our site' })
            expect(await ours()).toBe(true)
            await ctx.call('PATCH', one, ctx.editor.cookie, { address: 'other.example' })
            expect(await ours()).toBe(false)

            // The key of the Assistant and of the bots manages projects, and stops there.
            const permissions = permissionsForCapabilities([...assistantKeyCapabilities])
            expect(canApiKeyAccessRequest('PATCH', one, permissions)).toBe(true)
            expect(canApiKeyAccessRequest('PUT', `${one}/ours`, permissions)).toBe(false)
            expect(
                canApiKeyAccessRequest(
                    'PUT',
                    `${one}/ours`,
                    permissionsForCapabilities(['project:manage', 'automation:write'])
                )
            ).toBe(true)
        } finally {
            await closeTestDatabase(ctx.database)
        }
    })
})
