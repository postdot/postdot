// cspell:words onepick mpim
import { describe, expect, test } from 'bun:test'

import { createAuth } from '@postdot/auth'
import { readZipEntries } from '@postdot/core'
import {
    createProjectServiceStore,
    createSecretCipher,
    createResourceLifecycleStore,
    createAccessStore,
    createProjectArchiveStore,
    createProjectSourceStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { assistantKeyCapabilities } from '../assistant/assistant-tools'
import { writeProjectArchive } from '../exports/project-archive'
import { canApiKeyAccessRequest, permissionsForCapabilities } from '../projects/api-key-permissions'
import { createPublisherRuntime } from '../publishers/runtime'
import { createGitHubService } from './github'
import { createDriveService } from './google-drive'
import { createNotionService } from './notion'
import { fakeNetwork, makePdf, makeTarGz } from './reader-fixture'
import { createSlackService } from './slack'
import { createSourceHttpClient } from './source-http'
import { createSourceRuntime } from './source-runtime'

const origin = 'http://localhost:3000'
const now = 1_800_000_000_000

async function setup(githubOptions: Parameters<typeof createGitHubService>[1] = {}) {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const store = createProjectSourceStore(database)
    const auth = createAuth(database, {
        baseURL: origin,
        secret: 'source-routes-secret-over-thirty-two-characters',
        access,
        allowAdditionalSignups: 'members',
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: origin,
        webOrigin: origin,
        publisherEncryptionKey: new Uint8Array(32).fill(7),
        publisherEncryptionKeyId: 'source-routes',
    })
    let nudged = 0
    const services = () =>
        createProjectServiceStore(
            database,
            createSecretCipher({
                domain: 'postdot.project-service',
                keyId: 'fixture',
                key: new Uint8Array(32).fill(5),
            })
        )
    const replica = () => createGitHubService(services(), githubOptions)
    const driveReplica = (apiOrigin = origin) =>
        createDriveService(services(), { ...githubOptions, apiOrigin, webOrigin: origin })
    const drive = driveReplica()
    const notionReplica = (apiOrigin = origin) =>
        createNotionService(services(), { ...githubOptions, apiOrigin, webOrigin: origin })
    const slack = createSlackService(services(), githubOptions)
    const notion = notionReplica()
    const github = replica()
    const app = createApp({
        github,
        drive,
        slack,
        notion,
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
        github,
        replica,
        drive,
        slack,
        notion,
        driveReplica,
        notionReplica,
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
            // A note is the source itself: its words travel with the project.
            expect(exportedText).toContain('Child bicycles are welcome')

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

describe('private GitHub sources', () => {
    test('keeps the device code personal, respects slow_down across restarts and rotates once across callers', async () => {
        let clock = now
        let polls = 0
        let renewals = 0
        let revoked = false
        const fakeAccess = 'ghu_' + crypto.randomUUID()
        const renewal = crypto.randomUUID()
        const device = crypto.randomUUID()
        const ctx = await setup({
            now: () => clock,
            fetcher: async (input, init) => {
                const url = new URL(String(input))
                const params = new URLSearchParams(String(init?.body))
                if (init?.redirect !== 'error' || params.has('client_secret'))
                    throw new Error('Unsafe request')
                if (url.pathname === '/login/device/code')
                    return Response.json({
                        device_code: device,
                        user_code: 'TEST-CODE',
                        verification_uri: 'https://github.com/login/device',
                        expires_in: 900,
                        interval: 5,
                    })
                if (url.pathname === '/login/oauth/access_token') {
                    if (params.get('refresh_token') === renewal) {
                        renewals++
                        if (renewals > 1) throw new Error('Duplicate renewal')
                        return Response.json({
                            access_token: fakeAccess + 'next',
                            refresh_token: crypto.randomUUID(),
                            expires_in: 3600,
                        })
                    }
                    if (params.get('device_code') !== device) throw new Error('Missing device')
                    polls++
                    if (polls === 1) return Response.json({ error: 'authorization_pending' })
                    if (polls === 2) return Response.json({ error: 'slow_down', interval: 12 })
                    return Response.json({
                        access_token: fakeAccess,
                        refresh_token: renewal,
                        expires_in: 3600,
                    })
                }
                if (url.origin !== 'https://api.github.com') throw new Error('Unexpected origin')
                if (url.pathname === '/user') return Response.json({ login: 'reader' })
                if (url.pathname === '/user/installations')
                    return Response.json({
                        installations: [{ permissions: { contents: 'read', issues: 'read' } }],
                    })
                if (
                    url.pathname === '/user/repos' &&
                    !revoked &&
                    new Headers(init?.headers).get('authorization') ===
                        'Bearer ' + fakeAccess + 'next'
                )
                    return Response.json([{ full_name: 'team/notes', private: true }])
                return Response.json({}, { status: 401 })
            },
        })
        try {
            const project = ctx.p1.id
            const root = '/api/projects/' + project + '/services/github'
            const call = async (
                method: string,
                path: string,
                body?: unknown,
                cookie = ctx.editor.cookie
            ) => {
                const response = await ctx.call(method, path, cookie, body)
                const text = await response.text()
                expect([fakeAccess, renewal, device].some(secret => text.includes(secret))).toBe(
                    false
                )
                return {
                    status: response.status,
                    data: JSON.parse(text) as Record<string, unknown>,
                }
            }
            await ctx.database.sql
                .statement(`update "user" set role='user' where id=?1`)
                .run(ctx.viewer.userId)
            await ctx.access.updateInstanceMembership({
                actorUserId: ctx.editor.userId,
                userId: ctx.viewer.userId,
                role: 'member',
            })
            expect(
                (
                    await call(
                        'PUT',
                        '/api/settings/github',
                        { clientId: 'Iv1.test' },
                        ctx.viewer.cookie
                    )
                ).status
            ).toBe(403)
            expect(
                (await call('PUT', '/api/settings/github', { clientId: 'Iv1.test' })).status
            ).toBe(200)
            const started = await call('POST', root + '/device', { shareWithProject: true })
            expect(started.status).toBe(200)
            expect(started.data.userCode).toBe('TEST-CODE')
            const id = String(started.data.flowId)
            const path = root + '/device/' + id
            await ctx.access.grantProjectUserAccess({
                projectId: project,
                userId: ctx.other.userId,
                role: 'editor',
            })
            expect((await call('POST', path, { cancel: false }, ctx.other.cookie)).status).toBe(404)
            expect((await call('GET', root, undefined, ctx.other.cookie)).data.connections).toEqual(
                []
            )
            const poll = () =>
                ctx.replica().poll(project, ctx.editor.userId, id, false, async () => true)
            clock += 5000
            expect((await poll()).state).toBe('pending')
            clock += 5000
            expect(await poll()).toMatchObject({ state: 'slow_down', nextPollAt: clock + 12000 })
            clock += 11000
            expect((await poll()).state).toBe('pending')
            clock += 1000
            expect((await call('POST', path, { cancel: false })).data).toMatchObject({
                state: 'done',
                connectionId: id,
            })
            expect((await call('GET', root)).data.connections).toMatchObject([
                { account: 'reader', state: 'active' },
            ])
            clock += 3600000
            const results = await Promise.all(
                [ctx.github, ctx.replica()].map(server => server.repositories(project, id, 1))
            )
            expect(results.every(page => page.repositories[0]?.name === 'team/notes')).toBe(true)
            expect(renewals).toBe(1)
            revoked = true
            for (const server of [ctx.github, ctx.replica()])
                await expect(server.repositories(project, id, 1)).rejects.toMatchObject({
                    code: 'reconnect',
                })
            expect((await call('GET', root)).data.connections).toMatchObject([
                { state: 'reconnect' },
            ])
        } finally {
            await closeTestDatabase(ctx.database)
        }
    })
    test('device refusals stop the flow while transient renewal failures back off across replicas', async () => {
        let clock = now
        let mode = 'refused'
        let attempts = 0
        const ctx = await setup({
            now: () => clock,
            fetcher: async (input, init) => {
                const url = new URL(String(input))
                if (url.pathname === '/login/device/code')
                    return Response.json({
                        device_code: crypto.randomUUID(),
                        user_code: 'TEST-CODE',
                        verification_uri: 'https://github.com/login/device',
                        expires_in: 60,
                        interval: 5,
                    })
                if (url.pathname === '/user') return Response.json({ login: 'reader' })
                if (url.pathname === '/user/installations')
                    return Response.json({
                        installations: [
                            { permissions: { contents: mode === 'excess' ? 'write' : 'read' } },
                        ],
                    })
                if (String(init?.body).includes('refresh_token')) {
                    attempts++
                    if (attempts === 1) throw new Error('Lost answer')
                    if (attempts === 2) return Response.json({}, { status: 503 })
                    if (attempts === 3) return Response.json({}, { status: 429 })
                    if (attempts === 5)
                        return Response.json({ error: 'bad_refresh_token' }, { status: 400 })
                }
                return Response.json(
                    mode === 'refused'
                        ? { error: 'access_denied' }
                        : {
                              access_token: 'ghu_' + crypto.randomUUID(),
                              refresh_token: crypto.randomUUID(),
                              expires_in: 120,
                          }
                )
            },
        })
        try {
            const service = ctx.github
            const project = ctx.p1.id
            await service.configure('Iv1.test')
            async function run(state: string) {
                mode = state
                const { flowId } = await service.start(project, ctx.editor.userId)
                clock += state === 'expired' ? 61000 : 5000
                return service.poll(
                    project,
                    ctx.editor.userId,
                    flowId,
                    state === 'cancelled',
                    async () => true
                )
            }
            for (const state of ['refused', 'expired', 'cancelled'] as const)
                expect((await run(state)).state).toBe(state)
            await expect(run('excess')).rejects.toMatchObject({ code: 'excess_permissions' })
            expect(await service.list(project)).toEqual([])
            const { connectionId } = await run('renew')
            clock += 120000
            for (const [index, delay] of [30000, 60000, 120000].entries()) {
                await expect(
                    ctx.replica().repositories(project, connectionId!, 1)
                ).rejects.toMatchObject({ code: 'unavailable' })
                expect((await service.list(project))[0]?.state).toBe('active')
                clock += delay - 1
                await ctx.replica().maintain()
                expect(attempts).toBe(index + 1)
                clock++
            }
            await ctx.replica().maintain()
            expect((await service.list(project))[0]).toMatchObject({
                state: 'active',
                expiresAt: clock + 120000,
            })
            clock += 120000
            await service.maintain()
            expect((await service.list(project))[0]?.state).toBe('reconnect')
            await ctx.replica().maintain()
            expect(attempts).toBe(5)
        } finally {
            await closeTestDatabase(ctx.database)
        }
    })
    test('listing and reconnecting proceed during a download, and a late 401 cannot revoke its replacement', async () => {
        let clock = now
        const old = 'github_pat_' + crypto.randomUUID().replaceAll('-', '')
        const start = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const ctx = await setup({
            fetcher: async (input, init) => {
                const url = new URL(String(input))
                const prior = new Headers(init?.headers).get('authorization') === 'Bearer ' + old
                if (url.pathname === '/user')
                    return Response.json({ login: prior ? 'first' : 'second' })
                if (url.pathname === '/user/repos')
                    return Response.json([{ full_name: 'team/one', private: true }])
                if (url.pathname === '/login/device/code')
                    return Response.json({
                        device_code: crypto.randomUUID(),
                        user_code: 'TEST-CODE',
                        verification_uri: 'https://github.com/login/device',
                        expires_in: 900,
                        interval: 5,
                    })
                if (url.pathname === '/user/installations')
                    return Response.json({ installations: [] })
                return Response.json({ access_token: 'ghu_' + crypto.randomUUID() })
            },
            now: () => clock,
        })
        try {
            const project = ctx.p1.id
            const user = ctx.editor.userId
            const id = await ctx.github.token(project, user, old, async () => true)
            const http = createSourceHttpClient({
                ownOrigins: [],
                network: fakeNetwork(async (_url, headers) => {
                    if (headers.authorization === 'Bearer ' + old) {
                        start.resolve()
                        await release.promise
                        return { status: 401 }
                    }
                    return { status: 200 }
                }),
            })
            const reading = ctx.github.read(project, id, http, client =>
                client.request('https://api.github.com/repos/team/one/tarball', { mode: 'archive' })
            )
            await start.promise
            expect((await ctx.replica().repositories(project, id, 1)).repositories[0]?.name).toBe(
                'team/one'
            )
            await ctx.github.configure('Iv1.test')
            const { flowId } = await ctx.github.start(project, user, id)
            clock += 5000
            expect(
                await ctx.replica().poll(project, user, flowId, false, async () => true)
            ).toEqual({ state: 'done', connectionId: id })
            release.resolve()
            expect((await reading).status).toBe(200)
            expect(await ctx.github.list(project)).toMatchObject([
                { id, account: 'second', state: 'active' },
            ])
        } finally {
            release.resolve()
            await closeTestDatabase(ctx.database)
        }
    })
    test('a pasted token stays out of responses and redirects, a private repository is searchable only until disconnection', async () => {
        const token = 'github_pat_' + crypto.randomUUID().replaceAll('-', '')
        const ctx = await setup({
            fetcher: async (input, init) => {
                if (new Headers(init?.headers).get('authorization') !== 'Bearer ' + token)
                    throw new Error('Missing access')
                return Response.json(
                    String(input).endsWith('/user')
                        ? { login: 'reader' }
                        : { full_name: new URL(String(input)).pathname.slice('/repos/'.length) }
                )
            },
        })
        try {
            const project = ctx.p1.id
            const root = '/api/projects/' + project + '/services/github'
            const body = { shareWithProject: true, token }
            const request = async (
                method: string,
                url: string,
                data?: unknown,
                cookie = ctx.editor.cookie
            ) => {
                const response = await ctx.call(method, url, cookie, data)
                const raw = await response.text()
                expect(raw.includes(token)).toBe(false)
                return { status: response.status, data: JSON.parse(raw) as Record<string, unknown> }
            }
            expect((await request('POST', root + '/token', body, ctx.viewer.cookie)).status).toBe(
                403
            )
            expect(
                (await request('POST', root + '/token', { token })).status
            ).toBeGreaterThanOrEqual(400)
            const added = await request('POST', root + '/token', body)
            expect(added.status).toBe(200)
            const id = String(added.data.connectionId)
            const path = root + '/' + id
            const manage = permissionsForCapabilities(['project:manage'])
            const view = permissionsForCapabilities(['project:read'])
            expect(canApiKeyAccessRequest('POST', root + '/token', manage)).toBe(false)
            expect(canApiKeyAccessRequest('POST', root + '/device', manage)).toBe(false)
            expect(canApiKeyAccessRequest('GET', path + '/repositories', view)).toBe(false)
            expect(canApiKeyAccessRequest('POST', path + '/sources', manage)).toBe(true)
            expect(canApiKeyAccessRequest('DELETE', path, view)).toBe(false)
            const other = await ctx.call('POST', '/api/projects', ctx.editor.cookie, {
                name: 'Other',
                timeZone: 'UTC',
            })
            const second = ((await other.json()) as { project: { id: string } }).project.id
            expect((await request('DELETE', path.replace(project, second))).status).toBe(404)
            const source = await request('POST', path + '/sources', { repository: 'team/notes' })
            expect(source.status).toBe(200)
            const sourceId = String(source.data.sourceId)
            expect(
                (
                    await request(
                        'PUT',
                        '/api/projects/' + project + '/sources/' + sourceId + '/ours',
                        { ours: true }
                    )
                ).status
            ).toBe(200)
            const archive = makeTarGz([
                {
                    name: 'notes-main/README.md',
                    content:
                        'Northern garden opens next Tuesday and the new map shows every path through the park',
                },
            ])
            let escaped = false
            let narrowed = false
            let hostile = false
            let revoked = false
            const http = createSourceHttpClient({
                ownOrigins: [],
                network: fakeNetwork((url, headers) => {
                    if (
                        url.hostname === 'api.github.com' &&
                        headers.authorization === 'Bearer ' + token
                    ) {
                        if (revoked) return { status: 401 }
                        if (narrowed && url.pathname.startsWith('/repos/team/other/'))
                            return { status: 404 }
                        if (url.pathname.endsWith('/tarball'))
                            return {
                                status: 302,
                                headers: {
                                    location: hostile
                                        ? 'https://other.example/'
                                        : 'https://codeload.github.com/team/notes/archive',
                                },
                            }
                        return { status: 200, body: '[]' }
                    }
                    if (url.hostname !== 'codeload.github.com' || headers.authorization)
                        escaped = true
                    return { status: 200, body: archive }
                }),
            })
            const runtime = createSourceRuntime({
                http,
                store: ctx.store,
                github: ctx.github,
                now: () => now + 1000,
            })
            expect((await runtime.pollOnce()).updated).toBe(1)
            expect((await ctx.store.search(project, 'Northern')).length).toBe(1)
            expect(
                await ctx.store.containsPrivateText(
                    project,
                    'Northern garden opens next Tuesday and the new map shows every'
                )
            ).toBe(false)
            // It may look like a key, and it is nowhere in the repository.
            expect(await ctx.store.containsPrivateText(project, crypto.randomUUID())).toBe(false)
            expect(
                await ctx.store.containsPrivateText(
                    project,
                    'Northern garden opens NEXT Tuesday and the new map shows every path'
                )
            ).toBe(true)
            expect(
                await ctx.store.containsPrivateText(
                    second,
                    'Northern garden opens next Tuesday and the new map shows every path through the park'
                )
            ).toBe(false)
            hostile = true
            await ctx.store.requestRefresh(project, sourceId, now)
            expect((await runtime.pollOnce()).failed).toBe(1)
            expect(escaped).toBe(false)
            revoked = true
            await ctx.store.requestRefresh(project, sourceId, now)
            expect((await runtime.pollOnce()).failed).toBe(1)
            expect((await ctx.github.list(project))[0]?.state).toBe('reconnect')
            expect((await ctx.store.get(project, sourceId))?.nextRefreshAt).toBeNull()
            expect((await runtime.pollOnce()).claimed).toBe(0)
            expect(
                (
                    await request('POST', root.replace(project, second) + '/token', {
                        ...body,
                        connectionId: id,
                    })
                ).status
            ).toBe(404)
            const back = await request('POST', root + '/token', { ...body, connectionId: id })
            expect(back.data.connectionId).toBe(id)
            expect((await ctx.store.search(project, 'Northern')).length).toBe(1)
            revoked = false
            hostile = false
            expect((await runtime.pollOnce()).updated).toBe(1)
            expect((await ctx.store.get(project, sourceId))?.oursAt).not.toBeNull()
            const extra = await request('POST', path + '/sources', { repository: 'team/other' })
            expect(extra.status).toBe(200)
            expect((await runtime.pollOnce()).updated).toBe(1)
            narrowed = true
            expect(
                (await request('POST', root + '/token', { ...body, connectionId: id })).status
            ).toBe(200)
            expect(await runtime.pollOnce()).toMatchObject({ updated: 1, failed: 1 })
            expect((await ctx.store.get(project, String(extra.data.sourceId)))?.problem).toBe(
                'repository_missing'
            )
            expect((await ctx.store.get(project, sourceId))?.state).toBe('ready')
            expect((await ctx.github.list(project))[0]?.state).toBe('active')
            expect((await request('DELETE', path)).status).toBe(200)
            expect(await ctx.store.get(project, sourceId)).toBeNull()
            expect(await ctx.store.search(project, 'Northern')).toEqual([])
            expect(
                await ctx.store.containsPrivateText(
                    project,
                    'Northern garden opens next Tuesday and the new map shows every path through the park'
                )
            ).toBe(false)
            const replacement = await request('POST', root + '/token', body)
            const another = await request(
                'POST',
                root + '/' + String(replacement.data.connectionId) + '/sources',
                { repository: 'team/notes' }
            )
            expect(another.status).toBe(200)
            const lifecycle = createResourceLifecycleStore(ctx.database)
            const impact = await lifecycle.impact('project', project)
            await lifecycle.mutate({
                kind: 'project',
                id: project,
                action: 'archive',
                actorId: ctx.editor.userId,
                fingerprint: impact!.fingerprint,
                authorize: async () => true,
            })
            expect(await ctx.github.list(project)).toEqual([])
            expect(await ctx.store.list(project)).toEqual([])
        } finally {
            await closeTestDatabase(ctx.database)
        }
    })
})

describe('Notion project pages', () => {
    test('binds a single-use PKCE return to the initiating session, then copies only chosen pages and verified descendants', async () => {
        let clock = now
        let registrations = 0
        let renewals = 0
        let challenge = ''
        const page = crypto.randomUUID().replaceAll('-', '')
        const child = crypto.randomUUID().replaceAll('-', '')
        const unrelated = crypto.randomUUID().replaceAll('-', '')
        const access = crypto.randomUUID()
        const refresh = crypto.randomUUID()
        const callback = '/api/services/notion/callback'
        const words = 'A quiet garden in the north will open for the local community tomorrow'
        const ctx = await setup({
            now: () => clock,
            fetcher: async (input, init) => {
                const url = new URL(String(input))
                if (url.origin !== 'https://mcp.notion.com' || init?.redirect !== 'error')
                    throw new Error('Unexpected destination')
                if (url.pathname === '/register') {
                    const registration = JSON.parse(String(init.body)) as {
                        redirect_uris: string[]
                        token_endpoint_auth_method: string
                    }
                    if (
                        registration.redirect_uris.join() !== origin + callback ||
                        registration.token_endpoint_auth_method !== 'none'
                    )
                        throw new Error('Invalid registration')
                    registrations++
                    return Response.json({ client_id: 'client' })
                }
                if (url.pathname === '/token') {
                    const form = new URLSearchParams(String(init.body))
                    if (form.get('grant_type') === 'refresh_token') {
                        renewals++
                        if (renewals === 1) return new Response(null, { status: 503 })
                        if (renewals > 2)
                            return Response.json({ error: 'invalid_grant' }, { status: 400 })
                        if (form.get('refresh_token') !== refresh) throw new Error('Lost renewal')
                    } else {
                        const verifier = form.get('code_verifier')
                        if (
                            !verifier ||
                            new Bun.CryptoHasher('sha256').update(verifier).digest('base64url') !==
                                challenge ||
                            form.get('redirect_uri') !== origin + callback
                        )
                            throw new Error('Invalid verifier')
                    }
                    return Response.json({
                        access_token: access,
                        refresh_token: refresh,
                        expires_in: 3600,
                    })
                }
                if (
                    url.pathname !== '/mcp' ||
                    new Headers(init.headers).get('authorization') !== 'Bearer ' + access
                )
                    throw new Error('Missing authorization')
                const { params, method } = JSON.parse(String(init.body)) as {
                    method: string
                    params: { name: string; arguments: { id: string } }
                }
                if (
                    method !== 'tools/call' ||
                    !['notion-search', 'notion-fetch'].includes(params.name)
                )
                    throw new Error('Unexpected tool')
                const id = params.arguments.id
                const result =
                    params.name === 'notion-search'
                        ? {
                              results: [
                                  {
                                      id: page,
                                      title: 'Garden',
                                      type: 'page',
                                      highlight: access.slice(0, 4),
                                  },
                                  { id: unrelated, type: 'database' },
                              ],
                          }
                        : {
                              metadata: { type: 'page' },
                              title: 'Garden',
                              id,
                              text:
                                  id === page
                                      ? `<content>${words}\n<page url="{{https://www.notion.so/${child}}}">child</page>\n<page url="https://www.notion.so/${unrelated}">forged</page></content>`
                                      : `<ancestor-path><parent-page url="{{https://www.notion.so/${id === child ? page : unrelated}}}"/></ancestor-path><content>${id === child ? 'Horticulture' : 'Unrelated'}</content>`,
                          }
                return new Response(
                    'data: ' +
                        JSON.stringify({
                            id: 1,
                            jsonrpc: '2.0',
                            result: { content: [{ type: 'text', text: JSON.stringify(result) }] },
                        }) +
                        '\n\n',
                    { headers: { 'content-type': 'text/event-stream' } }
                )
            },
        })
        try {
            const project = ctx.p1.id
            const root = '/api/projects/' + project + '/services/notion'
            const user = ctx.editor.userId
            const request = async (
                method: string,
                path: string,
                body?: unknown,
                cookie = ctx.editor.cookie
            ) => {
                const response = await ctx.call(method, path, cookie, body)
                const text = await response.text()
                expect(
                    [access, refresh].some(
                        secret =>
                            text.includes(secret) ||
                            response.headers.get('location')?.includes(secret)
                    )
                ).toBe(false)
                return {
                    status: response.status,
                    data: text ? (JSON.parse(text) as Record<string, unknown>) : {},
                    location: response.headers.get('location'),
                }
            }
            const begin = async () => {
                const start = await request('POST', root + '/authorize', { shareWithProject: true })
                expect(start.status).toBe(200)
                const url = new URL(String(start.data.authorizationUrl))
                challenge = url.searchParams.get('code_challenge') ?? ''
                expect(url.searchParams.get('code_challenge_method')).toBe('S256')
                return callback + '?state=' + url.searchParams.get('state')
            }
            expect(ctx.notionReplica('http://lan.local').available).toBe(false)
            const expired = await begin()
            clock += 600001
            expect((await request('GET', expired + '&code=example')).location).toEndWith(
                '/sources?service=notion&refused=expired'
            )
            const denied = await begin()
            expect((await request('GET', denied + '&error=access_denied')).location).toEndWith(
                '/sources?service=notion&refused=refused'
            )
            const path = (await begin()) + '&code=example'
            expect(registrations).toBe(1)
            expect((await request('GET', path, undefined, ctx.other.cookie)).status).toBe(403)
            await expect(
                ctx
                    .notionReplica()
                    .finish(new URL(origin + path), user, 'different', async () => true)
            ).rejects.toMatchObject({ code: 'forbidden' })
            await expect(
                ctx.notion.finish(
                    new URL('https://elsewhere.test' + path),
                    user,
                    'different',
                    async () => true
                )
            ).rejects.toMatchObject({ code: 'forbidden' })
            const finished = await request('GET', path)
            expect(finished.status).toBe(303)
            const id = new URL(finished.location!).searchParams.get('connection')!
            expect((await request('GET', path)).status).toBe(409)
            const connection = root + '/' + id
            const services = root.slice(0, -'/notion'.length)
            expect((await request('GET', services)).data).toMatchObject({
                notion: { oauthAvailable: true },
                connections: [{ id, service: 'notion', method: 'oauth', state: 'active' }],
            })
            const manage = permissionsForCapabilities(['project:manage'])
            expect(
                canApiKeyAccessRequest(
                    'GET',
                    services,
                    permissionsForCapabilities(['project:read'])
                )
            ).toBe(true)
            expect(canApiKeyAccessRequest('DELETE', connection, manage)).toBe(true)
            expect(canApiKeyAccessRequest('POST', root + '/token', manage)).toBe(false)
            expect(canApiKeyAccessRequest('GET', connection + '/pages', manage)).toBe(false)
            expect(canApiKeyAccessRequest('POST', connection + '/sources', manage)).toBe(false)
            await ctx.access.grantProjectUserAccess({
                projectId: project,
                userId: ctx.other.userId,
                role: 'editor',
            })
            expect(
                (
                    await request(
                        'GET',
                        connection + '/pages?query=garden',
                        undefined,
                        ctx.other.cookie
                    )
                ).status
            ).toBe(403)
            expect((await request('GET', connection + '/pages?query=garden')).data.pages).toEqual([
                { id: page, title: 'Garden', address: 'https://www.notion.so/' + page },
            ])
            expect(await ctx.store.list(project)).toHaveLength(0)
            expect((await request('POST', connection + '/sources', { pageId: page })).status).toBe(
                200
            )
            const runtime = createSourceRuntime({
                store: ctx.store,
                notion: ctx.notion,
                http: createSourceHttpClient({ ownOrigins: [] }),
                now: () => clock,
            })
            expect((await runtime.pollOnce()).updated).toBe(1)
            expect(await ctx.store.search(project, 'Horticulture')).toMatchObject([
                { private: true },
            ])
            expect(await ctx.store.search(project, 'Unrelated')).toHaveLength(0)
            expect(await ctx.store.containsPrivateText(project, words)).toBe(true)
            clock += 3600001
            await ctx.notion.maintain()
            expect((await ctx.notion.list(project))[0]?.state).toBe('active')
            clock += 30001
            await Promise.all([ctx.notion.maintain(), ctx.notionReplica().maintain()])
            expect(renewals).toBe(2)
            clock += 3600001
            await ctx.notion.maintain()
            expect((await ctx.notion.list(project))[0]?.state).toBe('reconnect')
            expect((await request('DELETE', connection)).status).toBe(200)
            expect(await ctx.store.search(project, 'Horticulture')).toHaveLength(0)
        } finally {
            await closeTestDatabase(ctx.database)
        }
    })

    test('an internal integration reads paginated blocks, supports replacement, and never needs an OAuth registration', async () => {
        const token = 'ntn_' + crypto.randomUUID()
        const rootId = crypto.randomUUID().replaceAll('-', '')
        const child = crypto.randomUUID().replaceAll('-', '')
        let revoked = false
        const ctx = await setup({
            fetcher: async (input, init) => {
                const url = new URL(String(input))
                if (
                    url.origin !== 'https://api.notion.com' ||
                    init?.redirect !== 'error' ||
                    new Headers(init.headers).get('authorization') !== 'Bearer ' + token
                )
                    throw new Error('Unexpected request')
                if (revoked) return new Response(null, { status: 401 })
                if (url.pathname === '/v1/users/me')
                    return Response.json({ type: 'bot', name: 'Garden' })
                const page = {
                    object: 'page',
                    id: url.pathname.endsWith(child) ? child : rootId,
                    properties: { title: { type: 'title', title: [{ plain_text: 'Garden' }] } },
                }
                if (url.pathname === '/v1/search') return Response.json({ results: [page] })
                if (url.pathname.startsWith('/v1/pages/')) return Response.json(page)
                if (url.pathname.includes(child))
                    return Response.json({
                        results: [
                            {
                                type: 'paragraph',
                                paragraph: { rich_text: [{ plain_text: 'Seedlings' }] },
                            },
                        ],
                    })
                return Response.json(
                    url.searchParams.has('start_cursor')
                        ? { results: [{ type: 'child_page', id: child }] }
                        : { results: [], next_cursor: 'next' }
                )
            },
        })
        try {
            const project = ctx.p1.id
            const root = '/api/projects/' + project + '/services/notion'
            const connect = async (connectionId?: string) => {
                const response = await ctx.call('POST', root + '/token', ctx.editor.cookie, {
                    token,
                    connectionId,
                    shareWithProject: true,
                })
                expect(response.status).toBe(200)
                const result = await response.text()
                expect(result.includes(token)).toBe(false)
                return (JSON.parse(result) as { connectionId: string }).connectionId
            }
            const id = await connect()
            const path = root + '/' + id
            expect(
                (await ctx.notion.pages(project, id, ctx.editor.userId, 'Garden')).pages[0]?.id
            ).toBe(rootId)
            expect(
                (await ctx.call('POST', path + '/sources', ctx.editor.cookie, { pageId: rootId }))
                    .status
            ).toBe(200)
            const runtime = createSourceRuntime({
                store: ctx.store,
                notion: ctx.notion,
                http: createSourceHttpClient({ ownOrigins: [] }),
                now: () => now + 1000,
            })
            expect((await runtime.pollOnce()).updated).toBe(1)
            expect(await ctx.store.search(project, 'Seedlings')).toHaveLength(1)
            revoked = true
            await ctx.store.requestRefresh(project, (await ctx.store.list(project))[0]!.id, now)
            expect((await runtime.pollOnce()).failed).toBe(1)
            expect((await ctx.notion.list(project))[0]?.state).toBe('reconnect')
            revoked = false
            expect(await connect(id)).toBe(id)
            expect((await runtime.pollOnce()).updated).toBe(1)
            expect(await ctx.store.search(project, 'Seedlings')).toHaveLength(1)
        } finally {
            await closeTestDatabase(ctx.database)
        }
    })
})

test('Drive shares only selected files, renews offline access once and erases private copies on removal', async () => {
    let clock = now
    let challenge = ''
    let renewals = 0
    let missing = false
    const scope = 'https://www.googleapis.com/auth/drive.file'
    const clientSecret = crypto.randomUUID()
    const access = crypto.randomUUID()
    const refresh = crypto.randomUUID()
    const words =
        'The evening garden opens to local families with children this coming Friday afternoon'
    const callback = '/api/services/google-drive/callback'
    const types = new Map([
        ['doc', 'application/vnd.google-apps.document'],
        ['sheet', 'application/vnd.google-apps.spreadsheet'],
        ['slides', 'application/vnd.google-apps.presentation'],
        ['pdf', 'application/pdf'],
        ['text', 'text/plain'],
        ['big', 'application/pdf'],
        ['folder', 'application/vnd.google-apps.folder'],
    ])
    const ctx = await setup({
        now: () => clock,
        fetcher: async (input, init) => {
            const url = new URL(String(input))
            if (init?.redirect !== 'error') throw new Error('Redirects must be refused')
            if (url.href === 'https://oauth2.googleapis.com/token') {
                const form = new URLSearchParams(String(init.body))
                if (
                    form.get('client_secret') !== clientSecret ||
                    form.get('client_id') !== 'client'
                )
                    throw new Error('Wrong client')
                if (form.get('grant_type') === 'refresh_token') {
                    if (form.get('refresh_token') !== refresh) throw new Error('Lost renewal')
                    renewals++
                    if (renewals === 1) throw new Error(access)
                    if (renewals === 3)
                        return Response.json({ error: 'invalid_grant' }, { status: 400 })
                    return Response.json({ access_token: access, expires_in: 3600 })
                }
                if (
                    form.get('redirect_uri') !== origin + callback ||
                    new Bun.CryptoHasher('sha256')
                        .update(form.get('code_verifier') ?? '')
                        .digest('base64url') !== challenge
                )
                    throw new Error('Wrong return')
                return Response.json({
                    access_token: access,
                    refresh_token: refresh,
                    expires_in: 3600,
                    scope: form.get('code') === 'wide' ? scope + ' email' : scope,
                })
            }
            if (
                url.origin === 'https://sheets.googleapis.com' &&
                url.pathname === '/v4/spreadsheets/sheet' &&
                url.searchParams.get('fields')?.includes('formattedValue') &&
                new Headers(init.headers).get('authorization') === 'Bearer ' + access &&
                (init.method ?? 'GET') === 'GET'
            ) {
                const filler = Array.from({ length: 2_000 }, (_, i) => ({
                    values: [{ formattedValue: `mulch row ${i} about garden beds` }],
                }))
                return Response.json({
                    sheets: [
                        {
                            properties: { title: 'Beds' },
                            data: [
                                {
                                    rowData: [
                                        { values: [{ formattedValue: 'Bed\tWatering' }] },
                                        { values: [{ formattedValue: 'seed' }] },
                                        ...filler,
                                        { values: [{ formattedValue: 'PrimroseRows' }] },
                                    ],
                                },
                            ],
                        },
                        {
                            properties: { title: 'Beds' },
                            data: [{ rowData: [{ values: [{ formattedValue: 'orchid' }] }] }],
                        },
                    ],
                })
            }
            if (
                url.origin !== 'https://www.googleapis.com' ||
                !url.pathname.startsWith('/drive/v3/files/') ||
                new Headers(init.headers).get('authorization') !== 'Bearer ' + access ||
                (init.method ?? 'GET') !== 'GET'
            )
                throw new Error('Unexpected request')
            const id = url.pathname.split('/')[4]!
            if (missing && id === 'doc') return new Response(access, { status: 404 })
            if (url.searchParams.has('fields'))
                return Response.json({
                    id,
                    name: id,
                    mimeType: types.get(id) ?? 'text/plain',
                    ...(id === 'big' ? { size: String(60 * 1024 * 1024) } : {}),
                })
            if (url.searchParams.get('alt') === 'media')
                return new Response(id === 'pdf' ? makePdf() : 'Primrose')
            if (
                url.pathname.endsWith('/export') &&
                url.searchParams.get('mimeType') === 'text/plain'
            )
                return new Response(id === 'doc' ? words : 'Daffodil')
            throw new Error('Unexpected download')
        },
    })
    try {
        const project = ctx.p1.id
        const services = '/api/projects/' + project + '/services'
        const root = services + '/google-drive'
        const settings = '/api/settings/google-drive'
        const call = async (
            method: string,
            path: string,
            body?: unknown,
            cookie = ctx.editor.cookie
        ) => {
            const response = await ctx.call(method, path, cookie, body)
            const text = await response.text()
            const location = response.headers.get('location') ?? ''
            expect(
                [access, refresh, clientSecret].some(value => (text + location).includes(value))
            ).toBe(false)
            return {
                status: response.status,
                location,
                data: text ? (JSON.parse(text) as Record<string, unknown>) : {},
            }
        }
        await ctx.database.sql
            .statement(`update "user" set role='user' where id=?1`)
            .run(ctx.viewer.userId)
        await ctx.access.updateInstanceMembership({
            actorUserId: ctx.editor.userId,
            userId: ctx.viewer.userId,
            role: 'member',
        })
        const app = { clientId: 'client', clientSecret }
        expect((await call('PUT', settings, app, ctx.viewer.cookie)).status).toBe(403)
        expect((await call('PUT', settings, app)).data).toMatchObject({
            oauthAvailable: true,
            callbackUrl: origin + callback,
        })
        expect(await ctx.driveReplica('https://192.168.1.1').settings()).toMatchObject({
            addressAccepted: false,
            oauthAvailable: false,
        })
        expect(
            (await call('POST', root + '/authorize', { shareWithProject: true }, ctx.viewer.cookie))
                .status
        ).toBe(403)
        const start = async (connectionId?: string) => {
            const response = await call('POST', root + '/authorize', {
                shareWithProject: true,
                connectionId,
            })
            expect(response.status).toBe(200)
            const url = new URL(String(response.data.authorizationUrl))
            expect(url.origin).toBe('https://accounts.google.com')
            expect(Object.fromEntries(url.searchParams)).toMatchObject({
                trigger_onepick: 'true',
                prompt: 'consent',
                scope,
                access_type: 'offline',
                code_challenge_method: 'S256',
            })
            challenge = url.searchParams.get('code_challenge')!
            return (
                callback +
                '?state=' +
                url.searchParams.get('state') +
                '&picked_file_ids=' +
                [...types.keys()].join(',')
            )
        }
        expect((await call('GET', (await start()) + '&code=wide')).location).toEndWith(
            '/sources?service=google-drive&refused=excess_permissions'
        )
        const path = (await start()) + '&code=ok'
        expect((await call('GET', path, undefined, ctx.other.cookie)).status).toBe(403)
        const result = await call('GET', path)
        expect(result.status).toBe(303)
        const id = new URL(result.location).searchParams.get('connection')!
        expect((await call('GET', path)).status).toBe(409)
        const connection = root + '/' + id
        const manage = permissionsForCapabilities(['project:manage'])
        expect(canApiKeyAccessRequest('PUT', settings, manage)).toBe(false)
        expect(
            canApiKeyAccessRequest('PUT', settings, permissionsForCapabilities(['instance:admin']))
        ).toBe(true)
        expect(canApiKeyAccessRequest('POST', root + '/authorize', manage)).toBe(false)
        expect(canApiKeyAccessRequest('GET', connection + '/files', manage)).toBe(false)
        expect(canApiKeyAccessRequest('POST', connection + '/sources', manage)).toBe(false)
        expect(canApiKeyAccessRequest('DELETE', connection, manage)).toBe(true)
        expect((await call('GET', services)).data).toMatchObject({
            'google-drive': { oauthAvailable: true },
            connections: [{ id, service: 'google-drive', method: 'oauth', rights: scope }],
        })
        await ctx.access.grantProjectUserAccess({
            projectId: project,
            userId: ctx.other.userId,
            role: 'editor',
        })
        expect((await call('GET', connection + '/files', undefined, ctx.other.cookie)).status).toBe(
            403
        )
        expect((await call('GET', connection + '/files')).data.files).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ id: 'doc', title: 'doc' }),
                expect.objectContaining({ id: 'folder', title: 'folder', problem: 'unsupported' }),
                expect.objectContaining({
                    id: 'big',
                    problem: 'too_large',
                    size: 60 * 1024 * 1024,
                }),
            ])
        )
        // Chosen at Google means added on the return: every readable file is
        // already a source, the folder and the oversized file are not.
        const addedAddresses = (await ctx.store.list(project)).map(source => source.address)
        for (const fileId of ['doc', 'sheet', 'slides', 'pdf', 'text'])
            expect(addedAddresses).toContain(`https://drive.google.com/open?id=${fileId}`)
        expect(addedAddresses).not.toContain('https://drive.google.com/open?id=folder')
        expect(addedAddresses).not.toContain('https://drive.google.com/open?id=big')
        const add = (fileId: string) => call('POST', connection + '/sources', { fileId })
        expect((await add('unselected')).status).toBe(403)
        expect((await add('folder')).data).toMatchObject({ error: { code: 'unsupported' } })
        const bigAdd = await add('big')
        expect(bigAdd.status).toBe(413)
        expect(bigAdd.data).toMatchObject({ error: { code: 'too_large' } })
        for (const fileId of ['doc', 'sheet', 'slides', 'pdf', 'text'])
            expect((await add(fileId)).data).toMatchObject({ error: { code: 'source_exists' } })
        const runtime = createSourceRuntime({
            store: ctx.store,
            drive: ctx.drive,
            http: createSourceHttpClient({ ownOrigins: [] }),
            now: () => clock,
            batchSize: 10,
        })
        expect((await runtime.pollOnce()).updated).toBe(5)
        for (const word of ['garden', 'seed', 'orchid', 'Daffodil', 'Postdot', 'Primrose']) {
            const hits = await ctx.store.search(project, word)
            expect(hits.length).toBeGreaterThan(0)
            expect(hits.every(hit => hit.private === true)).toBe(true)
        }
        // The long sheet is read whole: its last row is found in a later part,
        // under its sheet name, with the header row repeated at the top.
        expect(await ctx.store.search(project, 'PrimroseRows')).toMatchObject([{ private: true }])
        const sheetSource = (await ctx.store.list(project)).find(source =>
            source.address?.endsWith('id=sheet')
        )
        const sheetDocs = await ctx.store.listDocuments(project, sheetSource!.id)
        expect(sheetDocs.length).toBeGreaterThanOrEqual(3)
        expect(sheetDocs.some(doc => doc.title.includes('Beds, rows'))).toBe(true)
        for (const doc of sheetDocs.filter(doc => doc.title.includes('Beds, rows')).slice(1)) {
            const copy = await ctx.store.readDocument(project, { documentId: doc.id })
            expect(copy?.text.startsWith('Bed\tWatering')).toBe(true)
        }
        expect(await ctx.store.containsPrivateText(project, words)).toBe(true)
        clock += 3600001
        await ctx.drive.maintain()
        expect((await ctx.drive.list(project))[0]?.state).toBe('active')
        clock += 30001
        await Promise.all([ctx.drive.maintain(), ctx.driveReplica().maintain()])
        expect(renewals).toBe(2)
        expect((await call('GET', connection + '/files')).data.files).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ id: 'doc', title: 'doc' }),
                expect.objectContaining({ id: 'folder', title: 'folder', problem: 'unsupported' }),
            ])
        )
        clock += 3600001
        await ctx.drive.maintain()
        expect((await ctx.drive.list(project))[0]?.state).toBe('reconnect')
        expect(
            new URL((await call('GET', (await start(id)) + '&code=ok')).location).searchParams.get(
                'connection'
            )
        ).toBe(id)
        // Removing one file and choosing another at Google brings nothing back
        // and adds nothing twice.
        const docSource = (await ctx.store.list(project)).find(source =>
            source.address?.endsWith('id=doc')
        )
        expect(docSource).toBeDefined()
        expect(
            (await call('DELETE', `/api/projects/${project}/sources/${docSource!.id}`)).status
        ).toBe(200)
        const again = await call('POST', root + '/authorize', {
            shareWithProject: true,
            connectionId: id,
        })
        expect(again.status).toBe(200)
        const againUrl = new URL(String(again.data.authorizationUrl))
        challenge = againUrl.searchParams.get('code_challenge')!
        const back = await call(
            'GET',
            callback +
                '?state=' +
                againUrl.searchParams.get('state') +
                '&picked_file_ids=sheet&code=ok'
        )
        expect(back.status).toBe(303)
        const afterAgain = (await ctx.store.list(project)).map(source => source.address)
        expect(afterAgain).not.toContain('https://drive.google.com/open?id=doc')
        expect(afterAgain.filter(address => address?.endsWith('id=sheet'))).toHaveLength(1)
        missing = true
        expect(await runtime.pollOnce()).toMatchObject({ updated: 4, failed: 0 })
        expect((await ctx.drive.list(project))[0]?.state).toBe('active')
        expect((await call('DELETE', connection)).status).toBe(200)
        expect(await ctx.store.search(project, 'Primrose')).toHaveLength(0)
        expect(
            (await call('PUT', settings, { clientId: null, clientSecret: null })).data
        ).toMatchObject({ oauthAvailable: false, clientId: null })
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('a pasted long file is kept whole in parts and one part can be read back', async () => {
    const ctx = await setup()
    try {
        const project = ctx.p1.id
        const paragraph =
            'The orchard opens to local families with children on Friday afternoon. '.repeat(12)
        const text = [
            ...Array.from({ length: 139 }, () => paragraph),
            `${paragraph} zephyrfinch`,
        ].join('\n\n')
        const added = await ctx.call(
            'POST',
            `/api/projects/${project}/sources`,
            ctx.editor.cookie,
            { file: { name: 'guide.txt', base64: Buffer.from(text).toString('base64') } }
        )
        expect(added.status).toBe(201)
        const { source } = (await added.json()) as {
            source: { id: string; state: string }
        }
        expect(source.state).toBe('ready')
        const detail = (await (
            await ctx.call(
                'GET',
                `/api/projects/${project}/sources/${source.id}`,
                ctx.editor.cookie
            )
        ).json()) as {
            documents: { id: string; charCount: number }[]
        }
        expect(detail.documents.length).toBeGreaterThanOrEqual(3)
        expect(detail.documents.every(doc => doc.charCount <= 40_000)).toBe(true)
        expect(await ctx.store.search(project, 'zephyrfinch')).toHaveLength(1)

        const last = detail.documents.at(-1)!
        const copy = await ctx.call(
            'GET',
            `/api/projects/${project}/sources/${source.id}/documents/${last.id}`,
            ctx.viewer.cookie
        )
        expect(copy.status).toBe(200)
        expect(((await copy.json()) as { document: { body: string } }).document.body).toContain(
            'zephyrfinch'
        )
        expect(
            (
                await ctx.call(
                    'GET',
                    `/api/projects/${project}/sources/${source.id}/documents/${last.id}`,
                    ctx.other.cookie
                )
            ).status
        ).toBe(404)
        expect(
            (
                await ctx.call(
                    'GET',
                    `/api/projects/${project}/sources/${source.id}/documents/no-such-document`,
                    ctx.editor.cookie
                )
            ).status
        ).toBe(404)

        const huge = await ctx.call('POST', `/api/projects/${project}/sources`, ctx.editor.cookie, {
            file: {
                name: 'huge.txt',
                base64: Buffer.from('x'.repeat(1_600_000)).toString('base64'),
            },
        })
        expect(huge.status).toBe(201)
        const hugeSource = ((await huge.json()) as { source: { id: string } }).source
        const hugeDetail = (await (
            await ctx.call(
                'GET',
                `/api/projects/${project}/sources/${hugeSource.id}`,
                ctx.editor.cookie
            )
        ).json()) as {
            source: { state: string; problem: string }
            documents: { charCount: number }[]
        }
        expect(hugeDetail.source).toMatchObject({ state: 'partly_read', problem: 'partial' })
        expect(
            hugeDetail.documents.reduce((sum, doc) => sum + doc.charCount, 0)
        ).toBeLessThanOrEqual(1_500_000)
        expect(hugeDetail.documents.length).toBeGreaterThanOrEqual(37)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('an unreadable connection envelope postpones renewal and resumes under the right key', async () => {
    let clock = now
    let exchanges = 0
    const ctx = await setup({
        now: () => clock,
        fetcher: async input => {
            const url = new URL(String(input))
            if (url.pathname === '/login/device/code')
                return Response.json({
                    device_code: crypto.randomUUID(),
                    user_code: 'TEST-CODE',
                    verification_uri: 'https://github.com/login/device',
                    expires_in: 900,
                    interval: 5,
                })
            if (url.pathname === '/login/oauth/access_token') {
                exchanges++
                return Response.json({
                    access_token: 'ghu_' + crypto.randomUUID(),
                    refresh_token: crypto.randomUUID(),
                    expires_in: 120,
                })
            }
            if (url.pathname === '/user') return Response.json({ login: 'reader' })
            if (url.pathname === '/user/installations') return Response.json({ installations: [] })
            throw new Error('Unexpected request ' + url)
        },
    })
    try {
        await ctx.github.configure('Iv1.test')
        const { flowId } = await ctx.github.start(ctx.p1.id, ctx.editor.userId)
        clock += 5_000
        const done = await ctx.github.poll(
            ctx.p1.id,
            ctx.editor.userId,
            flowId,
            false,
            async () => true
        )
        expect(done.state).toBe('done')
        const id = done.connectionId!
        clock += 121_000
        const wrong = createGitHubService(
            createProjectServiceStore(
                ctx.database,
                createSecretCipher({
                    domain: 'postdot.project-service',
                    keyId: 'wrong',
                    key: new Uint8Array(32).fill(9),
                })
            ),
            { now: () => clock }
        )
        await wrong.maintain()
        await expect(wrong.repositories(ctx.p1.id, id, 1)).rejects.toMatchObject({
            code: 'unavailable',
        })
        expect(exchanges).toBe(1)
        expect((await ctx.github.list(ctx.p1.id))[0]).toMatchObject({ state: 'active' })
        const row = await ctx.database.sql
            .statement<{ state: string; poll_at: number | string; ciphertext: unknown }>(
                'select state,poll_at,ciphertext from project_services where id=?1'
            )
            .get(id)
        expect(row?.state).toBe('active')
        expect(row?.ciphertext).not.toBeNull()
        expect(Number(row?.poll_at)).toBeGreaterThan(clock)
        clock = Number(row!.poll_at)
        await ctx.github.maintain()
        expect((await ctx.github.list(ctx.p1.id))[0]?.state).toBe('active')
        expect((await ctx.github.list(ctx.p1.id))[0]?.expiresAt).toBeGreaterThan(clock)
        expect(exchanges).toBe(2)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('a passing failure after device approval keeps the minted grant for the next poll', async () => {
    let clock = now
    let exchanges = 0
    let installations = 0
    const ctx = await setup({
        now: () => clock,
        fetcher: async input => {
            const url = new URL(String(input))
            if (url.pathname === '/login/device/code')
                return Response.json({
                    device_code: crypto.randomUUID(),
                    user_code: 'TEST-CODE',
                    verification_uri: 'https://github.com/login/device',
                    expires_in: 900,
                    interval: 5,
                })
            if (url.pathname === '/login/oauth/access_token') {
                exchanges++
                return Response.json({
                    access_token: 'ghu_' + crypto.randomUUID(),
                    refresh_token: crypto.randomUUID(),
                    expires_in: 120,
                })
            }
            if (url.pathname === '/user') return Response.json({ login: 'reader' })
            if (url.pathname === '/user/installations') {
                installations++
                return installations === 1
                    ? new Response('bad gateway', { status: 503 })
                    : Response.json({ installations: [] })
            }
            throw new Error('Unexpected request ' + url)
        },
    })
    try {
        await ctx.github.configure('Iv1.test')
        const { flowId } = await ctx.github.start(ctx.p1.id, ctx.editor.userId)
        clock += 5_000
        await expect(
            ctx.github.poll(ctx.p1.id, ctx.editor.userId, flowId, false, async () => true)
        ).rejects.toMatchObject({ code: 'unavailable' })
        expect(await ctx.github.list(ctx.p1.id)).toEqual([])
        clock += 5_000
        const done = await ctx.github.poll(
            ctx.p1.id,
            ctx.editor.userId,
            flowId,
            false,
            async () => true
        )
        expect(done).toMatchObject({ state: 'done' })
        expect(exchanges).toBe(1)
        expect((await ctx.github.list(ctx.p1.id))[0]?.state).toBe('active')
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('rotating the Google client is a definite loss, a missing application only postpones', async () => {
    let clock = now
    const secrets: Record<string, string> = { clientA: 'secret-a', clientB: 'secret-b' }
    const scope = 'https://www.googleapis.com/auth/drive.file'
    const ctx = await setup({
        now: () => clock,
        fetcher: async (input, init) => {
            const url = new URL(String(input))
            if (url.href !== 'https://oauth2.googleapis.com/token')
                throw new Error('Unexpected request ' + url)
            const form = new URLSearchParams(String(init?.body))
            const clientId = form.get('client_id') ?? ''
            if (secrets[clientId] !== form.get('client_secret')) throw new Error('Wrong client')
            if (form.get('grant_type') === 'refresh_token')
                return Response.json({
                    access_token: 'access-' + crypto.randomUUID(),
                    expires_in: 3600,
                })
            return Response.json({
                access_token: 'access-' + crypto.randomUUID(),
                refresh_token: crypto.randomUUID(),
                expires_in: 3600,
                scope,
            })
        },
    })
    try {
        const project = ctx.p1.id
        const root = '/api/projects/' + project + '/services/google-drive'
        const settings = '/api/settings/google-drive'
        const put = (body: unknown) => ctx.call('PUT', settings, ctx.editor.cookie, body)
        expect((await put({ clientId: 'clientA', clientSecret: secrets.clientA })).status).toBe(200)
        async function connect(connectionId?: string): Promise<string> {
            const started = await ctx.call('POST', root + '/authorize', ctx.editor.cookie, {
                shareWithProject: true,
                connectionId,
            })
            expect(started.status).toBe(200)
            const state = new URL(
                String(((await started.json()) as { authorizationUrl: string }).authorizationUrl)
            ).searchParams.get('state')!
            const back = await ctx.call(
                'GET',
                '/api/services/google-drive/callback?state=' +
                    state +
                    '&code=ok&picked_file_ids=doc',
                ctx.editor.cookie
            )
            expect(back.status).toBe(303)
            return new URL(back.headers.get('location')!).searchParams.get('connection')!
        }
        const id = await connect()
        clock += 3_600_001
        expect((await put({ clientId: 'clientB', clientSecret: secrets.clientB })).status).toBe(200)
        await ctx.drive.maintain()
        expect((await ctx.drive.list(project))[0]?.state).toBe('reconnect')
        expect(await connect(id)).toBe(id)
        expect((await ctx.drive.list(project))[0]?.state).toBe('active')
        clock += 3_600_001
        expect((await put({ clientId: null, clientSecret: null })).status).toBe(200)
        await ctx.drive.maintain()
        expect((await ctx.drive.list(project))[0]?.state).toBe('active')
        const row = await ctx.database.sql
            .statement<{ poll_at: number | string }>(
                'select poll_at from project_services where id=?1'
            )
            .get(id)
        expect(Number(row?.poll_at)).toBeGreaterThan(clock)
        expect((await put({ clientId: 'clientB', clientSecret: secrets.clientB })).status).toBe(200)
        clock = Number(row!.poll_at)
        await ctx.drive.maintain()
        expect((await ctx.drive.list(project))[0]).toMatchObject({ state: 'active' })
        expect((await ctx.drive.list(project))[0]?.expiresAt).toBeGreaterThan(clock)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('a Notion return after losing the editor role is stamped with its project', async () => {
    const ctx = await setup({
        fetcher: async input => {
            const url = new URL(String(input))
            if (url.href === 'https://mcp.notion.com/register')
                return Response.json({ client_id: 'public-client' })
            if (url.href === 'https://mcp.notion.com/token')
                return Response.json({
                    access_token: 'ntn_' + crypto.randomUUID(),
                    refresh_token: crypto.randomUUID(),
                    expires_in: 3600,
                    workspace_name: 'Workspace',
                })
            throw new Error('Unexpected request ' + url)
        },
    })
    try {
        const project = ctx.p1.id
        async function attempt(session: string, finishSession: string, allowed: boolean) {
            const started = await ctx.notion.start(project, ctx.editor.userId, session)
            const state = new URL(started.authorizationUrl).searchParams.get('state')!
            const url = new URL(
                origin + '/api/services/notion/callback?state=' + state + '&code=ok'
            )
            return ctx.notion
                .finish(url, ctx.editor.userId, finishSession, async () => allowed)
                .catch((error: unknown) => error)
        }
        const refused = await attempt('session-1', 'session-1', false)
        expect(refused).toMatchObject({ code: 'forbidden', project })
        const mismatch = await attempt('session-2', 'another-session', true)
        expect(mismatch).toMatchObject({ code: 'forbidden' })
        expect((mismatch as { project?: string }).project).toBeUndefined()
    } finally {
        await closeTestDatabase(ctx.database)
    }
})

test('Slack reads invited channels privately, keeps partial days and replaces a revoked connection in place', async () => {
    const token = 'xoxb-' + crypto.randomUUID()
    const words = 'The orchard has twelve new varieties of apples ready for the autumn festival'
    const channel = { id: 'C123', name: 'orchard', is_member: true, is_private: true }
    let extra = ',chat:write'
    let revoked = false
    let offline = false
    let clock = now
    let limited = true
    const message = {
        type: 'message',
        user: 'U123',
        ts: String(now / 1000 - 60),
        text: words,
        reply_count: 1,
    }
    const ctx = await setup({
        now: () => clock,
        fetcher: async (input, init) => {
            const url = new URL(String(input))
            if (
                offline ||
                url.origin !== 'https://slack.com' ||
                init?.redirect !== 'error' ||
                new Headers(init.headers).get('authorization') !== 'Bearer ' + token
            )
                throw new Error(token)
            if (revoked) return Response.json({ ok: false, error: 'token_revoked' })
            const reply = (data: object) =>
                Response.json(
                    { ok: true, ...data },
                    {
                        headers: {
                            'x-oauth-scopes':
                                'channels:history,groups:history,channels:read,groups:read' + extra,
                        },
                    }
                )
            const params = new URLSearchParams(String(init.body))
            switch (url.pathname) {
                case '/api/auth.test':
                    return reply({ team: 'Farm', team_id: 'T123', bot_id: 'B123' })
                case '/api/users.conversations':
                    return reply({
                        channels: [
                            channel,
                            { ...channel, id: 'G123', is_mpim: true },
                            { ...channel, id: 'D123', is_im: true },
                        ],
                    })
                case '/api/conversations.info':
                    return reply({
                        channel: {
                            ...channel,
                            id: params.get('channel'),
                            is_member: params.get('channel') === channel.id,
                        },
                    })
                case '/api/conversations.history':
                    return reply({
                        messages: [
                            message,
                            ...[{ bot_id: 'B123' }, { subtype: 'channel_join' }, { ts: '10' }].map(
                                (fields, i) => ({
                                    ...message,
                                    ts: String(now / 1000 - 80 - i),
                                    ...fields,
                                    text: 'Excluded',
                                })
                            ),
                        ],
                    })
                case '/api/conversations.replies':
                    if (limited)
                        return new Response(null, { status: 429, headers: { 'retry-after': '90' } })
                    return reply({
                        messages: [
                            message,
                            {
                                ...message,
                                ts: String(now / 1000 - 10),
                                text: 'Harvest <@U123|Alice> &amp; <#C123|orchard> <https://example.org|news>',
                            },
                        ],
                    })
                default:
                    throw new Error('Unexpected request')
            }
        },
    })
    try {
        const project = ctx.p1.id
        const services = '/api/projects/' + project + '/services'
        const summary = (await (await ctx.call('GET', services, ctx.viewer.cookie)).json()) as {
            slack: { createUrl: string }
        }
        const link = new URL(summary.slack.createUrl)
        expect(link.origin + link.pathname).toBe('https://api.slack.com/apps')
        expect(link.searchParams.get('new_app')).toBe('1')
        expect(
            JSON.parse(link.searchParams.get('manifest_json')!).oauth_config.scopes.bot.sort()
        ).toEqual(['channels:history', 'channels:read', 'groups:history', 'groups:read'])
        const root = services + '/slack'
        const post = (path: string, body: object) =>
            ctx.call('POST', root + path, ctx.editor.cookie, body)
        const connect = (connectionId?: string) =>
            post('/token', { token, connectionId, shareWithProject: true })
        expect(await (await connect()).json()).toMatchObject({
            error: { code: 'excess_permissions' },
        })
        extra = ''
        const { connectionId: id } = (await (await connect()).json()) as { connectionId: string }
        const path = '/' + id
        expect((await ctx.call('GET', root + path + '/channels', ctx.viewer.cookie)).status).toBe(
            403
        )
        expect(
            await (await ctx.call('GET', root + path + '/channels', ctx.editor.cookie)).json()
        ).toMatchObject({ channels: [{ id: channel.id, name: channel.name, private: true }] })
        expect((await post(path + '/sources', { channelId: 'C456' })).status).toBe(404)
        expect((await post(path + '/sources', { channelId: channel.id })).status).toBe(200)
        const runtime = createSourceRuntime({
            store: ctx.store,
            slack: ctx.slack,
            http: createSourceHttpClient({ ownOrigins: [] }),
            now: () => clock + 1000,
        })
        expect((await runtime.pollOnce()).updated).toBe(1)
        const source = (await ctx.store.list(project))[0]!
        expect(source).toMatchObject({
            state: 'partly_read',
            address: 'https://app.slack.com/client/T123/C123',
        })
        expect(await ctx.store.containsPrivateText(project, words)).toBe(true)
        const refresh = async () => {
            await ctx.store.requestRefresh(project, source.id, clock)
            await runtime.pollOnce()
            return (await ctx.store.list(project))[0]?.state
        }
        limited = false
        expect(await refresh()).toBe('partly_read')
        clock += 91000
        expect(await refresh()).toBe('ready')
        const doc = await ctx.store.readDocument(project, { address: source.address! })
        expect(doc?.private).toBe(true)
        expect(doc?.text).toBe('Harvest someone & #orchard news (https://example.org)\n' + words)
        offline = true
        expect(await refresh()).toBe('failed')
        expect(JSON.stringify(await ctx.store.list(project))).not.toContain(token)
        expect((await ctx.slack.list(project))[0]?.state).toBe('active')
        offline = false
        revoked = true
        await refresh()
        expect((await ctx.slack.list(project))[0]?.state).toBe('reconnect')
        revoked = false
        expect(await (await connect(id)).json()).toEqual({ connectionId: id })
        expect((await runtime.pollOnce()).updated).toBe(1)
        expect(await (await ctx.call('DELETE', root + path, ctx.editor.cookie)).json()).toEqual({
            removed: true,
        })
        // The token was not revoked at Slack (the fake refuses auth.revoke outright):
        // the same key still connects, as it may serve another project of this person.
        expect(await (await connect()).json()).toMatchObject({ connectionId: expect.any(String) })
        const reconnected = (await ctx.slack.list(project))[0]!
        expect(
            await (await ctx.call('DELETE', root + '/' + reconnected.id, ctx.editor.cookie)).json()
        ).toEqual({ removed: true })
        expect(await ctx.store.containsPrivateText(project, words)).toBe(false)
        expect(await ctx.store.list(project)).toHaveLength(0)
    } finally {
        await closeTestDatabase(ctx.database)
    }
})
