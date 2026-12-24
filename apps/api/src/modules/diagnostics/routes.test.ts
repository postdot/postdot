import { afterEach, describe, expect, test } from 'bun:test'

import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createAuth } from '@postdot/auth'
import {
    createAccessStore,
    createInstallationProblemsStore,
    type DatabaseHandle,
} from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createApp } from '../../app'
import { createPublisherRuntime } from '../publishers/runtime'
import { createDiagnosticsChecksService } from './checks'
import { createDiagnosticsReportService } from './report'

const baseURL = 'http://localhost:3000'
const secret = 'postdot-test-secret-with-at-least-32-characters'
const fixedNow = Date.UTC(2026, 10, 19, 16, 0, 0)

const openDatabases: DatabaseHandle[] = []

afterEach(async () => {
    while (openDatabases.length > 0) {
        await closeTestDatabase(openDatabases.pop()!)
    }
})

async function createFixture() {
    const database = (await openTestDatabase()).database
    openDatabases.push(database)
    let clock = fixedNow
    let held = false

    const publisher = createPublisherRuntime(database, {
        apiOrigin: baseURL,
        webOrigin: 'http://localhost:5173',
        publisherEncryptionKey: new Uint8Array(32).fill(5),
        publisherEncryptionKeyId: 'test-v1',
        now: () => clock,
    })
    const access = createAccessStore(database, { now: () => clock })
    const auth = createAuth(database, { baseURL, secret, access })
    const installationProblems = createInstallationProblemsStore(database, { now: () => clock })

    const checks = createDiagnosticsChecksService({
        database,
        runtime: {
            recovery: { held: () => held },
            scheduler: { state: 'running' },
            mediaMaintenance: { state: 'started' },
            notifications: { state: 'running' },
        },
        listConfiguredApplicationProviders: () => publisher.listConfiguredApplicationProviders(),
        now: () => clock,
    })

    const report = createDiagnosticsReportService({
        database,
        checks,
        installationProblems,
        mediaDriver: 'local',
        listConfiguredApplicationProviders: () => publisher.listConfiguredApplicationProviders(),
        readRelease: () => ({
            version: '0.10.0',
            revision: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa',
        }),
        readImageDigest: () => null,
        now: () => clock,
    })

    const app = createApp({
        auth,
        access,
        database,
        publisher,
        installationProblems,
        diagnosticsChecks: checks,
        diagnosticsReport: report,
        manualStore: { now: () => clock },
        recovery: {
            held: () => held,
            view: () => ({ held, hold: null }),
            resume: () => {
                held = false
            },
        },
    })

    const signUp = async (email: string, name: string) => {
        const response = await app.handle(
            new Request(`${baseURL}/api/auth/sign-up/email`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', origin: baseURL },
                body: JSON.stringify({
                    email,
                    name,
                    password: 'correct-horse-battery-staple',
                }),
            })
        )
        expect(response.status).toBe(200)
        return response.headers.get('set-cookie')?.split(';', 1)[0] ?? ''
    }

    const adminCookie = await signUp('admin@postdot.local', 'Instance Admin')
    const inviteRes = await app.handle(
        new Request(`${baseURL}/api/access/invitations`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: adminCookie },
            body: JSON.stringify({ targetEmail: 'member@postdot.local' }),
        })
    )
    expect(inviteRes.status).toBe(201)
    const { token: inviteToken } = (await inviteRes.json()) as { token: string }
    const memberCookie = await signUp('member@postdot.local', 'Regular Member')
    const acceptRes = await app.handle(
        new Request(`${baseURL}/api/access/invitations/accept`, {
            method: 'POST',
            headers: { 'content-type': 'application/json', cookie: memberCookie },
            body: JSON.stringify({ token: inviteToken }),
        })
    )
    expect(acceptRes.status).toBe(200)

    const createApiKey = async (cookie: string, actionAccess: readonly string[]) => {
        const response = await app.handle(
            new Request(`${baseURL}/api/api-keys`, {
                method: 'POST',
                headers: { 'content-type': 'application/json', cookie },
                body: JSON.stringify({
                    name: `key-${actionAccess.join('-')}`,
                    actionAccess,
                }),
            })
        )
        expect(response.status).toBe(201)
        const body = (await response.json()) as { token: string }
        return body.token
    }

    return {
        app,
        database,
        installationProblems,
        adminCookie,
        memberCookie,
        createApiKey,
        setHeld(value: boolean) {
            held = value
        },
        advanceTime(deltaMs: number) {
            clock += deltaMs
        },
    }
}

describe('diagnostics API routes and MCP tools', () => {
    test('enforces instance-admin access across session cookies and API keys', async () => {
        const fixture = await createFixture()
        const adminKey = await fixture.createApiKey(fixture.adminCookie, ['instance:admin'])
        const readKey = await fixture.createApiKey(fixture.adminCookie, ['project:read'])
        const memberKey = await fixture.createApiKey(fixture.memberCookie, ['project:read'])

        const endpoints: Array<readonly [string, string]> = [
            ['POST', '/api/diagnostics/checks'],
            ['GET', '/api/diagnostics/problems'],
            ['GET', '/api/diagnostics/report'],
        ]

        // Unauthenticated -> 401
        for (const [method, path] of endpoints) {
            const res = await fixture.app.handle(new Request(`${baseURL}${path}`, { method }))
            expect(res.status).toBe(401)
        }

        // Non-admin session -> 403
        for (const [method, path] of endpoints) {
            const res = await fixture.app.handle(
                new Request(`${baseURL}${path}`, {
                    method,
                    headers: { cookie: fixture.memberCookie },
                })
            )
            expect(res.status).toBe(403)
        }

        // Non-admin API keys (missing instance:admin capability) -> 403
        for (const token of [readKey, memberKey]) {
            for (const [method, path] of endpoints) {
                const res = await fixture.app.handle(
                    new Request(`${baseURL}${path}`, {
                        method,
                        headers: { authorization: `Bearer ${token}` },
                    })
                )
                expect(res.status).toBe(403)
            }
        }

        // Admin session -> 200
        for (const [method, path] of endpoints) {
            const res = await fixture.app.handle(
                new Request(`${baseURL}${path}`, {
                    method,
                    headers: { cookie: fixture.adminCookie },
                })
            )
            expect(res.status).toBe(200)
        }

        // Admin API key with instance:admin -> 200
        for (const [method, path] of endpoints) {
            const res = await fixture.app.handle(
                new Request(`${baseURL}${path}`, {
                    method,
                    headers: { authorization: `Bearer ${adminKey}` },
                })
            )
            expect(res.status).toBe(200)
        }
    })

    test('paginates recent problems, validates cursors, and returns plain-text report with attachment headers', async () => {
        const fixture = await createFixture()
        for (let index = 1; index <= 3; index += 1) {
            fixture.advanceTime(1_000)
            await fixture.installationProblems.record({
                source: 'worker',
                code: `worker_error_${index}`,
                message: `Background worker failed on attempt ${index}.`,
            })
        }

        const page1Res = await fixture.app.handle(
            new Request(`${baseURL}/api/diagnostics/problems?limit=2`, {
                headers: { cookie: fixture.adminCookie },
            })
        )
        expect(page1Res.status).toBe(200)
        const page1 = (await page1Res.json()) as {
            items: Array<{ code: string }>
            nextCursor: string | null
        }
        expect(page1.items.map(item => item.code)).toEqual(['worker_error_3', 'worker_error_2'])
        expect(page1.nextCursor).not.toBeNull()

        const page2Res = await fixture.app.handle(
            new Request(
                `${baseURL}/api/diagnostics/problems?limit=2&before=${encodeURIComponent(page1.nextCursor!)}`,
                { headers: { cookie: fixture.adminCookie } }
            )
        )
        expect(page2Res.status).toBe(200)
        const page2 = (await page2Res.json()) as {
            items: Array<{ code: string }>
            nextCursor: string | null
        }
        expect(page2.items.map(item => item.code)).toEqual(['worker_error_1'])
        expect(page2.nextCursor).toBeNull()

        const invalidCursorRes = await fixture.app.handle(
            new Request(`${baseURL}/api/diagnostics/problems?before=not-a-valid-cursor`, {
                headers: { cookie: fixture.adminCookie },
            })
        )
        expect(invalidCursorRes.status).toBe(400)

        const reportRes = await fixture.app.handle(
            new Request(`${baseURL}/api/diagnostics/report`, {
                headers: { cookie: fixture.adminCookie },
            })
        )
        expect(reportRes.status).toBe(200)
        expect(reportRes.headers.get('content-type')).toBe('text/plain; charset=utf-8')
        expect(reportRes.headers.get('content-disposition')).toBe(
            'attachment; filename="postdot-diagnostics-2026-11-19.txt"'
        )
        const reportText = await reportRes.text()
        expect(reportText).toContain('Postdot Diagnostics Report')
        expect(reportText).toContain('worker_error_3')
    })

    test('permits diagnostics endpoints during recovery hold', async () => {
        const fixture = await createFixture()
        fixture.setHeld(true)
        const checksRes = await fixture.app.handle(
            new Request(`${baseURL}/api/diagnostics/checks`, {
                method: 'POST',
                headers: { cookie: fixture.adminCookie },
            })
        )
        expect(checksRes.status).toBe(200)
        const body = (await checksRes.json()) as {
            checks: Array<{ id: string; status: string }>
        }
        expect(body.checks.find(check => check.id === 'recovery_hold')?.status).toBe('warning')

        const reportRes = await fixture.app.handle(
            new Request(`${baseURL}/api/diagnostics/report`, {
                headers: { cookie: fixture.adminCookie },
            })
        )
        expect(reportRes.status).toBe(200)
    })

    test('exposes read-only non-confirm diagnostics tools via MCP only to instance:admin API keys', async () => {
        const fixture = await createFixture()
        await fixture.installationProblems.record({
            source: 'webhook',
            code: 'webhook_paused',
            message: 'A webhook was paused after 3 days of delivery failures.',
        })

        const adminKey = await fixture.createApiKey(fixture.adminCookie, ['instance:admin'])
        const readKey = await fixture.createApiKey(fixture.adminCookie, ['project:read'])

        const connectMcp = async (token: string) => {
            const client = new Client({ name: 'diag-mcp-test', version: '1.0.0' })
            const transport = new StreamableHTTPClientTransport(
                new URL(`${baseURL}/mcp?tools=all`),
                {
                    requestInit: { headers: { authorization: `Bearer ${token}` } },
                    fetch: (input, init) => fixture.app.handle(new Request(input as string, init)),
                }
            )
            await client.connect(transport)
            return client
        }

        const readClient = await connectMcp(readKey)
        const readTools = (await readClient.listTools()).tools.map(tool => tool.name)
        expect(readTools).not.toContain('run_diagnostic_checks')
        expect(readTools).not.toContain('list_diagnostic_problems')
        expect(readTools).not.toContain('get_diagnostics_report')

        const adminClient = await connectMcp(adminKey)
        const adminTools = (await adminClient.listTools()).tools
        const checksTool = adminTools.find(tool => tool.name === 'run_diagnostic_checks')
        const problemsTool = adminTools.find(tool => tool.name === 'list_diagnostic_problems')
        const reportTool = adminTools.find(tool => tool.name === 'get_diagnostics_report')

        expect(checksTool?.annotations?.readOnlyHint).toBe(true)
        expect(checksTool?.annotations?.destructiveHint).toBe(false)
        expect(
            'confirm' in ((checksTool?.inputSchema.properties ?? {}) as Record<string, unknown>)
        ).toBe(false)
        expect(problemsTool?.annotations?.readOnlyHint).toBe(true)
        expect(reportTool?.annotations?.readOnlyHint).toBe(true)

        const checksCall = await adminClient.callTool({
            name: 'run_diagnostic_checks',
            arguments: {},
        })
        expect(checksCall.isError).toBe(false)
        const checksText = (checksCall.content as Array<{ text: string }>)[0]!.text
        expect(JSON.parse(checksText).checks).toBeArray()

        const problemsCall = await adminClient.callTool({
            name: 'list_diagnostic_problems',
            arguments: { limit: 10 },
        })
        expect(problemsCall.isError).toBe(false)
        const problemsText = (problemsCall.content as Array<{ text: string }>)[0]!.text
        expect(JSON.parse(problemsText).items[0].code).toBe('webhook_paused')

        const reportCall = await adminClient.callTool({
            name: 'get_diagnostics_report',
            arguments: {},
        })
        expect(reportCall.isError).toBe(false)
        const reportText = (reportCall.content as Array<{ text: string }>)[0]!.text
        expect(reportText).toContain('Postdot Diagnostics Report')
    })
})
