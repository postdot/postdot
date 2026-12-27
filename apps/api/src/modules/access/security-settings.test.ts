import { describe, expect, it } from 'bun:test'
import { createHmac } from 'node:crypto'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createAuth } from '@postdot/auth'
import { createAccessStore, createTaxonomyStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { buildMcpTools } from '../mcp/openapi-tools'
import { createPublisherRuntime } from '../publishers/runtime'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const now = 1_800_000_000_000
const password = 'correct-horse-battery-staple'

const BASE32_ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'

function decodeBase32(encoded: string): Buffer {
    const clean = encoded.replace(/=+$/u, '').toUpperCase().replace(/\s+/gu, '')
    let bits = 0
    let value = 0
    const bytes: number[] = []
    for (const ch of clean) {
        const index = BASE32_ALPHABET.indexOf(ch)
        if (index < 0) throw new Error(`Invalid base32 character: ${ch}`)
        value = (value << 5) | index
        bits += 5
        if (bits >= 8) {
            bytes.push((value >>> (bits - 8)) & 0xff)
            bits -= 8
        }
    }
    return Buffer.from(bytes)
}

function generateTotp(secretBase32: string, timestampMs = Date.now()): string {
    const counter = Math.floor(timestampMs / 1000 / 30)
    const counterBuffer = Buffer.alloc(8)
    counterBuffer.writeBigUInt64BE(BigInt(counter), 0)
    const digest = createHmac('sha1', decodeBase32(secretBase32)).update(counterBuffer).digest()
    const offset = (digest[digest.length - 1] ?? 0) & 0x0f
    const binary =
        (((digest[offset] ?? 0) & 0x7f) << 24) |
        (((digest[offset + 1] ?? 0) & 0xff) << 16) |
        (((digest[offset + 2] ?? 0) & 0xff) << 8) |
        ((digest[offset + 3] ?? 0) & 0xff)
    return String(binary % 1_000_000).padStart(6, '0')
}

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
            : [response.headers.get('set-cookie')].filter((v): v is string => Boolean(v))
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
    return [...jar.entries()].map(([k, v]) => `${k}=${v}`).join('; ')
}

async function createFixture() {
    const database = (await openTestDatabase()).database
    const access = createAccessStore(database, { now: () => now })
    const auth = createAuth(database, {
        baseURL,
        secret,
        access,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(9),
        publisherEncryptionKeyId: 'test-v1',
    })
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        manualStore: { now: () => now },
        taxonomy: createTaxonomyStore(database, { now: () => now }),
    })
    return { access, app, auth, database }
}

async function signUp(app: ReturnType<typeof createApp>, email: string) {
    const response = await app.handle(
        new Request(`${baseURL}/api/auth/sign-up/email`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', origin: baseURL },
            body: JSON.stringify({
                email,
                name: email.split('@')[0],
                password,
            }),
        })
    )
    expect(response.status).toBe(200)
    const body = (await response.json()) as { user: { id: string } }
    return { cookie: mergeCookies('', response), userId: body.user.id }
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
    const client = new Client({ name: 'mcp-security-test', version: '1.0.0' })
    const transport = new StreamableHTTPClientTransport(new URL(`${baseURL}/mcp?tools=all`), {
        requestInit: { headers: { authorization: `Bearer ${token}` } },
        fetch: (input, init) => app.handle(new Request(input as string, init)),
    })
    await client.connect(transport)
    return client
}

describe('installation security policy and two-factor enforcement', () => {
    it('reads and updates requireTwoFactor for instance admins only', async () => {
        const { app, database } = await createFixture()
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const memberCookie = await createMember(app, adminCookie, 'member@postdot.local')

            const unauth = await app.handle(new Request(`${baseURL}/api/settings/security`))
            expect(unauth.status).toBe(401)

            const initial = await app.handle(
                new Request(`${baseURL}/api/settings/security`, {
                    headers: { cookie: adminCookie },
                })
            )
            expect(initial.status).toBe(200)
            expect(await initial.json()).toEqual({ requireTwoFactor: false })

            const memberRead = await app.handle(
                new Request(`${baseURL}/api/settings/security`, {
                    headers: { cookie: memberCookie },
                })
            )
            expect(memberRead.status).toBe(403)

            const memberWrite = await app.handle(
                new Request(`${baseURL}/api/settings/security`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: memberCookie },
                    body: JSON.stringify({ requireTwoFactor: true }),
                })
            )
            expect(memberWrite.status).toBe(403)

            const saved = await app.handle(
                new Request(`${baseURL}/api/settings/security`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ requireTwoFactor: true }),
                })
            )
            expect(saved.status).toBe(200)
            expect(await saved.json()).toEqual({ requireTwoFactor: true })

            const afterRead = await app.handle(
                new Request(`${baseURL}/api/settings/security`, {
                    headers: { cookie: adminCookie },
                })
            )
            // Admin now has requireTwoFactor enabled without 2FA configured, so non-access routes are blocked until setup.
            expect(afterRead.status).toBe(403)
            const blockedBody = (await afterRead.json()) as { error: { code: string } }
            expect(blockedBody.error.code).toBe('two_factor_setup_required')
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('blocks Studio API calls for session users without two-factor until setup completes, while API keys stay unaffected', async () => {
        const { app, database } = await createFixture()
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            let memberCookie = await createMember(app, adminCookie, 'member@postdot.local')

            // Create a user API key for the member BEFORE turning the policy on.
            const keyResponse = await app.handle(
                new Request(`${baseURL}/api/api-keys`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: memberCookie },
                    body: JSON.stringify({ actionAccess: null, name: 'Automation key' }),
                })
            )
            expect(keyResponse.status).toBe(201)
            const memberApiKey = ((await keyResponse.json()) as { token: string }).token

            // Admin enables "Require two-factor for everyone".
            const enablePolicy = await app.handle(
                new Request(`${baseURL}/api/settings/security`, {
                    method: 'PUT',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ requireTwoFactor: true }),
                })
            )
            expect(enablePolicy.status).toBe(200)

            // Member session sees twoFactorSetupRequired: true on /api/access.
            const accessBefore = await app.handle(
                new Request(`${baseURL}/api/access`, {
                    headers: { cookie: memberCookie },
                })
            )
            expect(accessBefore.status).toBe(200)
            const accessBeforeBody = (await accessBefore.json()) as {
                twoFactorRequired: boolean
                twoFactorSetupRequired: boolean
            }
            expect(accessBeforeBody.twoFactorRequired).toBe(true)
            expect(accessBeforeBody.twoFactorSetupRequired).toBe(true)

            // Member session is blocked from regular Studio API routes until 2FA is enabled.
            const projectsBlocked = await app.handle(
                new Request(`${baseURL}/api/projects`, {
                    headers: { cookie: memberCookie },
                })
            )
            expect(projectsBlocked.status).toBe(403)
            const projectsBlockedBody = (await projectsBlocked.json()) as {
                error: { code: string }
            }
            expect(projectsBlockedBody.error.code).toBe('two_factor_setup_required')

            // Member API key is unaffected by the two-factor requirement.
            const apiKeyProjects = await app.handle(
                new Request(`${baseURL}/api/projects`, {
                    headers: { authorization: `Bearer ${memberApiKey}` },
                })
            )
            expect(apiKeyProjects.status).toBe(200)

            const apiKeyAccess = await app.handle(
                new Request(`${baseURL}/api/access`, {
                    headers: { authorization: `Bearer ${memberApiKey}` },
                })
            )
            expect(apiKeyAccess.status).toBe(200)
            const apiKeyAccessBody = (await apiKeyAccess.json()) as {
                twoFactorRequired: boolean
                twoFactorSetupRequired: boolean
            }
            expect(apiKeyAccessBody.twoFactorRequired).toBe(true)
            expect(apiKeyAccessBody.twoFactorSetupRequired).toBe(false)

            // Member enables and verifies two-factor via Better Auth endpoints.
            const enableTwoFactor = await app.handle(
                new Request(`${baseURL}/api/auth/two-factor/enable`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: memberCookie,
                    },
                    body: JSON.stringify({ password }),
                })
            )
            expect(enableTwoFactor.status).toBe(200)
            const { totpURI } = (await enableTwoFactor.json()) as { totpURI: string }
            const totpSecret = new URL(totpURI).searchParams.get('secret')
            expect(totpSecret).toBeTruthy()

            const verifyTwoFactor = await app.handle(
                new Request(`${baseURL}/api/auth/two-factor/verify-totp`, {
                    method: 'POST',
                    headers: {
                        'content-type': 'application/json',
                        origin: baseURL,
                        cookie: memberCookie,
                    },
                    body: JSON.stringify({ code: generateTotp(totpSecret!) }),
                })
            )
            expect(verifyTwoFactor.status).toBe(200)
            memberCookie = mergeCookies(memberCookie, verifyTwoFactor)

            // Now member session can reach Studio API routes and /api/access clears the setup flag.
            const accessAfter = await app.handle(
                new Request(`${baseURL}/api/access`, {
                    headers: { cookie: memberCookie },
                })
            )
            expect(accessAfter.status).toBe(200)
            const accessAfterBody = (await accessAfter.json()) as {
                twoFactorRequired: boolean
                twoFactorSetupRequired: boolean
            }
            expect(accessAfterBody.twoFactorRequired).toBe(true)
            expect(accessAfterBody.twoFactorSetupRequired).toBe(false)

            const projectsAllowed = await app.handle(
                new Request(`${baseURL}/api/projects`, {
                    headers: { cookie: memberCookie },
                })
            )
            expect(projectsAllowed.status).toBe(200)

            // API key still works after the owner enables two-factor.
            const apiKeyProjectsAfter = await app.handle(
                new Request(`${baseURL}/api/projects`, {
                    headers: { authorization: `Bearer ${memberApiKey}` },
                })
            )
            expect(apiKeyProjectsAfter.status).toBe(200)
        } finally {
            await closeTestDatabase(database)
        }
    })

    it('exposes security settings through OpenAPI and MCP with confirmation gating', async () => {
        const { app, database } = await createFixture()
        try {
            const { cookie: adminCookie } = await signUp(app, 'admin@postdot.local')
            const memberCookie = await createMember(app, adminCookie, 'member@postdot.local')

            const document = (await (
                await app.handle(new Request(`${baseURL}/openapi/json`))
            ).json()) as Record<string, unknown>
            const tools = buildMcpTools(document)
            const getTool = tools.find(tool => tool.name === 'get_security_settings')
            const saveTool = tools.find(tool => tool.name === 'save_security_settings')
            expect(getTool).toBeDefined()
            expect(saveTool).toBeDefined()
            expect(getTool?.requiresConfirmation({})).toBe(false)
            expect(saveTool?.requiresConfirmation({})).toBe(true)

            const adminKeyResponse = await app.handle(
                new Request(`${baseURL}/api/api-keys`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({ actionAccess: null, name: 'Admin MCP key' }),
                })
            )
            const adminToken = ((await adminKeyResponse.json()) as { token: string }).token

            const memberKeyResponse = await app.handle(
                new Request(`${baseURL}/api/api-keys`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: memberCookie },
                    body: JSON.stringify({ actionAccess: null, name: 'Member MCP key' }),
                })
            )
            const memberToken = ((await memberKeyResponse.json()) as { token: string }).token

            const memberMcp = await connectMcp(app, memberToken)
            const memberCall = await memberMcp.callTool({
                name: 'get_security_settings',
                arguments: {},
            })
            expect(memberCall.isError).toBe(true)
            await memberMcp.close()

            const readOnlyKeyResponse = await app.handle(
                new Request(`${baseURL}/api/api-keys`, {
                    method: 'POST',
                    headers: { 'content-type': 'application/json', cookie: adminCookie },
                    body: JSON.stringify({
                        name: 'Read-only MCP key',
                        actionAccess: ['project:read'],
                    }),
                })
            )
            const readOnlyToken = ((await readOnlyKeyResponse.json()) as { token: string }).token
            const readOnlyMcp = await connectMcp(app, readOnlyToken)
            const readOnlyToolNames = (await readOnlyMcp.listTools()).tools.map(t => t.name)
            expect(readOnlyToolNames).not.toContain('get_security_settings')
            expect(readOnlyToolNames).not.toContain('save_security_settings')
            await readOnlyMcp.close()

            const adminMcp = await connectMcp(app, adminToken)
            const adminToolNames = (await adminMcp.listTools()).tools.map(t => t.name)
            expect(adminToolNames).toContain('get_security_settings')
            expect(adminToolNames).toContain('save_security_settings')

            // Calling save_security_settings without confirm does not mutate.
            const unconfirmed = await adminMcp.callTool({
                name: 'save_security_settings',
                arguments: { requireTwoFactor: true },
            })
            expect(unconfirmed.isError).toBe(true)

            const beforeConfirm = await adminMcp.callTool({
                name: 'get_security_settings',
                arguments: {},
            })
            expect(
                JSON.parse(
                    ((beforeConfirm.content as { text: string }[])[0] as { text: string }).text
                )
            ).toEqual({ requireTwoFactor: false })

            // Calling with confirm: true updates the setting.
            const confirmed = await adminMcp.callTool({
                name: 'save_security_settings',
                arguments: { requireTwoFactor: true, confirm: true },
            })
            expect(confirmed.isError).not.toBe(true)
            expect(
                JSON.parse(((confirmed.content as { text: string }[])[0] as { text: string }).text)
            ).toEqual({ requireTwoFactor: true })

            await adminMcp.close()
        } finally {
            await closeTestDatabase(database)
        }
    })
})
