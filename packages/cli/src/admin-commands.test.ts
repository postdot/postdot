import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { completionCandidates } from './completion'
import { mockCliApi } from './mock-cli-api'
import { cliCoveredOperationIds } from './operation-parity'
import { createProgram } from './program'

function jsonResponse(body: unknown, status = 200) {
    return new Response(JSON.stringify(body), {
        status,
        headers: { 'content-type': 'application/json' },
    })
}

async function withMockServer<T>(
    handler: (request: Request, url: URL) => Response | Promise<Response>,
    fn: (origin: string) => Promise<T>
) {
    using api = mockCliApi({
        fetch(request) {
            return handler(request, new URL(request.url))
        },
    })
    return await fn(api.origin)
}

test('completes SPEC-012 administrative commands and validates capabilities before HTTP calls', async () => {
    const program = createProgram({ jsonErrors: true })
    expect(completionCandidates(program, ['postdot', 'ins'], 1)).toEqual(['instance'])
    expect(completionCandidates(program, ['postdot', 'instance', ''], 2)).toEqual([
        'bootstrap',
        'health',
        'help',
        'readiness',
        'recovery-status',
        'retirements',
        'status',
        'version',
    ])
    expect(completionCandidates(program, ['postdot', 'access', ''], 2)).toEqual([
        'help',
        'invitations',
        'members',
        'summary',
    ])
    expect(completionCandidates(program, ['postdot', 'settings', ''], 2)).toEqual([
        'assistant',
        'browser-access',
        'composer-assist',
        'email',
        'error-reporting',
        'gif',
        'help',
        'labs',
        'media',
        'provider-applications',
        'recovery',
        'security',
        'single-sign-on',
        'trash',
        'updates',
        'usage-telemetry',
    ])
    expect(completionCandidates(program, ['postdot', 'settings', 'assistant', ''], 3)).toEqual([
        'budgets',
        'connections',
        'get',
        'guideline-limits',
        'help',
        'memory',
        'models',
        'set',
        'transcription',
        'usage',
        'web-search',
    ])
    expect(
        completionCandidates(program, ['postdot', 'settings', 'provider-applications', ''], 3)
    ).toEqual(['create', 'help', 'list', 'update', 'usage'])
    for (const flag of [
        '--quote-posts',
        '--metered-reads',
        '--community-management',
        '--member-feed-read',
    ]) {
        expect(
            completionCandidates(
                program,
                ['postdot', 'settings', 'provider-applications', 'update', flag, ''],
                5
            )
        ).toEqual(['on', 'off'])
    }
    for (const provider of ['x', 'linkedin']) {
        expect(completionCandidates(program, ['postdot', 'analytics', provider, ''], 3)).toEqual([
            'collect',
            'help',
            'history',
            'latest',
        ])
    }
    expect(
        completionCandidates(program, ['postdot', 'settings', 'assistant', 'connections', ''], 4)
    ).toEqual(['add', 'delete', 'help', 'list', 'remove', 'test', 'update'])
    expect(
        completionCandidates(
            program,
            ['postdot', 'settings', 'assistant', 'connections', 'add', '--server'],
            5
        )
    ).toEqual(['--server-url'])
    expect(
        completionCandidates(
            program,
            ['postdot', 'settings', 'assistant', 'transcription', 'set', '--server'],
            5
        )
    ).toEqual(['--server-url'])

    await expect(
        program.parseAsync(
            ['api-keys', 'create', '--name', 'Invalid', '--actions', 'project:read,not:real'],
            { from: 'user' }
        )
    ).rejects.toMatchObject({ code: 'commander.invalidArgument' })
})

async function captureStdout(run: () => Promise<unknown>): Promise<string> {
    let buffer = ''
    const original = process.stdout.write.bind(process.stdout)
    process.stdout.write = ((chunk: string | Uint8Array) => {
        buffer += typeof chunk === 'string' ? chunk : Buffer.from(chunk).toString('utf8')
        return true
    }) as typeof process.stdout.write
    try {
        await run()
        return buffer
    } finally {
        process.stdout.write = original
    }
}

test('instance bootstrap reads secrets from files cleanly and sends X-Postdot-Bootstrap-Token', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-admin-'))
    const configDir = join(dir, 'config')
    const tokenFile = join(dir, 'bootstrap-token')
    const passwordFile = join(dir, 'admin-password')
    writeFileSync(tokenFile, '  bootstrap-secret-123  \n')
    writeFileSync(passwordFile, 'admin-password-with-length\n')

    const seen: Array<{ path: string; header: string | null; body: unknown }> = []
    try {
        await withMockServer(
            async (request, url) => {
                if (url.pathname === '/api/instance/status') {
                    return jsonResponse({ setupAvailable: true, bootstrapMode: 'token_required' })
                }
                if (url.pathname === '/api/instance/bootstrap') {
                    seen.push({
                        path: url.pathname,
                        header: request.headers.get('x-postdot-bootstrap-token'),
                        body: await request.json(),
                    })
                    return jsonResponse(
                        {
                            user: {
                                id: 'user-1',
                                email: 'dot@postdot.local',
                                name: 'Dot Agent',
                            },
                            instance: {
                                id: 'default',
                                state: 'claimed',
                                claimedByUserId: 'user-1',
                                claimedAt: 1_800_000_000_000,
                                updatedAt: 1_800_000_000_000,
                            },
                            apiKey: {
                                key: {
                                    id: 'key-1',
                                    name: 'Bootstrap Key',
                                    tokenPrefix: 'postdot_pat_boot',
                                    projectAccess: 'all',
                                    actionAccess: ['project:read', 'instance:admin'],
                                    expiresAt: null,
                                    createdAt: 1_800_000_000_000,
                                    updatedAt: 1_800_000_000_000,
                                },
                                token: 'postdot_pat_boot_secret',
                            },
                        },
                        201
                    )
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const statusOut = await captureStdout(() =>
                    createProgram({ jsonErrors: true }).parseAsync(
                        [
                            '--config-dir',
                            configDir,
                            '--base-url',
                            origin,
                            '--json',
                            'instance',
                            'status',
                        ],
                        { from: 'user' }
                    )
                )
                expect(JSON.parse(statusOut)).toEqual({
                    setupAvailable: true,
                    bootstrapMode: 'token_required',
                })

                const bootOut = await captureStdout(() =>
                    createProgram({ jsonErrors: true }).parseAsync(
                        [
                            '--config-dir',
                            configDir,
                            '--base-url',
                            origin,
                            '--json',
                            'instance',
                            'bootstrap',
                            '--name',
                            'Dot Agent',
                            '--email',
                            'dot@postdot.local',
                            '--password-file',
                            passwordFile,
                            '--bootstrap-token-file',
                            tokenFile,
                            '--issue-api-key',
                            '--api-key-name',
                            'Bootstrap Key',
                            '--actions',
                            'project:read,instance:admin',
                        ],
                        { from: 'user' }
                    )
                )
                expect(cliCoveredOperationIds).toEqual(
                    expect.arrayContaining(['getInstanceSetupStatus', 'bootstrapInstance'])
                )
                expect(seen).toEqual([
                    {
                        path: '/api/instance/bootstrap',
                        header: 'bootstrap-secret-123',
                        body: {
                            name: 'Dot Agent',
                            email: 'dot@postdot.local',
                            password: 'admin-password-with-length',
                            apiKey: {
                                name: 'Bootstrap Key',
                                actionAccess: ['project:read', 'instance:admin'],
                            },
                        },
                    },
                ])
                expect(JSON.parse(bootOut).apiKey.token).toBe('postdot_pat_boot_secret')
            }
        )
    } finally {
        rmSync(dir, { recursive: true, force: true })
    }
})

test('admin commands operate access, api-keys, workspaces, and settings with Bearer token', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-admin-env-'))
    const configDir = join(dir, 'config')
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin_key'

    const calls: string[] = []
    try {
        await withMockServer(
            async (request, url) => {
                calls.push(`${request.method} ${url.pathname}`)
                expect(request.headers.get('authorization')).toBe('Bearer postdot_pat_admin_key')
                if (request.method === 'GET' && url.pathname === '/api/access') {
                    return jsonResponse({
                        instance: {
                            id: 'default',
                            state: 'claimed',
                            claimedByUserId: 'user-1',
                            claimedAt: 1_800_000_000_000,
                            updatedAt: 1_800_000_000_000,
                        },
                        membership: {
                            id: 'm-1',
                            userId: 'user-1',
                            email: 'admin@postdot.local',
                            name: 'Admin',
                            role: 'admin',
                            state: 'enabled',
                            createdAt: 1_800_000_000_000,
                            updatedAt: 1_800_000_000_000,
                        },
                        isAdmin: true,
                    })
                }
                if (
                    request.method === 'DELETE' &&
                    url.pathname === '/api/access/invitations/inv-1'
                ) {
                    return jsonResponse({
                        invitation: {
                            id: 'inv-1',
                            targetEmail: 'bob@postdot.local',
                            instanceRole: 'member',
                            state: 'revoked',
                            createdByUserId: 'user-1',
                            expiresAt: 1_800_100_000_000,
                            acceptedAt: null,
                            acceptedByUserId: null,
                            revokedAt: 1_800_000_010_000,
                            createdAt: 1_800_000_000_000,
                            updatedAt: 1_800_000_010_000,
                        },
                    })
                }
                if (request.method === 'PATCH' && url.pathname === '/api/api-keys/key-1') {
                    return jsonResponse({
                        key: {
                            id: 'key-1',
                            name: 'Renamed',
                            tokenPrefix: 'postdot_pat_123',
                            projectAccess: 'all',
                            actionAccess: ['project:read', 'api_key:manage'],
                            expiresAt: null,
                            createdAt: 1_800_000_000_000,
                            updatedAt: 1_800_000_010_000,
                        },
                    })
                }
                if (request.method === 'GET' && url.pathname === '/api/workspaces') {
                    expect(url.searchParams.get('includeArchived')).toBe('true')
                    return jsonResponse({ workspaces: [] })
                }
                if (request.method === 'POST' && url.pathname === '/api/workspaces') {
                    return jsonResponse({ workspace: { id: 'ws-2', name: 'Ops' } }, 201)
                }
                if (request.method === 'POST' && url.pathname === '/api/settings/recovery/resume') {
                    return jsonResponse({ held: false, hold: null })
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', configDir, '--base-url', origin, '--json', ...args],
                        { from: 'user' }
                    )
                await run(['access', 'summary'])
                await run(['access', 'invitations', 'revoke', '--invitation', 'inv-1'])
                await run([
                    'api-keys',
                    'update',
                    '--key-id',
                    'key-1',
                    '--name',
                    'Renamed',
                    '--actions',
                    'project:read,api_key:manage',
                    '--no-expiry',
                ])
                await run(['workspaces', 'list', '--include-archived'])
                await run(['workspaces', 'create', '--name', 'Ops'])
                await run([
                    'settings',
                    'recovery',
                    'resume',
                    '--token',
                    'hold-token-1',
                    '--confirm',
                ])
                expect(calls).toEqual([
                    'GET /api/access',
                    'DELETE /api/access/invitations/inv-1',
                    'PATCH /api/api-keys/key-1',
                    'GET /api/workspaces',
                    'POST /api/workspaces',
                    'POST /api/settings/recovery/resume',
                ])
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('projects, channels, and workspaces website and identity image commands call the expected endpoints', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-identity-'))
    const configDir = join(dir, 'config')
    const imageFile = join(dir, 'avatar.png')
    writeFileSync(
        imageFile,
        Buffer.from(
            'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aX1sAAAAASUVORK5CYII=',
            'base64'
        )
    )
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_test_token'
    const calls: string[] = []

    try {
        await withMockServer(
            async (request, url) => {
                calls.push(`${request.method} ${url.pathname}${url.search}`)
                if (url.pathname.startsWith('/api/projects/proj-1/channels/chan-1')) {
                    return jsonResponse({
                        channel: {
                            id: 'chan-1',
                            websiteUrl: 'https://example.com',
                            imageUrl: `/api/identity-images/${'a'.repeat(64)}`,
                        },
                    })
                }
                if (url.pathname.startsWith('/api/projects/proj-1')) {
                    return jsonResponse({
                        project: {
                            id: 'proj-1',
                            websiteUrl: 'https://example.com',
                            imageUrl: `/api/identity-images/${'b'.repeat(64)}`,
                        },
                    })
                }
                if (url.pathname.startsWith('/api/workspaces/ws-1')) {
                    return jsonResponse({
                        workspace: {
                            id: 'ws-1',
                            websiteUrl: 'https://example.com',
                            imageUrl: `/api/identity-images/${'c'.repeat(64)}`,
                        },
                    })
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', configDir, '--base-url', origin, '--json', ...args],
                        { from: 'user' }
                    )
                await run([
                    'projects',
                    'set-website',
                    '--project',
                    'proj-1',
                    '--url',
                    'https://example.com',
                ])
                await run(['projects', 'upload-image', '--project', 'proj-1', '--file', imageFile])
                await run([
                    'projects',
                    'import-image-url',
                    '--project',
                    'proj-1',
                    '--url',
                    'https://example.com/logo.png',
                ])
                await run(['projects', 'use-website-icon', '--project', 'proj-1'])
                await run(['projects', 'remove-image', '--project', 'proj-1'])

                await run(['workspaces', 'set-website', '--workspace', 'ws-1', '--clear'])
                await run([
                    'workspaces',
                    'upload-image',
                    '--workspace',
                    'ws-1',
                    '--file',
                    imageFile,
                ])
                await run([
                    'workspaces',
                    'import-image-url',
                    '--workspace',
                    'ws-1',
                    '--url',
                    'https://example.com/logo.png',
                ])
                await run(['workspaces', 'use-website-icon', '--workspace', 'ws-1'])
                await run(['workspaces', 'remove-image', '--workspace', 'ws-1'])

                await run([
                    'channels',
                    'set-website',
                    '--project',
                    'proj-1',
                    '--channel',
                    'chan-1',
                    '--url',
                    'https://example.com',
                    '--expected-revision',
                    '2',
                ])
                await run([
                    'channels',
                    'upload-image',
                    '--project',
                    'proj-1',
                    '--channel',
                    'chan-1',
                    '--file',
                    imageFile,
                    '--expected-revision',
                    '3',
                ])
                await run([
                    'channels',
                    'import-image-url',
                    '--project',
                    'proj-1',
                    '--channel',
                    'chan-1',
                    '--url',
                    'https://example.com/logo.png',
                    '--expected-revision',
                    '4',
                ])
                await run([
                    'channels',
                    'use-website-icon',
                    '--project',
                    'proj-1',
                    '--channel',
                    'chan-1',
                    '--expected-revision',
                    '5',
                ])
                await run([
                    'channels',
                    'remove-image',
                    '--project',
                    'proj-1',
                    '--channel',
                    'chan-1',
                    '--expected-revision',
                    '6',
                ])

                expect(calls).toEqual([
                    'PUT /api/projects/proj-1/website',
                    'POST /api/projects/proj-1/image',
                    'POST /api/projects/proj-1/image/url',
                    'POST /api/projects/proj-1/image/favicon',
                    'DELETE /api/projects/proj-1/image',
                    'PUT /api/workspaces/ws-1/website',
                    'POST /api/workspaces/ws-1/image',
                    'POST /api/workspaces/ws-1/image/url',
                    'POST /api/workspaces/ws-1/image/favicon',
                    'DELETE /api/workspaces/ws-1/image',
                    'PUT /api/projects/proj-1/channels/chan-1/website',
                    'POST /api/projects/proj-1/channels/chan-1/image?expectedRevision=3',
                    'POST /api/projects/proj-1/channels/chan-1/image/url',
                    'POST /api/projects/proj-1/channels/chan-1/image/favicon?expectedRevision=5',
                    'DELETE /api/projects/proj-1/channels/chan-1/image?expectedRevision=6',
                ])
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings assistant transcription keeps omitted values and reads the key from a file', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-dictation-'))
    const keyFile = join(dir, 'transcription-key')
    writeFileSync(keyFile, 'sk-dictation\n')
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const bodies: unknown[] = []
    const current = {
        enabled: false,
        provider: 'openai-compatible',
        baseUrl: 'http://speaches:8000/v1',
        model: 'whisper-small',
        maxSeconds: 120,
        hasApiKey: false,
        source: 'database',
    }
    try {
        await withMockServer(
            async (request, url) => {
                if (url.pathname === '/api/settings/assistant/transcription') {
                    if (request.method === 'GET') return jsonResponse(current)
                    const body = (await request.json()) as Record<string, unknown>
                    bodies.push(body)
                    return jsonResponse({ ...current, ...body, hasApiKey: true, apiKey: undefined })
                }
                if (url.pathname === '/api/settings/assistant/transcription/test') {
                    bodies.push(await request.json())
                    return jsonResponse({ ok: false, message: 'Unknown model' })
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', dir, '--base-url', origin, '--json', ...args],
                        { from: 'user' }
                    )
                const shown = await captureStdout(() =>
                    run(['settings', 'assistant', 'transcription', 'get'])
                )
                expect(JSON.parse(shown)).toMatchObject({ model: 'whisper-small' })
                await captureStdout(() =>
                    run([
                        'settings',
                        'assistant',
                        'transcription',
                        'set',
                        '--enable',
                        '--max-seconds',
                        '60',
                        '--api-key-file',
                        keyFile,
                    ])
                )
                expect(bodies[0]).toEqual({
                    enabled: true,
                    provider: 'openai-compatible',
                    baseUrl: 'http://speaches:8000/v1',
                    model: 'whisper-small',
                    maxSeconds: 60,
                    apiKey: 'sk-dictation',
                })
                await expect(
                    run(['settings', 'assistant', 'transcription', 'test', '--model', 'other'])
                ).rejects.toMatchObject({ code: 'transcription_unreachable' })
                expect(bodies[1]).toMatchObject({ model: 'other', enabled: false })
                await expect(
                    run(['settings', 'assistant', 'transcription', 'set', '--provider', 'whisper'])
                ).rejects.toThrow(
                    'Provider must be one of openai-compatible, openai, groq, mistral.'
                )
                await captureStdout(() =>
                    run([
                        'settings',
                        'assistant',
                        'transcription',
                        'set',
                        '--server-url',
                        'http://other-speaches:8000/v1',
                    ])
                )
                expect(bodies[2]).toMatchObject({ baseUrl: 'http://other-speaches:8000/v1' })
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings assistant web-search matches the API and keeps omitted values', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-web-search-'))
    const keyFile = join(dir, 'search-key')
    writeFileSync(keyFile, 'tf-test-key-not-real\n')
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const bodies: unknown[] = []
    const current = {
        provider: 'tinyfish',
        searxngUrl: 'http://searxng:8080',
        searchesPerDay: 100,
        pageReadsPerDay: 300,
        hasApiKey: false,
        source: 'none',
    }
    try {
        await withMockServer(
            async (request, url) => {
                if (url.pathname === '/api/settings/assistant/web-search') {
                    if (request.method === 'GET') return jsonResponse(current)
                    const body = (await request.json()) as Record<string, unknown>
                    bodies.push(body)
                    return jsonResponse({ ...current, ...body, hasApiKey: true, apiKey: undefined })
                }
                if (url.pathname === '/api/settings/assistant/web-search/test') {
                    bodies.push(await request.json())
                    return jsonResponse({
                        ok: false,
                        code: 'payment_required',
                        message: 'No credits',
                    })
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', dir, '--base-url', origin, '--json', ...args],
                        { from: 'user' }
                    )
                const shown = await captureStdout(() =>
                    run(['settings', 'assistant', 'web-search', 'get'])
                )
                expect(JSON.parse(shown)).toEqual(current)
                await captureStdout(() =>
                    run([
                        'settings',
                        'assistant',
                        'web-search',
                        'set',
                        '--searches-per-day',
                        '40',
                        '--api-key-file',
                        keyFile,
                    ])
                )
                expect(bodies[0]).toEqual({
                    provider: 'tinyfish',
                    searxngUrl: 'http://searxng:8080',
                    searchesPerDay: 40,
                    apiKey: 'tf-test-key-not-real',
                })
                await expect(
                    run(['settings', 'assistant', 'web-search', 'test', '--provider', 'searxng'])
                ).rejects.toMatchObject({ code: 'web_search_unreachable' })
                expect(bodies[1]).toEqual({
                    provider: 'searxng',
                    searxngUrl: 'http://searxng:8080',
                })
                await expect(
                    run(['settings', 'assistant', 'web-search', 'set', '--provider', 'google'])
                ).rejects.toThrow('Provider must be one of tinyfish, searxng.')
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings assistant set updates general settings and rejects removed legacy flags', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-assistant-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const bodies: unknown[] = []
    const current = {
        enabled: true,
        defaultConnectionId: 'conn-1',
        defaultModel: 'qwen3:8b',
        provider: 'openai-compatible',
        baseUrl: 'http://ollama:11434/v1',
        model: 'qwen3:8b',
        models: [{ id: 'qwen3:8b' }],
        contextWindow: null,
        connections: [],
        limits: { maxRunning: 4, maxTurns: 12, answerTimeoutSeconds: 120, retentionDays: 90 },
        hasApiKey: false,
        source: 'database',
        memory: {
            enabled: true,
            entryCount: 0,
            maxEntriesAllProjects: 20,
            maxEntriesPerProject: 20,
            maxCharactersAllProjects: 2000,
            maxCharactersPerProject: 2000,
        },
    }
    try {
        await withMockServer(
            async (request, url) => {
                if (url.pathname === '/api/settings/assistant') {
                    if (request.method === 'GET') return jsonResponse(current)
                    const body = (await request.json()) as Record<string, unknown>
                    bodies.push(body)
                    return jsonResponse({ ...current, ...body })
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', dir, '--base-url', origin, '--json', ...args],
                        { from: 'user' }
                    )
                await captureStdout(() => run(['settings', 'assistant', 'set', '--max-turns', '8']))
                expect(bodies[0]).toEqual({
                    enabled: true,
                    defaultConnectionId: 'conn-1',
                    defaultModel: 'qwen3:8b',
                    limits: {
                        maxRunning: 4,
                        maxTurns: 8,
                        answerTimeoutSeconds: 120,
                        retentionDays: 90,
                    },
                })
                await expect(
                    run(['settings', 'assistant', 'set', '--provider', 'openai'])
                ).rejects.toMatchObject({ code: 'commander.unknownOption' })
                await expect(
                    run(['settings', 'assistant', 'set', '--server-url', 'http://vllm:8000/v1'])
                ).rejects.toMatchObject({ code: 'commander.unknownOption' })
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings assistant connections lists, adds, updates, tests and removes providers', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-assistant-conns-'))
    const keyFile = join(dir, 'provider-key')
    writeFileSync(keyFile, 'sk-cli-secret\n')
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const calls: { method: string; path: string; body?: unknown }[] = []
    let connections: {
        id: string
        provider: string
        label: string
        baseUrl: string
        enabled: boolean
        models: { id: string; note?: string }[]
        contextWindow: number | null
        hasApiKey: boolean
        conversationCount: number
        createdAt: number
        updatedAt: number
    }[] = [
        {
            id: 'conn-1',
            provider: 'openai',
            label: 'Team OpenAI',
            baseUrl: '',
            enabled: true,
            models: [{ id: 'gpt-5', note: 'Reasoning' }],
            contextWindow: null,
            hasApiKey: true,
            conversationCount: 2,
            createdAt: 100,
            updatedAt: 100,
        },
    ]
    const settingsPayload = () => ({
        enabled: true,
        defaultConnectionId: connections[0]?.id ?? '',
        defaultModel: connections[0]?.models[0]?.id ?? '',
        limits: { maxRunning: 4, maxTurns: 12, answerTimeoutSeconds: 120, retentionDays: 90 },
        connections,
        source: 'database',
        provider: connections[0]?.provider ?? 'openai-compatible',
        baseUrl: connections[0]?.baseUrl ?? '',
        model: connections[0]?.models[0]?.id ?? '',
        models: connections[0]?.models ?? [],
        contextWindow: null,
        hasApiKey: connections[0]?.hasApiKey ?? false,
    })
    try {
        await withMockServer(
            async (request, url) => {
                const body =
                    request.method === 'GET' || request.method === 'DELETE'
                        ? undefined
                        : await request.json()
                calls.push({ method: request.method, path: url.pathname, body })
                if (url.pathname === '/api/settings/assistant/connections') {
                    if (request.method === 'GET') {
                        return jsonResponse({
                            connections,
                            defaultConnectionId: connections[0]?.id ?? '',
                            defaultModel: connections[0]?.models[0]?.id ?? '',
                        })
                    }
                    if (request.method === 'POST') {
                        const input = body as Record<string, unknown>
                        const created = {
                            id: 'conn-2',
                            provider: String(input.provider),
                            label: String(input.label ?? ''),
                            baseUrl: String(input.baseUrl ?? ''),
                            enabled: input.enabled !== false,
                            models: (input.models as { id: string; note?: string }[]) ?? [],
                            contextWindow: (input.contextWindow as number | null) ?? null,
                            hasApiKey: typeof input.apiKey === 'string',
                            conversationCount: 0,
                            createdAt: 200,
                            updatedAt: 200,
                        }
                        connections = [...connections, created]
                        return jsonResponse(
                            { connection: created, settings: settingsPayload() },
                            201
                        )
                    }
                }
                if (url.pathname === '/api/settings/assistant/connections/test') {
                    const input = body as Record<string, unknown>
                    return jsonResponse({ ok: true, model: String(input.model), latencyMs: 42 })
                }
                if (url.pathname === '/api/settings/assistant/connections/conn-2') {
                    if (request.method === 'PUT') {
                        const input = body as Record<string, unknown>
                        const updated = {
                            ...connections.find(item => item.id === 'conn-2')!,
                            label: String(input.label ?? ''),
                            enabled: Boolean(input.enabled),
                            models: (input.models as { id: string; note?: string }[]) ?? [],
                            updatedAt: 300,
                        }
                        connections = connections.map(item =>
                            item.id === 'conn-2' ? updated : item
                        )
                        return jsonResponse({ connection: updated, settings: settingsPayload() })
                    }
                    if (request.method === 'DELETE') {
                        connections = connections.filter(item => item.id !== 'conn-2')
                        return jsonResponse({
                            deletedId: 'conn-2',
                            affectedConversations: 1,
                            settings: settingsPayload(),
                        })
                    }
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', dir, '--base-url', origin, '--json', ...args],
                        { from: 'user' }
                    )
                const listed = JSON.parse(
                    await captureStdout(() => run(['settings', 'assistant', 'connections', 'list']))
                ) as { connections: { id: string }[] }
                expect(listed.connections).toHaveLength(1)

                const added = JSON.parse(
                    await captureStdout(() =>
                        run([
                            'settings',
                            'assistant',
                            'connections',
                            'add',
                            '--provider',
                            'openai-compatible',
                            '--label',
                            'Local Ollama',
                            '--server-url',
                            'http://ollama:11434/v1',
                            '--models',
                            '[{"id":"qwen3:8b","note":"Local"}]',
                            '--api-key-file',
                            keyFile,
                        ])
                    )
                ) as { connection: { id: string; hasApiKey: boolean } }
                expect(added.connection).toMatchObject({ id: 'conn-2', hasApiKey: true })
                expect(calls.find(c => c.method === 'POST')?.body).toMatchObject({
                    provider: 'openai-compatible',
                    label: 'Local Ollama',
                    baseUrl: 'http://ollama:11434/v1',
                    apiKey: 'sk-cli-secret',
                })

                const tested = JSON.parse(
                    await captureStdout(() =>
                        run(['settings', 'assistant', 'connections', 'test', 'conn-2'])
                    )
                ) as { ok: boolean; model: string }
                expect(tested).toMatchObject({ ok: true, model: 'qwen3:8b' })

                const updated = JSON.parse(
                    await captureStdout(() =>
                        run([
                            'settings',
                            'assistant',
                            'connections',
                            'update',
                            'conn-2',
                            '--label',
                            'Renamed Ollama',
                            '--disable',
                        ])
                    )
                ) as { connection: { label: string; enabled: boolean } }
                expect(updated.connection).toMatchObject({
                    label: 'Renamed Ollama',
                    enabled: false,
                })

                const removed = JSON.parse(
                    await captureStdout(() =>
                        run(['settings', 'assistant', 'connections', 'remove', 'conn-2'])
                    )
                ) as { deletedId: string; affectedConversations: number }
                expect(removed).toMatchObject({ deletedId: 'conn-2', affectedConversations: 1 })
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('assistant memory commands manage the caller’s preferences and administrators set the switch', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-memory-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const calls: string[] = []
    const bodies: unknown[] = []
    const entry = {
        id: 'm1',
        projectId: null,
        projectName: null,
        topic: 'tone',
        statement: 'Warm.',
        channelIds: null,
        channels: null,
        expiresAt: null,
        basisMessageId: null,
        basis: null,
        source: 'api',
        sourceRef: null,
        revision: 1,
        createdAt: 1,
        updatedAt: 1,
    }
    const memory = {
        enabled: false,
        maxEntriesAllProjects: 20,
        maxEntriesPerProject: 20,
        maxCharactersAllProjects: 1600,
        maxCharactersPerProject: 1600,
        entryCount: 1,
    }
    try {
        await withMockServer(
            async (request, url) => {
                calls.push(`${request.method} ${url.pathname}${url.search}`)
                const body =
                    request.method === 'GET' || request.method === 'DELETE'
                        ? undefined
                        : await request.json()
                if (body !== undefined) bodies.push(body)
                if (url.pathname === '/api/assistant/memories' && request.method === 'GET')
                    return jsonResponse({ memories: [entry], active: true })
                if (url.pathname === '/api/assistant/memories' && request.method === 'POST')
                    return jsonResponse({ memory: entry, replaced: [] }, 201)
                if (url.pathname === '/api/assistant/memories' && request.method === 'DELETE')
                    return jsonResponse({ deleted: 1 })
                if (url.pathname === '/api/assistant/memories/m1')
                    return jsonResponse(
                        request.method === 'DELETE' ? { deleted: true } : { memory: entry }
                    )
                if (url.pathname === '/api/assistant/memory-settings')
                    return jsonResponse({
                        enabled: true,
                        active: true,
                        installation: memory,
                    })
                if (url.pathname === '/api/settings/assistant')
                    return jsonResponse({
                        enabled: false,
                        defaultConnectionId: '',
                        defaultModel: '',
                        limits: {
                            maxRunning: 4,
                            maxTurns: 12,
                            answerTimeoutSeconds: 120,
                            retentionDays: 90,
                        },
                        provider: 'openai-compatible',
                        baseUrl: '',
                        model: '',
                        models: [],
                        contextWindow: null,
                        hasApiKey: false,
                        source: 'database',
                        connections: [],
                        memory,
                    })
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    captureStdout(() =>
                        createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                            ['--config-dir', dir, '--base-url', origin, ...args],
                            { from: 'user' }
                        )
                    )
                expect(await run(['assistant', 'memory', 'list', '--project', 'p1'])).toContain(
                    'm1\tall projects\ttone\tWarm.'
                )
                await run([
                    'assistant',
                    'memory',
                    'add',
                    '--statement',
                    'Short.',
                    '--topic',
                    'length',
                    '--project',
                    'p1',
                    '--channels',
                    'c1,c2',
                ])
                expect(bodies.at(-1)).toEqual({
                    projectId: 'p1',
                    topic: 'length',
                    statement: 'Short.',
                    channelIds: ['c1', 'c2'],
                })
                await run(['assistant', 'memory', 'edit', 'm1', '--all-projects'])
                expect(bodies.at(-1)).toEqual({ projectId: null })
                await run(['assistant', 'memory', 'remove', 'm1'])
                await run(['assistant', 'memory', 'clear', '--confirm'])
                expect(await run(['assistant', 'memory', 'status'])).toContain(
                    'Applies to your conversations: yes'
                )
                expect(await run(['assistant', 'memory', 'enable'])).toContain('Memory is on.')
                await run([
                    'settings',
                    'assistant',
                    'set',
                    '--memory',
                    'on',
                    '--memory-entries-all',
                    '10',
                ])
                expect(bodies.at(-1)).toMatchObject({
                    memory: { enabled: true, maxEntriesAllProjects: 10, maxEntriesPerProject: 20 },
                })
                expect(calls).toEqual(
                    expect.arrayContaining([
                        'GET /api/assistant/memories?project=p1',
                        'PATCH /api/assistant/memories/m1',
                        'DELETE /api/assistant/memories/m1',
                        'DELETE /api/assistant/memories?confirm=true',
                        'GET /api/assistant/memory-settings',
                        'PUT /api/assistant/memory-settings',
                        'PUT /api/settings/assistant',
                    ])
                )
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('projects guidelines and guideline-limits commands call the expected endpoints', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-guidelines-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_guidelines'
    const calls: { route: string; body?: unknown }[] = []
    const entry = {
        id: 'g1',
        projectId: 'p1',
        topic: 'emoji',
        statement: 'Avoid emoji in announcements.',
        channelIds: ['c1'],
        source: 'api',
        createdBy: 'u1',
        createdByName: 'Ada',
        updatedBy: 'u1',
        updatedByName: 'Ada',
        revision: 1,
        createdAt: 100,
        updatedAt: 100,
    }
    try {
        await withMockServer(
            async (request, url) => {
                const route = `${request.method} ${url.pathname}${url.search}`
                const body = await request.text()
                calls.push(body ? { route, body: JSON.parse(body) } : { route })
                if (url.pathname === '/api/projects/p1/guidelines' && request.method === 'GET')
                    return jsonResponse({ guidelines: [entry], canManage: true })
                if (url.pathname === '/api/projects/p1/guidelines' && request.method === 'POST')
                    return jsonResponse(entry, 201)
                if (url.pathname === '/api/projects/p1/guidelines/g1')
                    return jsonResponse(request.method === 'DELETE' ? { deleted: true } : entry)
                if (url.pathname === '/api/settings/assistant/guideline-limits')
                    return jsonResponse({ maxEntries: 20, maxCharacters: 1800 })
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    captureStdout(() =>
                        createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                            ['--config-dir', dir, '--base-url', origin, ...args],
                            { from: 'user' }
                        )
                    )
                await run(['projects', 'guidelines', 'list', '--project', 'p1'])
                await run([
                    'projects',
                    'guidelines',
                    'add',
                    '--project',
                    'p1',
                    '--topic',
                    'emoji',
                    '--statement',
                    'Avoid emoji.',
                    '--channels',
                    'c1,c2',
                ])
                await run([
                    'projects',
                    'guidelines',
                    'edit',
                    '--project',
                    'p1',
                    '--id',
                    'g1',
                    '--revision',
                    '1',
                    '--statement',
                    'Use emoji sparingly.',
                ])
                await run([
                    'projects',
                    'guidelines',
                    'remove',
                    '--project',
                    'p1',
                    '--id',
                    'g1',
                    '--confirm',
                ])
                await run(['settings', 'assistant', 'guideline-limits', 'get'])
                await run([
                    'settings',
                    'assistant',
                    'guideline-limits',
                    'set',
                    '--entries',
                    '20',
                    '--characters',
                    '1800',
                ])
                expect(calls).toEqual([
                    { route: 'GET /api/projects/p1/guidelines' },
                    {
                        route: 'POST /api/projects/p1/guidelines',
                        body: {
                            topic: 'emoji',
                            statement: 'Avoid emoji.',
                            channelIds: ['c1', 'c2'],
                        },
                    },
                    {
                        route: 'PATCH /api/projects/p1/guidelines/g1',
                        body: { revision: 1, statement: 'Use emoji sparingly.' },
                    },
                    { route: 'DELETE /api/projects/p1/guidelines/g1' },
                    { route: 'GET /api/settings/assistant/guideline-limits' },
                    {
                        route: 'PUT /api/settings/assistant/guideline-limits',
                        body: { maxEntries: 20, maxCharacters: 1800 },
                    },
                ])
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings provider-applications update turns X quote posts on and off without JSON', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-quote-posts-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const bodies: unknown[] = []
    try {
        await withMockServer(
            async (request, url) => {
                if (
                    url.pathname === '/api/settings/provider-applications/app-x' &&
                    request.method === 'PATCH'
                ) {
                    const body = (await request.json()) as Record<string, unknown>
                    bodies.push(body)
                    return jsonResponse({ application: { id: 'app-x', ...body } })
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', dir, '--base-url', origin, '--json', ...args],
                        { from: 'user' }
                    )
                const update = ['settings', 'provider-applications', 'update']
                await captureStdout(() =>
                    run([...update, '--application', 'app-x', '--quote-posts', 'on'])
                )
                await captureStdout(() =>
                    run([...update, '--application', 'app-x', '--quote-posts', 'off'])
                )
                expect(bodies).toEqual([{ quotePostsEnabled: true }, { quotePostsEnabled: false }])
                await expect(run([...update, '--application', 'app-x'])).rejects.toMatchObject({
                    code: 'invalid_input',
                })
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings labs commands list, enable, and disable experimental features', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-labs-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const writes: unknown[] = []
    const browserReadiness = {
        state: 'unreachable',
        label: 'Unreachable',
        lastError: {
            code: 'token_rejected',
            message: 'The browser service rejected its access token',
        },
        setupUrl: 'https://postdot.app/docs/installation#assistant-browser-sidecar-labs',
    }
    let enabled = false
    const feature = () => ({
        id: 'assistant-web-search',
        name: 'Assistant web search',
        description: 'Let the Studio assistant search the public web.',
        status: 'experimental' as const,
        enabled,
        scope: 'installation' as const,
        updatedAt: enabled ? 1_800_000_000_000 : null,
    })
    try {
        await withMockServer(
            async (request, url) => {
                if (url.pathname === '/api/settings/labs' && request.method === 'GET') {
                    return jsonResponse({ features: [feature()], browserReadiness })
                }
                if (url.pathname === '/api/settings/labs' && request.method === 'PUT') {
                    const body = (await request.json()) as {
                        features: { id: string; enabled: boolean }[]
                    }
                    writes.push(body)
                    enabled = body.features[0]?.enabled ?? enabled
                    return jsonResponse({ features: [feature()], browserReadiness })
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[], json = true) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        [
                            '--config-dir',
                            dir,
                            '--base-url',
                            origin,
                            ...(json ? ['--json'] : []),
                            ...args,
                        ],
                        { from: 'user' }
                    )
                const listed = JSON.parse(
                    await captureStdout(() => run(['settings', 'labs', 'list']))
                ) as { features: { id: string; enabled: boolean }[] }
                expect(listed.features).toHaveLength(1)
                expect(listed.features[0]?.enabled).toBe(false)
                expect(listed).toMatchObject({ browserReadiness })
                const readable = await captureStdout(() => run(['settings', 'labs', 'list'], false))
                expect(readable).toContain(browserReadiness.lastError.message)
                expect(readable).toContain(browserReadiness.setupUrl)

                await captureStdout(() =>
                    run(['settings', 'labs', 'enable', 'assistant-web-search'])
                )
                await captureStdout(() =>
                    run(['settings', 'labs', 'disable', 'assistant-web-search'])
                )
                expect(writes).toEqual([
                    { features: [{ id: 'assistant-web-search', enabled: true }] },
                    { features: [{ id: 'assistant-web-search', enabled: false }] },
                ])
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings usage-telemetry reads the preview and validates the save flag', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-usage-telemetry-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const writes: Array<{ enabled: boolean }> = []
    let savedEnabled = true
    const settingsBody = () => ({
        enabled: savedEnabled,
        savedEnabled,
        doNotTrack: false,
        endpointConfigured: false,
        lastSentAt: null,
        nextPulseAt: null,
        lastAttemptAt: null,
        lastAttemptStatus: null,
        nextPulse: {
            schemaVersion: 1,
            week: '2026-W50',
            nonce: '<generated-at-send>',
            versionFamily: '0.5',
            os: 'linux',
            databaseKind: 'sqlite',
            deploymentKind: 'docker',
            features: { email: false, sso: false, assistant: false },
            labsEnabled: '0',
            counts: {
                projects: '1-5',
                members: '6-20',
                publicationsPerWeek: '0',
                platformKinds: '1-5',
            },
        },
    })
    try {
        await withMockServer(
            async (request, url) => {
                if (url.pathname === '/api/settings/usage-telemetry' && request.method === 'GET') {
                    return jsonResponse(settingsBody())
                }
                if (url.pathname === '/api/settings/usage-telemetry' && request.method === 'PUT') {
                    const body = (await request.json()) as { enabled: boolean }
                    writes.push(body)
                    savedEnabled = body.enabled
                    const { nextPulse: _nextPulse, ...saved } = settingsBody()
                    return jsonResponse(saved)
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[], json = true) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        [
                            '--config-dir',
                            dir,
                            '--base-url',
                            origin,
                            ...(json ? ['--json'] : []),
                            ...args,
                        ],
                        { from: 'user' }
                    )
                const read = JSON.parse(
                    await captureStdout(() => run(['settings', 'usage-telemetry', 'get']))
                ) as { savedEnabled: boolean; nextPulse: { week: string } }
                expect(read.savedEnabled).toBe(true)
                expect(read.nextPulse.week).toBe('2026-W50')

                const savedOut = await captureStdout(() =>
                    run(['settings', 'usage-telemetry', 'save', '--enabled', 'false'], false)
                )
                expect(savedOut).toContain('Telemetry setting saved.')
                expect(writes).toEqual([{ enabled: false }])

                await expect(
                    run(['settings', 'usage-telemetry', 'save', '--enabled', 'maybe'])
                ).rejects.toMatchObject({ code: 'invalid_input' })
                expect(writes).toEqual([{ enabled: false }])
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('api-keys list keeps one sanitized TSV row per key', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-api-keys-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    try {
        await withMockServer(
            async (request, url) => {
                if (url.pathname === '/api/api-keys' && request.method === 'GET') {
                    return jsonResponse({
                        keys: [
                            {
                                id: 'key-1',
                                name: 'Claude\tCode (quick start)',
                                tokenPrefix: 'postdot_pat_',
                                projectAccess: 'all',
                                actionAccess: ['project:read'],
                                expiresAt: null,
                                createdAt: 1_800_000_000_000,
                                updatedAt: 1_800_000_000_000,
                                lastUsedAt: 1_800_000_060_000,
                                lastClient: 'evil\nclient\t1.0',
                                firstUsedAt: 1_800_000_060_000,
                                origin: 'quick-start',
                                agent: 'claude-code',
                            },
                        ],
                    })
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = () =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', dir, '--base-url', origin, 'api-keys', 'list'],
                        { from: 'user' }
                    )
                const readable = await captureStdout(run)
                const rows = readable.trim().split('\n')
                expect(rows).toHaveLength(1)
                expect(rows[0]).toBe(
                    `key-1\tClaude Code (quick start)\tpostdot_pat_\tall-projects\tevil client 1.0\t${new Date(1_800_000_060_000).toISOString()}\tread only`
                )
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings assistant usage reads the month totals and budgets set saves caps with --confirm', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-assistant-usage-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin_key'
    const usageBody = {
        monthStart: 1_800_000_000_000,
        installation: { inputTokens: 300, outputTokens: 200, totalTokens: 500, events: 4 },
        perUser: [
            {
                userId: 'user-1',
                name: 'Ada',
                inputTokens: 300,
                outputTokens: 200,
                totalTokens: 500,
                events: 4,
            },
        ],
        budgets: {
            monthlyInstallationTokenCap: 100000,
            monthlyUserTokenCap: null,
            perRunTokenCap: null,
            monthlyImageGenerationCap: 20,
            automationsPaused: false,
        },
        monthlyImageGenerationCount: 3,
    }
    const calls: { method: string; path: string; body: unknown }[] = []
    try {
        await withMockServer(
            async (request, url) => {
                const body =
                    request.method === 'GET' ? null : await request.json().catch(() => null)
                calls.push({ method: request.method, path: url.pathname, body })
                if (url.pathname === '/api/settings/assistant/usage' && request.method === 'GET')
                    return jsonResponse(usageBody)
                if (
                    url.pathname === '/api/settings/assistant/usage/budgets' &&
                    request.method === 'PUT'
                )
                    return jsonResponse({
                        ...usageBody,
                        budgets: {
                            ...((body as { automationsPaused?: boolean })?.automationsPaused ===
                            undefined
                                ? usageBody.budgets
                                : { ...usageBody.budgets, automationsPaused: true }),
                        },
                    })
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', dir, '--base-url', origin, ...args],
                        { from: 'user' }
                    )
                const usageOut = await captureStdout(() => run(['settings', 'assistant', 'usage']))
                expect(usageOut).toContain('500 tokens')
                expect(usageOut).toContain('Ada\t500 tokens')
                expect(usageOut).not.toContain('user-1')
                expect(usageOut).toContain('Monthly installation cap: 100000 tokens')
                expect(usageOut).toContain('Monthly per-person cap: unlimited')
                expect(usageOut).toContain('Monthly image generation cap: 20 images')
                expect(usageOut).toContain('Image generations this month: 3')
                expect(usageOut).toContain('Automations: active')

                const usageJson = await captureStdout(() =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        [
                            '--config-dir',
                            dir,
                            '--base-url',
                            origin,
                            '--json',
                            'settings',
                            'assistant',
                            'usage',
                        ],
                        { from: 'user' }
                    )
                )
                const parsedUsage = JSON.parse(usageJson) as {
                    budgets: { monthlyImageGenerationCap: number | null }
                    monthlyImageGenerationCount: number
                }
                expect(parsedUsage.budgets.monthlyImageGenerationCap).toBe(20)
                expect(parsedUsage.monthlyImageGenerationCount).toBe(3)

                await run([
                    'settings',
                    'assistant',
                    'budgets',
                    'set',
                    '--confirm',
                    '--monthly-installation-cap',
                    '100000',
                    '--monthly-user-cap',
                    '20000',
                    '--per-run-cap',
                    'none',
                    '--monthly-image-cap',
                    '40',
                    '--pause-automations',
                ])
                expect(calls).toEqual([
                    { method: 'GET', path: '/api/settings/assistant/usage', body: null },
                    { method: 'GET', path: '/api/settings/assistant/usage', body: null },
                    {
                        method: 'PUT',
                        path: '/api/settings/assistant/usage/budgets',
                        body: {
                            monthlyInstallationTokenCap: 100000,
                            monthlyUserTokenCap: 20000,
                            perRunTokenCap: null,
                            monthlyImageGenerationCap: 40,
                            automationsPaused: true,
                        },
                    },
                ])

                await expect(
                    run(['settings', 'assistant', 'budgets', 'set', '--pause-automations'])
                ).rejects.toThrow(/confirm/i)
                await expect(
                    run(['settings', 'assistant', 'budgets', 'set', '--confirm'])
                ).rejects.toThrow(/Pass a cap flag/)
                expect(calls).toHaveLength(3)
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings assistant budgets set --monthly-image-cap clears with none and rejects bad counts', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-image-cap-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin_key'
    // Minimal apps omit monthlyImageGenerationCount; the cap line still shows.
    const usageBody = {
        monthStart: 1_800_000_000_000,
        installation: { inputTokens: 0, outputTokens: 0, totalTokens: 0, events: 0 },
        perUser: [],
        budgets: {
            monthlyInstallationTokenCap: null,
            monthlyUserTokenCap: null,
            perRunTokenCap: null,
            monthlyImageGenerationCap: null,
            automationsPaused: false,
        },
    }
    const calls: { method: string; path: string; body: unknown }[] = []
    try {
        await withMockServer(
            async (request, url) => {
                const body =
                    request.method === 'GET' ? null : await request.json().catch(() => null)
                calls.push({ method: request.method, path: url.pathname, body })
                if (url.pathname === '/api/settings/assistant/usage' && request.method === 'GET')
                    return jsonResponse(usageBody)
                if (
                    url.pathname === '/api/settings/assistant/usage/budgets' &&
                    request.method === 'PUT'
                )
                    return jsonResponse({
                        ...usageBody,
                        budgets: { ...usageBody.budgets, ...(body as object) },
                    })
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', dir, '--base-url', origin, ...args],
                        { from: 'user' }
                    )
                const usageOut = await captureStdout(() => run(['settings', 'assistant', 'usage']))
                expect(usageOut).toContain('Monthly image generation cap: unlimited')
                expect(usageOut).not.toContain('Image generations this month')

                await run([
                    'settings',
                    'assistant',
                    'budgets',
                    'set',
                    '--confirm',
                    '--monthly-image-cap',
                    'none',
                ])
                expect(calls).toEqual([
                    { method: 'GET', path: '/api/settings/assistant/usage', body: null },
                    {
                        method: 'PUT',
                        path: '/api/settings/assistant/usage/budgets',
                        body: { monthlyImageGenerationCap: null },
                    },
                ])

                await expect(
                    run([
                        'settings',
                        'assistant',
                        'budgets',
                        'set',
                        '--confirm',
                        '--monthly-image-cap',
                        '0',
                    ])
                ).rejects.toThrow(/at least 1/)
                await expect(
                    run([
                        'settings',
                        'assistant',
                        'budgets',
                        'set',
                        '--confirm',
                        '--monthly-image-cap',
                        'abc',
                    ])
                ).rejects.toThrow(/nonnegative safe integer/)
                expect(calls).toHaveLength(2)
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})

test('settings gif stores the provider the key belongs to and shows it back', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-gif-'))
    const keyFile = join(dir, 'giphy-key')
    writeFileSync(keyFile, 'giphy-dev-key\n')
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const bodies: unknown[] = []
    const current = {
        enabled: false,
        provider: 'klipy',
        hasApiKey: false,
        ready: false,
        attributionUrl: 'https://klipy.com',
    }
    try {
        await withMockServer(
            async (request, url) => {
                if (url.pathname === '/api/settings/gif') {
                    if (request.method === 'GET') return jsonResponse(current)
                    const body = (await request.json()) as Record<string, unknown>
                    bodies.push(body)
                    return jsonResponse({
                        ...current,
                        ...body,
                        hasApiKey: true,
                        attributionUrl: 'https://giphy.com',
                    })
                }
                return jsonResponse({ error: { code: 'not_found', message: 'Not found' } }, 404)
            },
            async origin => {
                const run = (args: string[]) =>
                    createProgram({ jsonErrors: true, writeOut: () => {} }).parseAsync(
                        ['--config-dir', dir, '--base-url', origin, ...args],
                        { from: 'user' }
                    )
                const shown = await captureStdout(() => run(['settings', 'gif', 'show']))
                expect(shown).toContain('GIF provider: klipy')
                expect(shown).toContain('API key: none')
                expect(shown).toContain('Get a klipy key: https://klipy.com')

                const stored = await captureStdout(() =>
                    run([
                        'settings',
                        'gif',
                        'key',
                        '--provider',
                        'giphy',
                        '--api-key-file',
                        keyFile,
                    ])
                )
                expect(stored).toContain('The giphy API key is stored.')
                expect(bodies[0]).toEqual({
                    enabled: false,
                    provider: 'giphy',
                    apiKey: 'giphy-dev-key',
                })

                // Omitting the flag leaves the stored provider alone, so a key is never
                // silently attributed to the other service.
                await captureStdout(() =>
                    run(['settings', 'gif', 'key', '--api-key-file', keyFile])
                )
                expect(bodies[1]).toEqual({ enabled: false, apiKey: 'giphy-dev-key' })

                await expect(
                    run([
                        'settings',
                        'gif',
                        'key',
                        '--provider',
                        'tenor',
                        '--api-key-file',
                        keyFile,
                    ])
                ).rejects.toThrow()
                expect(bodies).toHaveLength(2)
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})
