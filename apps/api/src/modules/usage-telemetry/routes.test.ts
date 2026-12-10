import { describe, expect, it } from 'bun:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createInstallationLabsSettingsStore,
    createInstallationUsageTelemetryStore,
    createTaxonomyStore,
    createUsageCountsStore,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { serverProviders } from '../../providers/registry'
import { buildMcpTools } from '../mcp/openapi-tools'
import { requiredApiKeyCapability } from '../projects/api-key-permissions'
import { createPublisherRuntime } from '../publishers/runtime'
import { createUsagePulseService } from './pulse'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = Date.parse('2026-12-10T12:00:00.000Z')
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

async function createFixture(doNotTrack = false) {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, { baseURL, secret, access })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'test-v1',
    })
    const settings = createInstallationUsageTelemetryStore(database, { now: () => now })
    const service = createUsagePulseService({
        settings,
        counts: createUsageCountsStore(
            database,
            new Set(serverProviders.map(provider => provider.id))
        ),
        labsSettings: createInstallationLabsSettingsStore(database),
        context: () => ({
            version: '0.5.0',
            databaseKind: database.sql.dialect === 'postgres' ? 'postgres' : 'sqlite',
            features: { email: false, sso: false, assistant: false },
        }),
        doNotTrack,
        now: () => now,
        nonce: () => '123e4567-e89b-12d3-a456-426614174000',
    })
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        manualStore: { now: () => now },
        taxonomy: createTaxonomyStore(database, { now: () => now }),
        usageTelemetry: { settings, service, doNotTrack },
    })
    return { app, database, settings }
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
    const client = new Client({ name: 'mcp-usage-telemetry-test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: (input, init) => app.handle(new Request(input as string, init)),
    })
    await client.connect(transport)
    return client
}

describe('usage telemetry settings routes', () => {
    it('requires an installation administrator and previews the next pulse', async () => {
        const { app, database } = await createFixture()
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const memberCookie = await createMember(app, adminCookie, 'member@postdot.local')

            const anonymous = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry`)
            )
            expect(anonymous.status).toBe(401)

            const memberRead = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry`, {
                    headers: { cookie: memberCookie },
                })
            )
            expect(memberRead.status).toBe(403)

            const memberWrite = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: memberCookie },
                    body: JSON.stringify({ enabled: false }),
                })
            )
            expect(memberWrite.status).toBe(403)

            const memberDismiss = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry/notice-dismiss`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: memberCookie },
                    body: JSON.stringify({}),
                })
            )
            expect(memberDismiss.status).toBe(403)

            const initial = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(initial.status).toBe(200)
            const body = (await initial.json()) as {
                enabled: boolean
                savedEnabled: boolean
                doNotTrack: boolean
                endpointConfigured: boolean
                lastSentAt: number | null
                nextPulseAt: number | null
                noticeDismissedAt: number | null
                noticeShownAt: number | null
                lastAttemptAt: number | null
                lastAttemptStatus: string | null
                nextPulse: Record<string, unknown>
            }
            expect(body.enabled).toBe(true)
            expect(body.savedEnabled).toBe(true)
            expect(body.doNotTrack).toBe(false)
            expect(body.endpointConfigured).toBe(false)
            expect(body.lastSentAt).toBeNull()
            expect(body.nextPulseAt).toBeNull()
            expect(body.noticeDismissedAt).toBeNull()
            expect(body.noticeShownAt).toBeNull()
            expect(body.lastAttemptAt).toBeNull()
            expect(body.lastAttemptStatus).toBeNull()
            expect(body.nextPulse.schemaVersion).toBe(1)
            expect(body.nextPulse.week).toBe('2026-W50')
            expect(body.nextPulse.nonce).toBe('<generated-at-send>')
            expect(body.nextPulse.versionFamily).toBe('0.5')
            expect(body.nextPulse.arch).toBeUndefined()
            expect(body.nextPulse.labs).toBeUndefined()
            expect(body.nextPulse.features).toEqual({
                email: false,
                sso: false,
                assistant: false,
            })
            expect(body.nextPulse.counts).toMatchObject({ platformKinds: expect.any(String) })
            const serialized = JSON.stringify(body.nextPulse)
            expect(serialized).not.toContain('@')
            expect(serialized).not.toContain('://')

            const saved = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ enabled: false }),
                })
            )
            expect(saved.status).toBe(200)
            const savedBody = (await saved.json()) as Record<string, unknown>
            expect(savedBody).toMatchObject({ enabled: false, savedEnabled: false })
            expect(savedBody.nextPulse).toBeUndefined()

            const dismissed = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry/notice-dismiss`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({}),
                })
            )
            expect(dismissed.status).toBe(200)
            expect(await dismissed.json()).toEqual({ noticeDismissedAt: now })

            // Dismissing again keeps the first dismissal time.
            const repeated = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry/notice-dismiss`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({}),
                })
            )
            expect(await repeated.json()).toEqual({ noticeDismissedAt: now })

            const after = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry`, {
                    headers: { cookie: adminCookie },
                })
            )
            const afterBody = (await after.json()) as {
                savedEnabled: boolean
                noticeDismissedAt: number | null
            }
            expect(afterBody.savedEnabled).toBe(false)
            expect(afterBody.noticeDismissedAt).toBe(now)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('reports the effective switch off under DO_NOT_TRACK while keeping the saved one', async () => {
        const { app, database } = await createFixture(true)
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const read = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(read.status).toBe(200)
            expect(await read.json()).toMatchObject({
                enabled: false,
                savedEnabled: true,
                doNotTrack: true,
            })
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
            const getTool = tools.find(tool => tool.name === 'get_usage_telemetry_settings')
            const saveTool = tools.find(tool => tool.name === 'save_usage_telemetry_settings')
            expect(getTool).toBeDefined()
            expect(saveTool).toBeDefined()
            expect(getTool?.requiresConfirmation({})).toBe(false)
            expect(saveTool?.requiresConfirmation({})).toBe(true)

            const keyResponse = await app.handle(
                new Request(`${baseURL}/api/api-keys`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ name: 'Admin usage key' }),
                })
            )
            const token = ((await keyResponse.json()) as { token: string }).token
            const mcp = await connectMcp(app, token)
            try {
                const unconfirmed = await mcp.callTool({
                    name: 'save_usage_telemetry_settings',
                    arguments: { enabled: false },
                })
                expect(unconfirmed.isError).toBe(true)

                const confirmed = await mcp.callTool({
                    name: 'save_usage_telemetry_settings',
                    arguments: { enabled: false, confirm: true },
                })
                expect(confirmed.isError).toBeFalsy()

                const read = await mcp.callTool({
                    name: 'get_usage_telemetry_settings',
                    arguments: {},
                })
                const parsed = JSON.parse(
                    ((read.content as { text: string }[])[0] as { text: string }).text
                ) as { savedEnabled: boolean; nextPulse: { week: string } }
                expect(parsed.savedEnabled).toBe(false)
                expect(parsed.nextPulse.week).toBe('2026-W50')
            } finally {
                await mcp.close()
            }
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('records the notice showing once and reports failed attempts', async () => {
        const { app, database, settings } = await createFixture()
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const memberCookie = await createMember(app, adminCookie, 'member@postdot.local')

            const memberShown = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry/notice-shown`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: memberCookie },
                    body: JSON.stringify({}),
                })
            )
            expect(memberShown.status).toBe(403)

            const shown = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry/notice-shown`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({}),
                })
            )
            expect(shown.status).toBe(200)
            expect(await shown.json()).toEqual({ noticeShownAt: now })

            const repeated = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry/notice-shown`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({}),
                })
            )
            expect(await repeated.json()).toEqual({ noticeShownAt: now })

            await settings.recordFailure(now, 'invalid_pulse', now + 3_600_000)
            const read = await app.handle(
                new Request(`${baseURL}/api/settings/usage-telemetry`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(read.status).toBe(200)
            expect(await read.json()).toMatchObject({
                noticeShownAt: now,
                lastAttemptAt: now,
                lastAttemptStatus: 'invalid_pulse',
            })
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('needs the installation admin capability for API keys', () => {
        expect(requiredApiKeyCapability('GET', '/api/settings/usage-telemetry')).toBe(
            'instance:admin'
        )
        expect(requiredApiKeyCapability('PUT', '/api/settings/usage-telemetry')).toBe(
            'instance:admin'
        )
        expect(
            requiredApiKeyCapability('POST', '/api/settings/usage-telemetry/notice-dismiss')
        ).toBe('instance:admin')
        expect(requiredApiKeyCapability('POST', '/api/settings/usage-telemetry/notice-shown')).toBe(
            'instance:admin'
        )
        expect(requiredApiKeyCapability('GET', '/api/settings/updates')).toBe('instance:admin')
    })
})
