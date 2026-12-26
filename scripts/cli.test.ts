import { expect, it } from 'bun:test'

import { createApp, createPublisherRuntime } from '../apps/api/src/index'
import { createAuth } from '../packages/auth/src/index'
import {
    createAccessStore,
    createDatabase,
    closeDatabase,
    runMigrations,
} from '../packages/db/src/index'

it('shares a channel, plans, moves and designs through the CLI process and a real server', async () => {
    const database = createDatabase(':memory:')
    await runMigrations(database)
    const access = createAccessStore(database)
    const origin = 'http://localhost:3000'
    const app = createApp({
        database,
        access,
        auth: createAuth(database, {
            baseURL: origin,
            secret: 'cli-process-secret-over-thirty-two-characters',
            access,
        }),
        publisher: createPublisherRuntime(database, {
            apiOrigin: origin,
            webOrigin: origin,
            publisherEncryptionKey: new Uint8Array(32).fill(7),
            publisherEncryptionKeyId: 'cli-process',
        }),
    })
    const server = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: request => app.handle(request),
    })
    let cookie = ''
    const request = async (path: string, body?: unknown) => {
        const response = await app.handle(
            new Request(origin + path, {
                method: body === undefined ? 'GET' : 'POST',
                headers: { origin, cookie, 'content-type': 'application/json' },
                ...(body === undefined ? {} : { body: JSON.stringify(body) }),
            })
        )
        expect(response.ok).toBe(true)
        return { response, body: (await response.json()) as any }
    }
    let token = ''
    const command = async (args: string[], input?: unknown, json = true) => {
        const child = Bun.spawn(
            [process.execPath, 'packages/cli/src/main.ts', ...args, ...(json ? ['--json'] : [])],
            {
                cwd: new URL('..', import.meta.url).pathname,
                env: {
                    ...Bun.env,
                    POSTDOT_URL: server.url.href,
                    POSTDOT_API_KEY: token,
                    POSTDOT_SESSION_COOKIE: '',
                },
                stdin: input === undefined ? 'ignore' : new Blob([JSON.stringify(input)]),
                stdout: 'pipe',
                stderr: 'pipe',
            }
        )
        const [stdout, stderr, code] = await Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
        ])
        return {
            code,
            value: json ? (JSON.parse(code === 0 ? stdout : stderr) as any) : undefined,
            stderr,
        }
    }
    try {
        const signup = await request('/api/auth/sign-up/email', {
            name: 'CLI process',
            email: 'cli-process@example.test',
            password: 'cli-process-password-123',
        })
        cookie = signup.response.headers.get('set-cookie')!.split(';', 1)[0]!
        const project = async (name: string, workspaceId?: string) =>
            (await request('/api/projects', { name, workspaceId })).body.project
        const source = await project('Source')
        const target = await project('Target', source.workspaceId)
        const channelNamed = async (name: string) =>
            (await request(`/api/projects/${source.id}/channels`, { name })).body.channel
        const channel = await channelNamed('Shared newsroom')
        const replacement = await channelNamed('Replacement')
        token = (
            await request('/api/api-keys', {
                name: 'Both projects',
                projectIds: [source.id, target.id],
                autonomy: 'full',
            })
        ).body.token
        const on = ['--project', source.id]
        const base = [...on, '--channel', channel.id]
        const succeeds = async (args: string[], input?: unknown) => {
            const result = await command(args, input)
            expect([args.join(' '), result.code, result.stderr]).toEqual([args.join(' '), 0, ''])
            return result.value
        }

        // Sharing: an old revision is refused, and says so.
        const { revision } = (await succeeds(['channels', 'sharing', ...base])).channel
        const share = [...base, '--target-project', target.id, '--confirm']
        const at = (value: number) => ['--expected-revision', String(value)]
        await succeeds(['channels', 'attach', ...share, ...at(revision)])
        expect(await command(['channels', 'transfer', ...share, ...at(revision)])).toMatchObject({
            code: 1,
            value: { error: { code: 'stale_revision' } },
        })
        await succeeds(['channels', 'transfer', ...share, ...at(revision + 1)])

        // Planning over a limit waits for a confirmation, and writes nothing before it.
        await succeeds([
            'channels',
            'set-cadence',
            ...base,
            '--daily-max',
            '1',
            '--weekly-max',
            'none',
            '--minimum-interval-ms',
            'none',
            ...at(0),
        ])
        const scheduledAt = Date.now() + 86_400_000
        const post = {
            sourceContent: { body: { format: 'plain_text', text: 'Low tide' }, media: [] },
            publications: [{ channelId: channel.id, deliveryMode: 'manual', scheduledAt }],
        }
        const create = ['posts', 'create', ...on, '--input', '-']
        const first = await succeeds(create, post)
        const conflict = await command(create, post)
        expect(conflict).toMatchObject({ code: 1, value: { error: { code: 'cadence_conflict' } } })
        expect(database.$client.query('select count(*) as count from posts').get()).toEqual({
            count: 1,
        })
        await succeeds(create, {
            ...post,
            cadenceConfirmation: conflict.value.error.details.server.confirmation,
        })

        // A move names what it read; doing it twice is refused.
        const original = ['--publication', first.publications[0].id]
        const { editor } = await succeeds(['publications', 'show', ...on, ...original])
        const move = ['publications', 'move', ...on, ...original, '--input', '-']
        const destination = {
            targetChannelId: replacement.id,
            deliveryMode: 'manual',
            expectedPublicationUpdatedAt: editor.publication.updatedAt,
            expectedDraftRevision: editor.draft.revision,
            expectedSourceRevision: editor.post.sourceRevision,
            expectedTargetRevisionId: editor.publication.targetRevisionId,
            expectedScheduledAt: editor.publication.scheduledAt,
            expectedTargetProfileVersionId: replacement.profileVersionId,
        }
        expect((await succeeds(move, destination)).editor.publication).toMatchObject({
            channelId: replacement.id,
            scheduledAt,
        })
        expect((await command(move, destination)).value.error.code).toBe('write_conflict')

        // A design: a wrong change is explained, and the last one can be undone.
        const { design, added } = await succeeds(
            ['designs', 'compose', ...on, '--name', 'Tides', '--changes', '-'],
            [{ do: 'add', layer: { kind: 'shape', fill: '#0b3d3a' } }]
        )
        const drawing = [...on, '--design', design.id]
        const paint = (fill: string) => [{ do: 'set', id: added[0], layer: { fill } }]
        const change = ['designs', 'change', ...drawing, '--changes', '-', '--revision', '1']
        expect((await command(change, paint('teal'))).stderr).toContain('#rrggbb')
        await succeeds(change, paint('#ffd60a'))
        await succeeds(['designs', 'undo', ...drawing, '--revision', '2'])
        expect((await succeeds(['designs', 'get', ...drawing])).document).toContain('#0b3d3a')
    } finally {
        await server.stop(true)
        closeDatabase(database)
    }
}, 60_000)
