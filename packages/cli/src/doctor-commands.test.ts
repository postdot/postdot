import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { compareServerVersion, minimumServerVersion } from './compatibility'
import { CliError } from './errors'
import { createProgram } from './program'

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

const accessKeyGrant = {
    kind: 'api_key',
    keyId: 'key-1',
    name: 'Deploy',
    projectAccess: 'all',
    actionAccess: [
        'project:read',
        'project:manage',
        'publication:manage',
        'media:manage',
        'webhook:manage',
    ],
    isInstanceAdmin: false,
}

const projectsPayload = {
    projects: [
        { id: 'proj-1', name: 'One' },
        { id: 'proj-2', name: 'Two' },
        { id: 'proj-3', name: 'Three' },
    ],
}

function healthyRoutes(url: URL) {
    if (url.pathname === '/health') return jsonResponse({ status: 'ok' })
    if (url.pathname === '/api/version') return jsonResponse({ version: '0.2.0', revision: 'abc' })
    if (url.pathname === '/api/access/key') return jsonResponse(accessKeyGrant)
    if (url.pathname === '/api/projects') return jsonResponse(projectsPayload)
    return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
}

interface RecordedCall {
    readonly call: string
    readonly authorization: string | null
}

interface Harness {
    readonly calls: RecordedCall[]
    run(args: string[]): Promise<{ readonly stdout: string; readonly failure: unknown }>
}

const previousKey = process.env.POSTDOT_API_KEY
beforeAll(() => {
    process.env.POSTDOT_API_KEY = 'postdot_pat_doctor'
})
afterAll(() => {
    if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
    else process.env.POSTDOT_API_KEY = previousKey
})

async function runDoctor(dir: string, origin: string, args: string[]) {
    let stdout = ''
    const originalWrite = process.stdout.write
    process.stdout.write = ((chunk: string | Uint8Array) => {
        stdout += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
        return true
    }) as typeof process.stdout.write
    try {
        await createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
            ['--config-dir', join(dir, 'config'), '--base-url', origin, ...args],
            { from: 'user' }
        )
        return { stdout, failure: null }
    } catch (failure) {
        return { stdout, failure }
    } finally {
        process.stdout.write = originalWrite
    }
}

async function withDoctor(
    respond: (url: URL) => Response,
    scenario: (harness: Harness) => Promise<void>
) {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-doctor-'))
    const calls: RecordedCall[] = []
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch(request) {
            const url = new URL(request.url)
            calls.push({
                call: `${request.method} ${url.pathname}`,
                authorization: request.headers.get('authorization'),
            })
            return respond(url)
        },
    })
    try {
        await scenario({
            calls,
            run: args => runDoctor(dir, server.url.origin, args),
        })
    } finally {
        server.stop(true)
        rmSync(dir, { recursive: true, force: true })
    }
}

const doctorCalls = ['GET /health', 'GET /api/version', 'GET /api/access/key', 'GET /api/projects']

test('doctor reports four passing checks in order and exits clean', async () => {
    await withDoctor(healthyRoutes, async harness => {
        const { stdout, failure } = await harness.run(['doctor'])

        expect(failure).toBeNull()
        expect(stdout).toContain('Postdot doctor')
        expect(stdout).toContain('Server     reachable (Postdot 0.2.0)')
        expect(stdout).toContain('Version    server 0.2.0, CLI supports 0.2.0 and later')
        expect(stdout).toContain(
            'Key        API key Deploy, all projects, prepares and asks, 5 actions (project:read, project:manage, publication:manage, media:manage, ...)'
        )
        expect(stdout).toContain('Read call  3 projects reachable')
        expect(stdout).toContain('All 4 checks passed.')
        expect(stdout).not.toContain('Fix:')
        expect(harness.calls.map(call => call.call)).toEqual(doctorCalls)
        // Liveness and the release answer without a credential, so the key goes only where it is
        // needed.
        expect(harness.calls[0]?.authorization).toBeNull()
        expect(harness.calls[1]?.authorization).toBeNull()
        expect(harness.calls.slice(2).map(call => call.authorization)).toEqual([
            'Bearer postdot_pat_doctor',
            'Bearer postdot_pat_doctor',
        ])
    })
})

test('doctor fails an older server and names the version fix', async () => {
    await withDoctor(
        url =>
            url.pathname === '/api/version'
                ? jsonResponse({ version: '0.1.9', revision: null })
                : healthyRoutes(url),
        async harness => {
            const { stdout, failure } = await harness.run(['doctor'])

            expect(failure).toBeInstanceOf(CliError)
            expect(failure).toMatchObject({ code: 'doctor_failed', exitCode: 1 })
            expect(stdout).toContain('Version    server 0.1.9 is older than the 0.2.0 minimum')
            expect(stdout).toContain('Fix: upgrade the server to Postdot 0.2.0 or later.')
            expect(stdout).toContain('1 of 4 checks failed.')
            expect(harness.calls.map(call => call.call)).toEqual(doctorCalls)
        }
    )
})

test('doctor warns about an unversioned server and exits zero', async () => {
    await withDoctor(
        url =>
            url.pathname === '/api/version'
                ? jsonResponse({ version: null, revision: 'abc' })
                : healthyRoutes(url),
        async harness => {
            const { stdout, failure } = await harness.run(['doctor'])

            expect(failure).toBeNull()
            expect(stdout).toContain(
                'Version    server reports no version (source or edge build); CLI supports 0.2.0 and later'
            )
            expect(stdout).toContain('All 4 checks passed.')
            expect(harness.calls.map(call => call.call)).toEqual(doctorCalls)

            const warned = await harness.run(['--json', 'doctor'])
            expect(warned.failure).toBeNull()
            const report = JSON.parse(warned.stdout)
            expect(report.ok).toBe(true)
            expect(report.checks[1]).toEqual({
                id: 'version',
                status: 'warn',
                summary:
                    'server reports no version (source or edge build); CLI supports 0.2.0 and later',
                fix: null,
            })
        }
    )
})

test('doctor fails a rejected key with a key fix and still runs the read check', async () => {
    await withDoctor(
        url =>
            url.pathname === '/api/access/key'
                ? jsonResponse(
                      { error: { code: 'unauthenticated', message: 'This API key is not valid.' } },
                      401
                  )
                : healthyRoutes(url),
        async harness => {
            const { stdout, failure } = await harness.run(['doctor'])

            expect(failure).toBeInstanceOf(CliError)
            expect(failure).toMatchObject({ code: 'doctor_failed', exitCode: 1 })
            expect(stdout).toContain('authentication failed (This API key is not valid.)')
            expect(stdout).toContain('Fix: create a key in Studio under Preferences, API keys')
            expect(stdout).toContain('Read call  3 projects reachable')
            expect(stdout).toContain('1 of 4 checks failed.')
            expect(harness.calls.map(call => call.call)).toEqual(doctorCalls)
        }
    )
})

test('doctor reports a missing server response for every check', async () => {
    const probe = Bun.serve({ hostname: '127.0.0.1', port: 0, fetch: () => new Response(null) })
    const origin = probe.url.origin
    probe.stop(true)
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-doctor-'))
    try {
        const { stdout, failure } = await runDoctor(dir, origin, ['--timeout-ms', '2000', 'doctor'])

        expect(failure).toBeInstanceOf(CliError)
        expect(failure).toMatchObject({ code: 'doctor_failed', exitCode: 1 })
        expect(stdout.match(/no response from the server/g)).toHaveLength(4)
        expect(stdout).not.toContain('submitted write')
        expect(stdout).toContain('4 of 4 checks failed.')
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test('doctor finds a healthy server and its release with no credential', async () => {
    const savedKey = process.env.POSTDOT_API_KEY
    delete process.env.POSTDOT_API_KEY
    try {
        await withDoctor(healthyRoutes, async harness => {
            const { stdout, failure } = await harness.run(['doctor'])

            // The key checks fail, as they must; the two public checks still pass, so a healthy
            // server is never reported as broken just because no key is configured.
            expect(failure).toBeInstanceOf(CliError)
            expect(failure).toMatchObject({ code: 'doctor_failed', exitCode: 1 })
            expect(stdout).toContain('Server     reachable (Postdot 0.2.0)')
            expect(stdout).toContain('Version    server 0.2.0, CLI supports 0.2.0 and later')
            expect(stdout).toContain('2 of 4 checks failed.')
            expect(stdout).not.toContain('no response from the server')
            expect(stdout).not.toContain('Version    authentication failed')
            expect(harness.calls.map(call => call.call)).toEqual([
                'GET /health',
                'GET /api/version',
            ])
            expect(harness.calls.map(call => call.authorization)).toEqual([null, null])
        })
    } finally {
        if (savedKey !== undefined) process.env.POSTDOT_API_KEY = savedKey
    }
})

test('doctor names a refused capability instead of a bad key', async () => {
    await withDoctor(
        url =>
            url.pathname === '/api/access/key'
                ? jsonResponse(
                      {
                          error: {
                              code: 'forbidden',
                              message: 'This key has no role on the installation.',
                          },
                      },
                      403
                  )
                : healthyRoutes(url),
        async harness => {
            const { stdout, failure } = await harness.run(['doctor'])

            expect(failure).toBeInstanceOf(CliError)
            expect(failure).toMatchObject({ code: 'doctor_failed', exitCode: 1 })
            expect(stdout).toContain(
                'this key lacks the capability or role this check needs (This key has no role on the installation.)'
            )
            expect(stdout).not.toContain('authentication failed')
            expect(stdout).toContain('1 of 4 checks failed.')
        }
    )
})

test('doctor tells what the key itself may do, not what its owner may do', async () => {
    const told = async (grant: Record<string, unknown>) => {
        let shown = ''
        await withDoctor(
            url =>
                url.pathname === '/api/access/key'
                    ? jsonResponse({ ...accessKeyGrant, isInstanceAdmin: true, ...grant })
                    : healthyRoutes(url),
            async harness => {
                const { stdout, failure } = await harness.run(['doctor'])
                expect(failure).toBeNull()
                shown = stdout
            }
        )
        return shown
    }
    // Servers before 0.14 answer with the role of the owner.
    const limited = await told({ actionAccess: ['project:read', 'publication:manage'] })
    expect(limited).toContain('prepares and asks')
    expect(limited).not.toContain('administer')
    expect(await told({ actionAccess: 'all', projectAccess: ['project-1'] })).not.toContain(
        'can administer'
    )
    expect(await told({ actionAccess: 'all', projectAccess: 'all' })).toContain(
        'plans and publishes, with administration, all actions, can administer the installation'
    )
})

test('doctor --json prints one object whose ok matches the outcome', async () => {
    await withDoctor(healthyRoutes, async harness => {
        const passed = await harness.run(['--json', 'doctor'])
        expect(passed.failure).toBeNull()
        expect(passed.stdout.trimEnd().split('\n')).toHaveLength(1)
        const report = JSON.parse(passed.stdout)
        expect(report.ok).toBe(true)
        expect(report.checks.map((check: { id: string }) => check.id)).toEqual([
            'server',
            'version',
            'key',
            'read',
        ])
        for (const check of report.checks) {
            expect(check).toHaveProperty('status')
            expect(check).toHaveProperty('summary')
            expect(check).toHaveProperty('fix')
        }
        expect(report.checks[0].summary).toBe('reachable (Postdot 0.2.0)')
        expect(report.checks[3].summary).toBe('3 projects reachable')
    })

    await withDoctor(
        url =>
            url.pathname === '/api/version'
                ? jsonResponse({ version: '0.1.9', revision: null })
                : healthyRoutes(url),
        async harness => {
            const failed = await harness.run(['--json', 'doctor'])
            expect(failed.failure).toBeInstanceOf(CliError)
            expect(failed.failure).toMatchObject({ code: 'doctor_failed', exitCode: 1 })
            expect(failed.stdout.trimEnd().split('\n')).toHaveLength(1)
            const report = JSON.parse(failed.stdout)
            expect(report.ok).toBe(false)
            expect(report.checks).toHaveLength(4)
            expect(report.checks[1].status).toBe('fail')
            expect(report.checks[1].fix).toBe('upgrade the server to Postdot 0.2.0 or later.')
        }
    )
})

test('server version comparison applies the floor, prereleases and unversioned builds', () => {
    expect(minimumServerVersion).toBe('0.2.0')
    expect(compareServerVersion('0.2.0')).toEqual({
        status: 'pass',
        detail: 'server 0.2.0, CLI supports 0.2.0 and later',
    })
    expect(compareServerVersion('0.10.0')).toEqual({
        status: 'pass',
        detail: 'server 0.10.0, CLI supports 0.2.0 and later',
    })
    expect(compareServerVersion('0.1.9')).toEqual({
        status: 'fail',
        detail: 'server 0.1.9 is older than the 0.2.0 minimum',
    })
    expect(compareServerVersion('0.3.0-alpha.1')).toEqual({
        status: 'warn',
        detail: 'server 0.3.0-alpha.1 is a prerelease; CLI supports 0.2.0 and later',
    })
    expect(compareServerVersion(null)).toEqual({
        status: 'warn',
        detail: 'server reports no version (source or edge build); CLI supports 0.2.0 and later',
    })
    expect(compareServerVersion('edge build')).toEqual({
        status: 'warn',
        detail: 'server version edge build is not a release; CLI supports 0.2.0 and later',
    })
})
