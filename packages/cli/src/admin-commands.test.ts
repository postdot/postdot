import { expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { completionCandidates } from './completion'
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
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch(request) {
            return handler(request, new URL(request.url))
        },
    })
    try {
        return await fn(server.url.origin)
    } finally {
        server.stop(true)
    }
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
        'email',
        'help',
        'provider-applications',
        'recovery',
        'security',
        'single-sign-on',
    ])
    expect(completionCandidates(program, ['postdot', 'settings', 'assistant', ''], 3)).toEqual([
        'get',
        'help',
        'models',
        'set',
        'test',
        'transcription',
    ])
    expect(
        completionCandidates(program, ['postdot', 'settings', 'provider-applications', ''], 3)
    ).toEqual(['create', 'help', 'list', 'update', 'usage'])
    expect(
        completionCandidates(program, ['postdot', 'settings', 'assistant', 'set', '--server'], 4)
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
                ).rejects.toThrow('Provider must be one of openai-compatible, openai.')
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

test('settings assistant uses --server-url without colliding with global --base-url', async () => {
    const dir = mkdtempSync(join(tmpdir(), 'postdot-cli-assistant-'))
    const previousKey = process.env.POSTDOT_API_KEY
    process.env.POSTDOT_API_KEY = 'postdot_pat_admin'
    const bodies: unknown[] = []
    const current = {
        enabled: true,
        provider: 'openai-compatible',
        baseUrl: 'http://ollama:11434/v1',
        model: 'qwen3:8b',
        models: [{ id: 'qwen3:8b' }],
        contextWindow: null,
        limits: { maxRunning: 4, maxTurns: 12, answerTimeoutSeconds: 120, retentionDays: 90 },
        hasApiKey: false,
        source: 'database',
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
                // Omitting --server-url keeps the model server URL instead of inheriting --base-url.
                await captureStdout(() => run(['settings', 'assistant', 'set', '--max-turns', '8']))
                expect(bodies[0]).toMatchObject({
                    baseUrl: 'http://ollama:11434/v1',
                    limits: { maxTurns: 8 },
                })
                await captureStdout(() =>
                    run(['settings', 'assistant', 'set', '--server-url', 'http://vllm:8000/v1'])
                )
                expect(bodies[1]).toMatchObject({ baseUrl: 'http://vllm:8000/v1' })
            }
        )
    } finally {
        if (previousKey === undefined) delete process.env.POSTDOT_API_KEY
        else process.env.POSTDOT_API_KEY = previousKey
        rmSync(dir, { recursive: true, force: true })
    }
})
