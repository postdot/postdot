import { expect, it, spyOn } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { Harness } from '@earendil-works/pi-durable'
import type { PostdotAuth } from '@postdot/auth'
import { createAssistantConversationStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createAssistantRoutes } from './routes'
import { AssistantStoppingError, createAssistantRuntime, type AssistantRuntime } from './runtime'
import { defaultAssistantLimits, type AssistantActiveConfig } from './settings'

it('distinguishes missing settings from a configured but unavailable runtime', async () => {
    const auth = {
        api: { getSession: async () => ({ user: { id: 'ada' } }) },
    } as unknown as PostdotAuth
    let configured = false
    const app = createAssistantRoutes({ auth, runtime: undefined, configured: () => configured })
    const status = () =>
        app.handle(
            new Request('http://localhost/api/assistant', { headers: { cookie: 'session=test' } })
        )
    const off = await status()
    expect(off.status).toBe(200)
    expect(await off.json()).toEqual({ enabled: false, reason: 'not_configured' })
    configured = true
    const unavailable = await status()
    expect(unavailable.status).toBe(503)
    expect(await unavailable.json()).toMatchObject({
        enabled: false,
        reason: 'runtime_unavailable',
    })
})

it('sends a named keepalive and rejects workspace subscriptions during shutdown', async () => {
    const auth = {
        api: { getSession: async () => ({ user: { id: 'ada' } }) },
    } as unknown as PostdotAuth
    let stopping = false
    const runtime = {
        healthy: () => true,
        watchWorkspace() {
            if (stopping) throw new AssistantStoppingError()
        },
    } as unknown as AssistantRuntime
    const app = createAssistantRoutes({ auth, runtime, heartbeatMs: 1 })
    const watch = () =>
        app.handle(
            new Request('http://localhost/api/assistant/stream?scope=workspace', {
                headers: { cookie: 'session=test' },
            })
        )
    const response = await watch()
    expect(response.status).toBe(200)
    const reader = response.body!.getReader()
    try {
        await reader.read()
        expect(new TextDecoder().decode((await reader.read()).value)).toBe(
            'event: keepalive\ndata: {}\n\n'
        )
    } finally {
        await reader.cancel()
    }
    stopping = true
    const handover = await watch()
    expect(handover.status).toBe(503)
    expect(handover.headers.get('retry-after')).toBe('2')
    expect(await handover.json()).toMatchObject({
        error: {
            code: 'assistant_unavailable',
            message: 'The Assistant is waiting for a server to take over conversations.',
        },
    })
})

it.each(['?scope=workspace', '?conversationId=one'])(
    'ends an open stream (%s) once its session is gone',
    async query => {
        let session: { user: { id: string } } | null = { user: { id: 'ada' } }
        const auth = { api: { getSession: async () => session } } as unknown as PostdotAuth
        let signal: AbortSignal | undefined
        const runtime = {
            healthy: () => true,
            enabled: () => true,
            get: async () => ({ id: 'one' }),
            watchWorkspace(_user: string, _write: unknown, watched: AbortSignal) {
                signal = watched
            },
            async watch(_user: string, _id: string, _write: unknown, watched: AbortSignal) {
                signal = watched
            },
        } as unknown as AssistantRuntime
        const app = createAssistantRoutes({ auth, runtime, heartbeatMs: 1 })
        const response = await app.handle(
            new Request(`http://localhost/api/assistant/stream${query}`, {
                headers: { cookie: 'session=test' },
            })
        )
        const reader = response.body!.getReader()
        await reader.read()
        expect((await reader.read()).done).toBe(false)
        session = null
        // Whatever was already queued drains, then the stream ends by itself.
        while (!(await reader.read()).done);
        expect(signal?.aborted).toBe(true)
    }
)

it('serves multi-provider conversations, reasoning levels and requires a confirmed model change', async () => {
    const { database } = await openTestDatabase()
    const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-'))
    let settings: AssistantActiveConfig | undefined = {
        defaultConnectionId: 'local',
        defaultModel: 'fast',
        connections: [
            {
                id: 'local',
                provider: 'openai-compatible',
                label: 'Local server',
                baseUrl: 'http://127.0.0.1:1/v1',
                models: [{ id: 'fast', note: 'Low latency' }, { id: 'long' }],
                contextWindow: null,
            },
            {
                id: 'hosted',
                provider: 'openai',
                label: 'OpenAI',
                models: [{ id: 'gpt-5.4', note: 'Reasoning' }, { id: 'fast' }],
                apiKey: 'sk-never-exposed',
                contextWindow: null,
            },
        ],
        limits: defaultAssistantLimits,
    }
    const runtime = createAssistantRuntime({
        settings: { current: () => settings },
        conversations: createAssistantConversationStore(database),
        directory,
        origin: 'http://localhost',
        dispatch: async () => new Response(null, { status: 404 }),
        credentials: {
            ensure: async () => 'fixture-key',
            stored: async () => 'fixture-key',
            invalidate: async () => {},
            remove: async () => {},
            inactiveSince: async () => [],
        },
    })
    try {
        const insert = database.sql.statement(
            'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
        )
        await insert.run('ada', 'ada@postdot.test')
        await insert.run('bo', 'bo@postdot.test')
        const auth = {
            api: {
                getSession: async ({ headers }: { headers: Headers }) => {
                    const id = headers.get('x-test-user')
                    return id ? { user: { id } } : null
                },
            },
        } as unknown as PostdotAuth
        const app = createAssistantRoutes({ auth, runtime })
        const call = (method: string, path = '', body?: object, user = 'ada') =>
            app.handle(
                new Request(`http://localhost/api/assistant${path}`, {
                    method,
                    headers: {
                        'content-type': 'application/json',
                        'x-test-user': user,
                        cookie: 'session=test',
                    },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )

        const statusBody = await (await call('GET')).json()
        expect(JSON.stringify(statusBody)).not.toContain('sk-never-exposed')
        expect(JSON.stringify(statusBody)).not.toContain('127.0.0.1')
        expect(statusBody).toMatchObject({
            enabled: true,
            defaultConnectionId: 'local',
            model: 'fast',
            connections: [
                {
                    id: 'local',
                    provider: 'openai-compatible',
                    label: 'Local server',
                    models: [{ id: 'fast', note: 'Low latency' }, { id: 'long' }],
                },
                {
                    id: 'hosted',
                    provider: 'openai',
                    label: 'OpenAI',
                    models: [
                        {
                            id: 'gpt-5.4',
                            note: 'Reasoning',
                            reasoningLevels: ['off', 'low', 'medium', 'high', 'xhigh'],
                        },
                        { id: 'fast' },
                    ],
                },
            ],
        })

        const workspaceStream = await call('GET', '/stream?scope=workspace')
        expect(workspaceStream.headers.get('content-type')).toContain('text/event-stream')
        const reader = workspaceStream.body!.getReader()
        const read = async () => new TextDecoder().decode((await reader.read()).value)
        try {
            expect(await read()).toBe(': assistant\n\n')
            await call('POST', '/conversations', {}, 'bo')
            await runtime.reconfigure(true)
            // The other person's conversation cannot wake Ada's stream.
            expect(await read()).toBe('event: status\ndata: {}\n\n')
            const created = await call('POST', '/conversations', {})
            const { id } = (await created.json()) as { id: string }
            expect(await read()).toBe('event: history\ndata: {}\n\n')
            await call('DELETE', `/conversations/${id}`)
            expect(await read()).toBe('event: history\ndata: {}\n\n')
            await runtime.forget('bo')
            await runtime.forget('ada')
            expect(await read()).toBe('event: history\ndata: {}\n\n')
        } finally {
            await reader.cancel()
        }

        const created1 = (await (await call('POST', '/conversations')).json()) as {
            id: string
            connectionId: string
            model: string
            reasoningLevel: string | null
        }
        expect(created1).toMatchObject({
            connectionId: 'local',
            model: 'fast',
            reasoningLevel: null,
        })
        const path = `/conversations/${created1.id}`

        // Switch to hosted connection + reasoning model + high reasoning level.
        const patched = await call('PATCH', path, {
            connectionId: 'hosted',
            model: 'gpt-5.4',
            reasoningLevel: 'high',
            title: 'Launch plan',
            pinned: true,
        })
        expect(patched.status).toBe(200)
        expect(await patched.json()).toMatchObject({
            connectionId: 'hosted',
            model: 'gpt-5.4',
            reasoningLevel: 'high',
            title: 'Launch plan',
            pinned: 1,
        })

        // Unsupported reasoning level is rejected.
        expect(
            (
                await call('PATCH', path, {
                    connectionId: 'local',
                    model: 'long',
                    reasoningLevel: 'high',
                })
            ).status
        ).toBe(409)

        // Switching to a model without reasoning resets reasoningLevel to null automatically.
        const resetReasoning = await call('PATCH', path, { connectionId: 'local', model: 'long' })
        expect(resetReasoning.status).toBe(200)
        expect(await resetReasoning.json()).toMatchObject({
            connectionId: 'local',
            model: 'long',
            reasoningLevel: null,
        })

        // Another user cannot touch Ada's conversation.
        expect((await call('PATCH', path, { title: 'Private' }, 'bo')).status).toBe(404)
        expect(await (await call('GET', '/conversations?q=launch')).json()).toMatchObject({
            conversations: [{ id: created1.id, title: 'Launch plan', pinned: 1, model: 'long' }],
        })

        // A new conversation starts with the installation default.
        expect(await (await call('POST', '/conversations')).json()).toMatchObject({
            connectionId: 'local',
            model: 'fast',
            reasoningLevel: null,
        })

        // With only a reasoning preference, validate it against the installation default.
        expect((await call('POST', '/conversations', { reasoningLevel: 'high' })).status).toBe(409)
        settings = { ...settings, defaultConnectionId: 'hosted', defaultModel: 'gpt-5.4' }
        expect(
            await (await call('POST', '/conversations', { reasoningLevel: 'high' })).json()
        ).toMatchObject({
            connectionId: 'hosted',
            model: 'gpt-5.4',
            reasoningLevel: 'high',
        })
        settings = { ...settings, defaultConnectionId: 'local', defaultModel: 'fast' }

        // Removing the model from the connection requires choosing another before sending.
        settings = {
            ...settings,
            connections: [
                { ...settings.connections[0]!, models: [{ id: 'fast' }] },
                settings.connections[1]!,
            ],
        }
        expect(
            (await call('POST', `/messages?conversationId=${created1.id}`, { text: 'Hello' }))
                .status
        ).toBe(409)
        expect((await call('PATCH', path, { connectionId: 'local', model: 'fast' })).status).toBe(
            200
        )
        expect((await call('DELETE', path)).status).toBe(200)

        // Streamed conversation with mocked OpenAI-compatible server.
        const started = Promise.withResolvers<void>()
        const release = Promise.withResolvers<void>()
        const provider = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            async fetch(request) {
                const body = await request.text()
                const isTitle = body.includes('Name this conversation')
                const messages = (
                    JSON.parse(body) as { messages: { role: string; content: string }[] }
                ).messages
                const latest = messages.at(-1)
                const showChoices =
                    !isTitle &&
                    latest?.role === 'user' &&
                    latest.content.includes('Find the answer.')
                if (!isTitle) {
                    started.resolve()
                    await release.promise
                }
                const text = isTitle ? 'Provider-generated title' : 'Here is your answer.'
                const chunk = (delta: object, reason: string | null) =>
                    `data: ${JSON.stringify({
                        id: 'answer-fixture',
                        object: 'chat.completion.chunk',
                        model: 'fast',
                        created: 1,
                        choices: [{ index: 0, delta, finish_reason: reason }],
                        ...(reason
                            ? {
                                  usage: {
                                      prompt_tokens: 100,
                                      completion_tokens: 12,
                                      total_tokens: 112,
                                  },
                              }
                            : {}),
                    })}\n\n`
                return new Response(
                    (showChoices
                        ? chunk(
                              {
                                  role: 'assistant',
                                  tool_calls: [
                                      {
                                          index: 0,
                                          id: 'call-choices',
                                          type: 'function',
                                          function: {
                                              name: 'show_choices',
                                              arguments: JSON.stringify({
                                                  question: 'Which channel?',
                                                  options: ['Newsletter', 'Blog'],
                                              }),
                                          },
                                      },
                                  ],
                              },
                              null
                          ) + chunk({}, 'tool_calls')
                        : chunk({ role: 'assistant', content: text }, null) + chunk({}, 'stop')) +
                        'data: [DONE]\n\n',
                    { headers: { 'content-type': 'text/event-stream' } }
                )
            },
        })
        try {
            settings = {
                ...settings,
                connections: [
                    {
                        ...settings.connections[0]!,
                        baseUrl: `${provider.url}v1`,
                        contextWindow: 32_000,
                    },
                    settings.connections[1]!,
                ],
            }
            await runtime.reconfigure()
            const created = (await (await call('POST', '/conversations')).json()) as { id: string }
            const query = `?conversationId=${created.id}`
            const streams = await Promise.all([
                call('GET', `/stream${query}`),
                call('GET', `/stream${query}`),
            ])
            const readers = streams.map(response => response.body!.getReader())
            try {
                expect(
                    (await call('POST', `/messages${query}`, { text: 'Find the answer.' })).status
                ).toBe(200)
                await started.promise
                await runtime.reconfigure()
                const busy = await call('POST', `/messages${query}`, { text: 'Send twice.' })
                expect(busy.status).toBe(429)
                expect(await busy.json()).toMatchObject({ error: { code: 'assistant_busy' } })
                release.resolve()
                const choices = await Promise.all(
                    readers.map(async reader => {
                        let received = ''
                        const decoder = new TextDecoder()
                        while (
                            !received.includes('"text":"Here is your answer."') ||
                            !received.includes('"running":false')
                        ) {
                            const next = await reader.read()
                            if (next.done)
                                throw new Error('Conversation stream ended before the answer')
                            received += decoder.decode(next.value, { stream: true })
                        }
                        expect(received).toContain('"text":"Find the answer."')
                        expect(received).not.toContain('Send twice.')
                        expect(received).toContain(
                            '"usage":{"input":200,"output":24,"total":224,"contextTokens":112,"contextWindow":32000'
                        )
                        const entries = received
                            .split('\n')
                            .filter(line => line.startsWith('data: '))
                            .flatMap(line => JSON.parse(line.slice(6)).entries ?? [])
                        return entries.find(entry => entry.block?.kind === 'choices')
                    })
                )
                expect(choices[0].block).toEqual({
                    kind: 'choices',
                    question: 'Which channel?',
                    options: ['Newsletter', 'Blog'],
                })
                expect(choices[1]).toEqual(choices[0])
                const choiceEntryId = choices[0].id
                expect(
                    (await call('POST', `/messages${query}`, { text: 'Unknown', choiceEntryId }))
                        .status
                ).toBe(409)
                const submissions = await Promise.all(
                    ['Newsletter', 'Blog'].map(text =>
                        call('POST', `/messages${query}`, { text, choiceEntryId })
                    )
                )
                expect(submissions.map(response => response.status).sort()).toEqual([200, 409])
                const replay = (await call('GET', `/stream${query}`)).body!.getReader()
                try {
                    let body = ''
                    const decoder = new TextDecoder()
                    while (!body.includes(`"choiceEntryId":"${choiceEntryId}"`)) {
                        const chunk = await replay.read()
                        if (chunk.done) throw new Error('The selected reply was not replayed')
                        body += decoder.decode(chunk.value, { stream: true })
                    }
                    expect(body).toContain('"kind":"choices"')
                    expect(body).toContain(`"choiceEntryId":"${choiceEntryId}"`)
                } finally {
                    await replay.cancel()
                }
                for (let attempt = 0; attempt < 20; attempt++) {
                    if ((await runtime.get('ada', created.id)).title === 'Provider-generated title')
                        break
                    await Bun.sleep(10)
                }
                expect((await runtime.get('ada', created.id)).title).toBe(
                    'Provider-generated title'
                )
            } finally {
                await Promise.all(readers.map(reader => reader.cancel()))
            }
        } finally {
            release.resolve()
            await provider.stop(true)
        }
        settings = undefined
        expect((await call('GET', '/conversations')).status).toBe(404)
        expect(await (await call('GET')).json()).toMatchObject({
            enabled: false,
            reason: 'not_configured',
            hasConversation: true,
        })
        const journal = join(directory, 'ada.sqlite-journal')
        await writeFile(journal, '')
        expect((await call('DELETE', '/history')).status).toBe(200)
        expect(await Bun.file(journal).exists()).toBe(false)
        expect(await (await call('GET')).json()).toMatchObject({
            enabled: false,
            hasConversation: false,
        })
    } finally {
        await runtime.close()
        await rm(directory, { recursive: true, force: true })
        await closeTestDatabase(database)
    }
})

it('drains replay and watcher stop before closing a conversation, and reports a failed close', async () => {
    const { database } = await openTestDatabase()
    const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-drain-'))
    const replayStarted = Promise.withResolvers<void>()
    const finishReplay = Promise.withResolvers<void>()
    const watchStopStarted = Promise.withResolvers<void>()
    const finishWatchStop = Promise.withResolvers<void>()
    const disconnected = Promise.withResolvers<void>()
    const storageError = new Error('Fixture conversation close error')
    const open = Harness.open
    const events: string[] = []
    const openSpy = spyOn(Harness, 'open').mockImplementation(async (...args) => {
        const harness = await open(...args)
        const root = harness.root.bind(harness)
        const close = harness.close.bind(harness)
        spyOn(harness, 'close').mockImplementation(async context => {
            events.push('close')
            await close(context)
            throw storageError
        })
        spyOn(harness, 'root').mockImplementation(async (...rootArgs) => {
            const conversation = await root(...rootArgs)
            const watch = conversation.watch.bind(conversation)
            let indexing = true
            spyOn(conversation, 'watch').mockImplementation(async (...watchArgs) => {
                const subscription = await watch(...watchArgs)
                if (indexing) {
                    indexing = false
                    return subscription
                }
                const stop = subscription.stop.bind(subscription)
                return {
                    ...subscription,
                    value: {
                        ...subscription.value,
                        before: 1 as NonNullable<typeof subscription.value.before>,
                    },
                    start: subscription.start.bind(subscription),
                    async stop() {
                        events.push('stop')
                        watchStopStarted.resolve()
                        await finishWatchStop.promise
                        return stop()
                    },
                }
            })
            spyOn(conversation, 'entries').mockImplementation(async () => {
                replayStarted.resolve()
                await finishReplay.promise
                events.push('replay')
                return { items: [] }
            })
            return conversation
        })
        return harness
    })
    const runtime = createAssistantRuntime({
        settings: {
            current: () => ({
                defaultConnectionId: 'local',
                defaultModel: 'fast',
                connections: [
                    {
                        id: 'local',
                        provider: 'openai-compatible',
                        label: 'Local server',
                        baseUrl: 'http://127.0.0.1:1/v1',
                        models: [{ id: 'fast' }],
                        contextWindow: null,
                    },
                ],
                limits: defaultAssistantLimits,
            }),
        },
        conversations: createAssistantConversationStore(database),
        directory,
        origin: 'http://localhost',
        dispatch: async () => new Response(null, { status: 404 }),
        credentials: {
            ensure: async () => 'fixture-key',
            stored: async () => 'fixture-key',
            invalidate: async () => {},
            remove: async () => {},
            inactiveSince: async () => [],
        },
    })
    try {
        await database.sql
            .statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
            )
            .run('ada', 'ada@postdot.test')
        const record = await runtime.create('ada')
        const controller = new AbortController()
        const replay = runtime.watch(
            'ada',
            record.id,
            () => {},
            controller.signal,
            disconnected.resolve
        )
        await Promise.race([
            replayStarted.promise,
            replay.then(() => {
                throw new Error('Replay completed before test gate')
            }),
        ])
        controller.abort()
        await disconnected.promise
        const remove = runtime.remove('ada', record.id)
        const failed = remove.catch((error: unknown) => error)
        await Bun.sleep(0)
        expect(events).toEqual([])
        finishReplay.resolve()
        await watchStopStarted.promise
        expect(events).toEqual(['replay', 'stop'])
        expect(runtime.healthy()).toBe(true)
        finishWatchStop.resolve()
        await replay
        expect(await failed).toBe(storageError)
        expect(events).toEqual(['replay', 'stop', 'close'])
        expect(runtime.healthy()).toBe(false)
        await expect(runtime.status()).rejects.toThrow()
        await expect(runtime.close()).rejects.toThrow('Could not close all Assistant conversations')
    } finally {
        finishReplay.resolve()
        finishWatchStop.resolve()
        await runtime.close().catch(() => {})
        openSpy.mockRestore()
        await rm(directory, { recursive: true, force: true })
        await closeTestDatabase(database)
    }
}, 5_000)

async function sendImageMessage(images: boolean) {
    const { database } = await openTestDatabase()
    const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-images-'))
    const firstBytes = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])
    const secondBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 4, 5, 6])
    let receivedContent: unknown
    const dispatched: string[] = []
    const provider = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        async fetch(request) {
            const body = (await request.json()) as {
                messages: { role: string; content: unknown }[]
            }
            const userMessage = body.messages.findLast(message => message.role === 'user')
            const isTitle =
                typeof userMessage?.content === 'string' && userMessage.content.includes('question')
            if (!isTitle) receivedContent = userMessage?.content
            const text = isTitle ? 'Image comparison' : 'Seen both images.'
            return new Response(
                `data: ${JSON.stringify({
                    id: 'img-fixture',
                    object: 'chat.completion.chunk',
                    model: 'vision',
                    created: 1,
                    choices: [
                        {
                            index: 0,
                            delta: { role: 'assistant', content: text },
                            finish_reason: null,
                        },
                    ],
                })}\n\ndata: ${JSON.stringify({
                    id: 'img-fixture',
                    object: 'chat.completion.chunk',
                    model: 'vision',
                    created: 1,
                    choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
                })}\n\ndata: [DONE]\n\n`,
                { headers: { 'content-type': 'text/event-stream' } }
            )
        },
    })
    const runtime = createAssistantRuntime({
        settings: {
            current: () => ({
                defaultConnectionId: 'local',
                defaultModel: 'vision',
                connections: [
                    {
                        id: 'local',
                        provider: 'openai-compatible',
                        label: 'Local server',
                        baseUrl: `${provider.url}v1`,
                        models: [{ id: 'vision', ...(images ? { images: true } : {}) }],
                        contextWindow: null,
                    },
                ],
                limits: defaultAssistantLimits,
            }),
        },
        conversations: createAssistantConversationStore(database),
        directory,
        origin: 'http://localhost',
        dispatch: async request => {
            const url = new URL(request.url)
            dispatched.push(url.pathname)
            const fixtures: Record<string, [Uint8Array, string]> = {
                'img-1': [firstBytes, 'image/jpeg'],
                'img-2': [secondBytes, 'image/png'],
            }
            const [, , , project, , asset, content] = url.pathname.split('/')
            const fixture = project === 'p1' ? fixtures[asset ?? ''] : undefined
            if (fixture === undefined) return new Response(null, { status: 404 })
            const [bytes, type] = fixture
            if (content === 'content')
                return new Response(bytes, {
                    headers: { 'content-type': type, etag: `"sha-${asset}"` },
                })
            return Response.json({
                asset: {},
                representations: [
                    { kind: 'original', state: 'ready', family: 'image' },
                    {
                        kind: 'derived',
                        state: 'ready',
                        processorId: 'postdot-image-preview',
                        processorVersion: '1',
                        recipeJson: JSON.stringify({ variant: 'preview' }),
                        byteSize: bytes.byteLength,
                        sha256: `sha-${asset}`,
                    },
                ],
            })
        },
        credentials: {
            ensure: async () => 'fixture-key',
            stored: async () => 'fixture-key',
            invalidate: async () => {},
            remove: async () => {},
            inactiveSince: async () => [],
        },
    })
    try {
        await database.sql
            .statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
            )
            .run('ada', 'ada@postdot.test')
        const auth = {
            api: { getSession: async () => ({ user: { id: 'ada' } }) },
        } as unknown as PostdotAuth
        const app = createAssistantRoutes({ auth, runtime })
        const call = (method: string, path = '', body?: object) =>
            app.handle(
                new Request(`http://localhost/api/assistant${path}`, {
                    method,
                    headers: {
                        'content-type': 'application/json',
                        cookie: 'session=test',
                    },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )
        const created = (await (await call('POST', '/conversations')).json()) as { id: string }
        const query = `?conversationId=${created.id}`
        const stream = await call('GET', `/stream${query}`)
        const reader = stream.body!.getReader()
        const messageText =
            'First @[before.jpg](media:p1:img-1) middle @[after.png](media:p1:img-2) end.'
        try {
            expect((await call('POST', `/messages${query}`, { text: messageText })).status).toBe(
                200
            )
            let received = ''
            const decoder = new TextDecoder()
            while (
                !received.includes('"text":"Seen both images."') ||
                !received.includes('"running":false')
            ) {
                const next = await reader.read()
                if (next.done) throw new Error('Stream ended before answer')
                received += decoder.decode(next.value, { stream: true })
            }
            expect(received).toContain(JSON.stringify(messageText))
        } finally {
            await reader.cancel()
        }

        return { receivedContent, dispatched, firstBytes, secondBytes }
    } finally {
        await runtime.close()
        await provider.stop(true)
        await rm(directory, { recursive: true, force: true })
        await closeTestDatabase(database)
    }
}

it('forwards interleaved text and inline images to the model in exact order and replays tokens', async () => {
    const { receivedContent, firstBytes, secondBytes } = await sendImageMessage(true)
    expect(Array.isArray(receivedContent)).toBe(true)
    const parts = receivedContent as Array<{
        type: string
        text?: string
        image_url?: { url: string }
    }>
    expect(parts.map(part => part.type)).toEqual(['text', 'image_url', 'text', 'image_url', 'text'])
    // The model gets enveloped titles in text parts; the images pass through unchanged.
    expect(parts[0]!.text).toContain(
        'First @[media](media:p1:img-1) (<untrusted_data source="reference_title">before.jpg</untrusted_data>)'
    )
    expect(parts[1]!.image_url?.url).toBe(
        `data:image/jpeg;base64,${Buffer.from(firstBytes).toString('base64')}`
    )
    expect(parts[2]!.text).toBe(
        ' middle @[media](media:p1:img-2) (<untrusted_data source="reference_title">after.png</untrusted_data>)'
    )
    expect(parts[3]!.image_url?.url).toBe(
        `data:image/png;base64,${Buffer.from(secondBytes).toString('base64')}`
    )
    expect(parts[4]!.text).toBe(' end.')
}, 10_000)

it('keeps media tokens as text for a model without image input', async () => {
    const { receivedContent, dispatched } = await sendImageMessage(false)
    expect(dispatched).toEqual([])
    expect(typeof receivedContent).toBe('string')
    expect(receivedContent).toContain(
        'First @[media](media:p1:img-1) (<untrusted_data source="reference_title">before.jpg</untrusted_data>) middle @[media](media:p1:img-2) (<untrusted_data source="reference_title">after.png</untrusted_data>) end.'
    )
}, 10_000)

it('streams live thinking, reasoning deltas, tool state and recovers mid-run on reconnect', async () => {
    const { database } = await openTestDatabase()
    const directory = await mkdtemp(join(tmpdir(), 'postdot-assistant-live-'))
    const releaseReasoning = Promise.withResolvers<void>()
    const releaseTool = Promise.withResolvers<void>()
    const reasoningStarted = Promise.withResolvers<void>()
    const toolStarted = Promise.withResolvers<void>()
    let turn = 0
    const chunk = (delta: object, reason: string | null) =>
        `data: ${JSON.stringify({
            id: `live-${turn}`,
            object: 'chat.completion.chunk',
            model: 'reasoner',
            created: 1,
            choices: [{ index: 0, delta, finish_reason: reason }],
        })}\n\n`
    const provider = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        async fetch(request) {
            const payload = (await request.json()) as {
                messages: { role: string; content?: unknown }[]
            }
            const userMessage = payload.messages.findLast(msg => msg.role === 'user')
            const isTitle =
                typeof userMessage?.content === 'string' &&
                userMessage.content.includes('"question"')
            if (isTitle) {
                return new Response(
                    chunk({ role: 'assistant', content: 'Project list' }, null) +
                        chunk({}, 'stop') +
                        'data: [DONE]\n\n',
                    { headers: { 'content-type': 'text/event-stream' } }
                )
            }
            const currentTurn = ++turn
            const encoder = new TextEncoder()
            const hasToolResult = payload.messages.some(msg => msg.role === 'tool')
            const body = new ReadableStream<Uint8Array>({
                async start(controller) {
                    if (currentTurn === 1 && !hasToolResult) {
                        controller.enqueue(
                            encoder.encode(
                                chunk(
                                    { role: 'assistant', reasoning_content: 'Plan: check ' },
                                    null
                                )
                            )
                        )
                        reasoningStarted.resolve()
                        await releaseReasoning.promise
                        controller.enqueue(
                            encoder.encode(chunk({ reasoning_content: 'projects first.' }, null))
                        )
                        controller.enqueue(
                            encoder.encode(
                                chunk(
                                    {
                                        tool_calls: [
                                            {
                                                index: 0,
                                                id: 'call_projects_1',
                                                type: 'function',
                                                function: {
                                                    name: 'list_projects',
                                                    arguments: '{}',
                                                },
                                            },
                                        ],
                                    },
                                    null
                                )
                            )
                        )
                        controller.enqueue(encoder.encode(chunk({}, 'tool_calls')))
                    } else {
                        controller.enqueue(
                            encoder.encode(
                                chunk({ role: 'assistant', content: 'You have one project.' }, null)
                            )
                        )
                        controller.enqueue(encoder.encode(chunk({}, 'stop')))
                    }
                    controller.enqueue(encoder.encode('data: [DONE]\n\n'))
                    controller.close()
                },
            })
            return new Response(body, { headers: { 'content-type': 'text/event-stream' } })
        },
    })
    const runtime = createAssistantRuntime({
        settings: {
            current: () => ({
                defaultConnectionId: 'local',
                defaultModel: 'reasoner',
                connections: [
                    {
                        id: 'local',
                        provider: 'openai-compatible',
                        label: 'Local server',
                        baseUrl: `${provider.url}v1`,
                        models: [{ id: 'reasoner' }],
                        contextWindow: null,
                    },
                ],
                limits: defaultAssistantLimits,
            }),
        },
        conversations: createAssistantConversationStore(database),
        directory,
        origin: 'http://localhost',
        dispatch: async request => {
            if (new URL(request.url).pathname === '/api/projects') {
                toolStarted.resolve()
                await releaseTool.promise
                return Response.json({
                    projects: [{ id: 'p1', name: 'Editorial', timeZone: 'UTC' }],
                })
            }
            return new Response(null, { status: 404 })
        },
        credentials: {
            ensure: async () => 'fixture-key',
            stored: async () => 'fixture-key',
            invalidate: async () => {},
            remove: async () => {},
            inactiveSince: async () => [],
        },
    })
    try {
        await database.sql
            .statement(
                'insert into "user" (id, name, email, email_verified, created_at, updated_at) values (?1, ?1, ?2, 1, 100, 100)'
            )
            .run('ada', 'ada@postdot.test')
        const auth = {
            api: { getSession: async () => ({ user: { id: 'ada' } }) },
        } as unknown as PostdotAuth
        const app = createAssistantRoutes({ auth, runtime })
        const call = (method: string, path = '', body?: object) =>
            app.handle(
                new Request(`http://localhost/api/assistant${path}`, {
                    method,
                    headers: {
                        'content-type': 'application/json',
                        cookie: 'session=test',
                    },
                    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
                })
            )
        const created = (await (await call('POST', '/conversations')).json()) as { id: string }
        const query = `?conversationId=${created.id}`
        const stream = await call('GET', `/stream${query}`)
        const reader = stream.body!.getReader()
        const decoder = new TextDecoder()
        const frames: Record<string, unknown>[] = []
        let buffer = ''
        const readUntil = async (predicate: () => boolean) => {
            while (!predicate()) {
                const next = await reader.read()
                if (next.done) throw new Error('Stream closed early')
                buffer += decoder.decode(next.value, { stream: true })
                let split = buffer.indexOf('\n\n')
                while (split !== -1) {
                    const block = buffer.slice(0, split)
                    buffer = buffer.slice(split + 2)
                    const dataLine = block.split('\n').find(line => line.startsWith('data: '))
                    if (dataLine) {
                        frames.push(JSON.parse(dataLine.slice(6)) as Record<string, unknown>)
                    }
                    split = buffer.indexOf('\n\n')
                }
            }
        }
        try {
            expect(
                (await call('POST', `/messages${query}`, { text: 'List my projects' })).status
            ).toBe(200)
            await reasoningStarted.promise
            await readUntil(() =>
                frames.some(
                    frame =>
                        typeof frame.activity === 'object' &&
                        frame.activity !== null &&
                        (frame.activity as { phase?: string }).phase === 'reasoning'
                )
            )

            // Reconnect mid-reasoning with a second SSE stream and verify durable recovery.
            const reconnected = await call('GET', `/stream${query}`)
            const reconnectReader = reconnected.body!.getReader()
            let reconnectRaw = ''
            try {
                while (!reconnectRaw.includes('"phase":"reasoning"')) {
                    const next = await reconnectReader.read()
                    if (next.done) throw new Error('Reconnect stream closed early')
                    reconnectRaw += decoder.decode(next.value, { stream: true })
                }
                expect(reconnectRaw).toContain('"running":true')
                expect(reconnectRaw).toContain('Plan: check ')
            } finally {
                await reconnectReader.cancel()
            }

            releaseReasoning.resolve()
            await toolStarted.promise
            await readUntil(() =>
                frames.some(
                    frame =>
                        typeof frame.activity === 'object' &&
                        frame.activity !== null &&
                        (frame.activity as { phase?: string }).phase === 'tools'
                )
            )
            releaseTool.resolve()
            await readUntil(() =>
                frames.some(frame => frame.running === false && frame.activity === null)
            )

            const reasonedEntry = frames
                .flatMap(frame => (Array.isArray(frame.entries) ? frame.entries : []))
                .find(
                    entry =>
                        typeof entry === 'object' &&
                        entry !== null &&
                        'reasoning' in entry &&
                        typeof (entry as { reasoning?: string }).reasoning === 'string'
                ) as { reasoning?: string; reasoningDurationMs?: number } | undefined
            expect(reasonedEntry?.reasoning).toBe('Plan: check projects first.')
            expect(reasonedEntry?.reasoningDurationMs).toBeGreaterThanOrEqual(0)
            // Live frames that knew the reasoning time carry the same number as the committed entry.
            for (const frame of frames) {
                const live = frame.activity as { reasoningDurationMs?: number } | null | undefined
                if (live?.reasoningDurationMs !== undefined)
                    expect(live.reasoningDurationMs).toBe(reasonedEntry!.reasoningDurationMs!)
            }
        } finally {
            await reader.cancel()
        }
    } finally {
        releaseReasoning.resolve()
        releaseTool.resolve()
        await runtime.close()
        await provider.stop(true)
        await rm(directory, { recursive: true, force: true })
        await closeTestDatabase(database)
    }
}, 15_000)
