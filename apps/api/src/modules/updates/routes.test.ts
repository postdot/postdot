import { describe, expect, it } from 'bun:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createInstallationUpdateSettingsStore,
    createTaxonomyStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { buildMcpTools } from '../mcp/openapi-tools'
import { createPublisherRuntime } from '../publishers/runtime'
import { createUpdateStatusReader, latestReleaseUrl, type ReleaseFetcher } from './release-check'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const password = 'correct-horse-battery-staple'

function mergeCookies(existing: string, response: Response): string {
    const jar = new Map<string, string>()
    for (const part of existing.split(';')) {
        const trimmed = part.trim()
        if (!trimmed) continue
        const eq = trimmed.indexOf('=')
        if (eq > 0) jar.set(trimmed.slice(0, eq), trimmed.slice(eq + 1))
    }
    const setCookies =
        typeof response.headers.getSetCookie === 'function'
            ? response.headers.getSetCookie()
            : [response.headers.get('set-cookie')].filter((value): value is string =>
                  Boolean(value)
              )
    for (const raw of setCookies) {
        const pair = raw.split(';', 1)[0]?.trim()
        if (!pair) continue
        const eq = pair.indexOf('=')
        if (eq <= 0) continue
        const name = pair.slice(0, eq)
        const value = pair.slice(eq + 1)
        if (!value) jar.delete(name)
        else jar.set(name, value)
    }
    return [...jar.entries()].map(([key, value]) => `${key}=${value}`).join('; ')
}

async function createFixture(
    updateCheck: {
        readonly checkForUpdates?: boolean
        readonly fetcher?: ReleaseFetcher
    } = {}
) {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, { baseURL, secret, access })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'test-v1',
    })
    // No fixture reaches GitHub: the reader answers from the fetcher this test gave it.
    const updateSettings = createInstallationUpdateSettingsStore(database, {
        now: () => now,
        initialCheckForUpdates: updateCheck.checkForUpdates ?? true,
    })
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        manualStore: { now: () => now },
        taxonomy: createTaxonomyStore(database, { now: () => now }),
        updateSettings,
        updateStatus: createUpdateStatusReader({
            settings: updateSettings,
            fetcher: updateCheck.fetcher ?? (async () => new Response(null, { status: 503 })),
            now: () => now,
        }),
    })
    return { app, database }
}

async function signUp(app: ReturnType<typeof createApp>, email: string) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({ email, name: email.split('@')[0], password }),
        })
    )
    expect(response.status).toBe(200)
    return { cookie: mergeCookies('', response) }
}

async function createMember(app: ReturnType<typeof createApp>, adminCookie: string, email: string) {
    const invite = await app.handle(
        new Request(`${baseURL}/api/access/invitations`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: adminCookie },
            body: JSON.stringify({ targetEmail: email }),
        })
    )
    expect(invite.status).toBe(201)
    const { token } = (await invite.json()) as { token: string }
    const { cookie } = await signUp(app, email)
    const accept = await app.handle(
        new Request(`${baseURL}/api/access/invitations/accept`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie },
            body: JSON.stringify({ token }),
        })
    )
    expect(accept.status).toBe(200)
    return cookie
}

async function connectMcp(app: ReturnType<typeof createApp>, token: string) {
    const client = new Client({ name: 'mcp-update-test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: (input, init) => app.handle(new Request(input as string, init)),
    })
    await client.connect(transport)
    return client
}

describe('update notice setting', () => {
    it('checks for updates until an instance administrator turns it off', async () => {
        const { app, database } = await createFixture()
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const memberCookie = await createMember(app, adminCookie, 'member@postdot.local')

            const anonymous = await app.handle(new Request(`${baseURL}/api/settings/updates`))
            expect(anonymous.status).toBe(401)

            const initial = await app.handle(
                new Request(`${baseURL}/api/settings/updates`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(initial.status).toBe(200)
            expect(await initial.json()).toEqual({ checkForUpdates: true })

            const memberRead = await app.handle(
                new Request(`${baseURL}/api/settings/updates`, {
                    headers: { cookie: memberCookie },
                })
            )
            expect(memberRead.status).toBe(403)

            const memberWrite = await app.handle(
                new Request(`${baseURL}/api/settings/updates`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: memberCookie },
                    body: JSON.stringify({ checkForUpdates: false }),
                })
            )
            expect(memberWrite.status).toBe(403)

            const saved = await app.handle(
                new Request(`${baseURL}/api/settings/updates`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ checkForUpdates: false }),
                })
            )
            expect(saved.status).toBe(200)
            expect(await saved.json()).toEqual({ checkForUpdates: false })

            const afterSave = await app.handle(
                new Request(`${baseURL}/api/settings/updates`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(await afterSave.json()).toEqual({ checkForUpdates: false })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('serves the newest release the server checked for to an administrator only', async () => {
        const requested: string[] = []
        const { app, database } = await createFixture({
            fetcher: async url => {
                requested.push(url)
                return Response.json({
                    tag_name: 'v0.8.0',
                    html_url: 'https://github.com/postdot/postdot/releases/tag/v0.8.0',
                    body: 'A calmer top bar.',
                })
            },
        })
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const memberCookie = await createMember(app, adminCookie, 'member@postdot.local')

            const anonymous = await app.handle(
                new Request(`${baseURL}/api/settings/updates/latest`)
            )
            expect(anonymous.status).toBe(401)

            const memberRead = await app.handle(
                new Request(`${baseURL}/api/settings/updates/latest`, {
                    headers: { cookie: memberCookie },
                })
            )
            expect(memberRead.status).toBe(403)
            expect(requested).toEqual([])

            const read = await app.handle(
                new Request(`${baseURL}/api/settings/updates/latest`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(read.status).toBe(200)
            expect(await read.json()).toEqual({
                latest: {
                    version: '0.8.0',
                    notesUrl: 'https://github.com/postdot/postdot/releases/tag/v0.8.0',
                    summary: 'A calmer top bar.',
                },
            })
            expect(requested).toEqual([latestReleaseUrl])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('answers with no release while the check is off', async () => {
        const requested: string[] = []
        const { app, database } = await createFixture({
            checkForUpdates: false,
            fetcher: async url => {
                requested.push(url)
                return Response.json({ tag_name: 'v0.8.0' })
            },
        })
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const read = await app.handle(
                new Request(`${baseURL}/api/settings/updates/latest`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(read.status).toBe(200)
            expect(await read.json()).toEqual({ latest: null })
            expect(requested).toEqual([])
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('exposes the setting through MCP behind confirmation', async () => {
        const { app, database } = await createFixture()
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const document = (await (
                await app.handle(new Request(`${baseURL}/openapi/json`))
            ).json()) as Record<string, unknown>
            const tools = buildMcpTools(document)
            const getTool = tools.find(tool => tool.name === 'get_update_settings')
            const saveTool = tools.find(tool => tool.name === 'save_update_settings')
            expect(getTool).toBeDefined()
            expect(saveTool).toBeDefined()
            expect(getTool?.requiresConfirmation({})).toBe(false)
            expect(saveTool?.requiresConfirmation({})).toBe(true)

            const keyResponse = await app.handle(
                new Request(`${baseURL}/api/api-keys`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ actionAccess: null, name: 'Admin update key' }),
                })
            )
            const token = ((await keyResponse.json()) as { token: string }).token
            const mcp = await connectMcp(app, token)
            try {
                const unconfirmed = await mcp.callTool({
                    name: 'save_update_settings',
                    arguments: { checkForUpdates: false },
                })
                expect(unconfirmed.isError).toBe(true)

                const read = await mcp.callTool({ name: 'get_update_settings', arguments: {} })
                expect(
                    JSON.parse(((read.content as { text: string }[])[0] as { text: string }).text)
                ).toEqual({ checkForUpdates: true })

                const confirmed = await mcp.callTool({
                    name: 'save_update_settings',
                    arguments: { checkForUpdates: false, confirm: true },
                })
                expect(confirmed.isError).toBeFalsy()
            } finally {
                await mcp.close()
            }
        } finally {
            await closeTestDatabase(database)
        }
    })
})

describe('update notice dismissals', () => {
    it('keeps a dismissal for one person and one release', async () => {
        const { app, database } = await createFixture()
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const memberCookie = await createMember(app, adminCookie, 'member@postdot.local')

            const anonymous = await app.handle(new Request(`${baseURL}/api/update-notice`))
            expect(anonymous.status).toBe(401)

            const empty = await app.handle(
                new Request(`${baseURL}/api/update-notice`, { headers: { cookie: adminCookie } })
            )
            expect(empty.status).toBe(200)
            expect(await empty.json()).toEqual({ dismissedVersions: [] })

            const dismissed = await app.handle(
                new Request(`${baseURL}/api/update-notice`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ dismissedVersion: '0.5.1' }),
                })
            )
            expect(dismissed.status).toBe(200)
            expect(await dismissed.json()).toEqual({ dismissedVersions: ['0.5.1'] })

            // Repeating it stays one entry.
            const repeated = await app.handle(
                new Request(`${baseURL}/api/update-notice`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ dismissedVersion: '0.5.1' }),
                })
            )
            expect(await repeated.json()).toEqual({ dismissedVersions: ['0.5.1'] })

            // Another person still sees the notice.
            const memberRead = await app.handle(
                new Request(`${baseURL}/api/update-notice`, { headers: { cookie: memberCookie } })
            )
            expect(await memberRead.json()).toEqual({ dismissedVersions: [] })

            const invalid = await app.handle(
                new Request(`${baseURL}/api/update-notice`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ dismissedVersion: 'nightly' }),
                })
            )
            expect(invalid.status).toBe(422)
        } finally {
            await closeTestDatabase(database)
        }
    })
})

describe('current key access', () => {
    it('describes a browser session and an API key ceiling', async () => {
        const { app, database } = await createFixture()
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const memberCookie = await createMember(app, adminCookie, 'member@postdot.local')

            const session = await app.handle(
                new Request(`${baseURL}/api/access/key`, { headers: { cookie: memberCookie } })
            )
            expect(session.status).toBe(200)
            expect(await session.json()).toEqual({
                kind: 'session',
                keyId: null,
                name: null,
                projectAccess: 'all',
                actionAccess: 'all',
                autonomy: 'full',
                administration: false,
                isInstanceAdmin: false,
            })

            const keyResponse = await app.handle(
                new Request(`${baseURL}/api/api-keys`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: memberCookie },
                    body: JSON.stringify({
                        name: 'Doctor key',
                        actionAccess: ['project:read', 'publication:manage'],
                    }),
                })
            )
            const { key, token } = (await keyResponse.json()) as {
                key: { id: string }
                token: string
            }

            const apiKey = await app.handle(
                new Request(`${baseURL}/api/access/key`, {
                    headers: { authorization: `Bearer ${token}` },
                })
            )
            expect(apiKey.status).toBe(200)
            expect(await apiKey.json()).toEqual({
                kind: 'api_key',
                keyId: key.id,
                name: 'Doctor key',
                projectAccess: 'all',
                actionAccess: expect.arrayContaining(['project:read', 'publication:manage']),
                autonomy: 'asks',
                administration: false,
                isInstanceAdmin: false,
            })

            const anonymous = await app.handle(new Request(`${baseURL}/api/access/key`))
            expect(anonymous.status).toBe(401)
        } finally {
            await closeTestDatabase(database)
        }
    })
})
