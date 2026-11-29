import { expect, test } from 'bun:test'

import { createAssistantRelay } from './relay'

test('relays the session and request body to the leader without accepting client relay headers', async () => {
    let authenticated = 0
    const leader = createAssistantRelay({
        authSecret: 'test-secret',
        isLeader: () => true,
        findAddress: async () => null,
        state: () => ({ ready: true }),
    })
    const server = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        async fetch(request) {
            const rejection = await leader.intercept(request)
            if (rejection) return rejection
            if (request.headers.get('cookie') !== 'postdot.session=fixture')
                return new Response(null, { status: 401 })
            authenticated++
            const body = new Uint8Array(await request.arrayBuffer())
            return Response.json({ bytes: [...body], path: new URL(request.url).search })
        },
    })
    const follower = createAssistantRelay({
        authSecret: 'test-secret',
        isLeader: () => false,
        findAddress: async () => server.url.origin,
        state: () => ({ ready: false }),
    })
    const request = (headers: Record<string, string>) =>
        new Request('http://studio.test/api/assistant/transcriptions?fixture=1', {
            method: 'POST',
            headers: { 'content-type': 'audio/webm', ...headers },
            body: new Uint8Array([0, 42, 255]),
        })
    try {
        const result = await follower.intercept(request({ cookie: 'postdot.session=fixture' }))
        expect(result?.status).toBe(200)
        expect(await result?.json()).toEqual({ bytes: [0, 42, 255], path: '?fixture=1' })
        expect((await follower.intercept(request({ 'x-forwarded-user': 'fixture' })))?.status).toBe(
            401
        )
        expect(
            (await follower.intercept(request({ 'x-postdot-assistant-relay': 'forged' })))?.status
        ).toBe(401)
        const wrongKey = createAssistantRelay({
            authSecret: 'wrong-secret',
            isLeader: () => false,
            findAddress: async () => server.url.origin,
            state: () => ({ ready: false }),
        })
        expect(
            (await wrongKey.intercept(request({ cookie: 'postdot.session=fixture' })))?.status
        ).toBe(503)
        expect(authenticated).toBe(1)
        expect(await follower.diagnostics()).toMatchObject({ ready: true, host: 'remote' })
    } finally {
        await server.stop(true)
    }
})

test('forwards SSE before completion and cancels the leader stream when the client disconnects', async () => {
    const cancelled = Promise.withResolvers<void>()
    const leader = Bun.serve({
        port: 0,
        hostname: '127.0.0.1',
        fetch() {
            return new Response(
                new ReadableStream({
                    start(controller) {
                        controller.enqueue(new TextEncoder().encode(': assistant\n\n'))
                    },
                    cancel() {
                        cancelled.resolve()
                    },
                }),
                { headers: { 'content-type': 'text/event-stream' } }
            )
        },
    })
    const relay = createAssistantRelay({
        authSecret: 'test-secret',
        isLeader: () => false,
        findAddress: async () => leader.url.origin,
        state: () => ({ ready: false }),
    })
    try {
        const response = await relay.intercept(
            new Request('http://studio.test/api/assistant/stream')
        )
        const reader = response!.body!.getReader()
        expect(new TextDecoder().decode((await reader.read()).value)).toBe(': assistant\n\n')
        await reader.cancel()
        await cancelled.promise
    } finally {
        await leader.stop(true)
    }
}, 5_000)

test('cancels an upstream request while awaiting headers and bounds a slow discovery', async () => {
    const started = Promise.withResolvers<void>()
    const aborted = Promise.withResolvers<void>()
    const relay = createAssistantRelay({
        authSecret: 'test-secret',
        isLeader: () => false,
        findAddress: async () => 'http://leader.test',
        state: () => ({ ready: false }),
        fetch: (async (_url, options) => {
            started.resolve()
            await new Promise<void>((_resolve, reject) => {
                options?.signal?.addEventListener('abort', () => {
                    aborted.resolve()
                    reject(new Error('Aborted'))
                })
            })
            return new Response()
        }) as typeof fetch,
    })
    const client = new AbortController()
    const waiting = relay.intercept(
        new Request('http://studio.test/api/assistant', { signal: client.signal })
    )
    await started.promise
    client.abort()
    await aborted.promise
    await waiting

    const unavailable = createAssistantRelay({
        authSecret: 'test-secret',
        isLeader: () => false,
        findAddress: async signal => {
            await Bun.sleep(20)
            signal.throwIfAborted()
            return null
        },
        discoveryTimeoutMs: 5,
        state: () => ({ ready: false }),
    })
    const timedOut = await unavailable.intercept(new Request('http://studio.test/api/assistant'))
    expect(timedOut?.status).toBe(503)
    expect(await timedOut?.json()).toMatchObject({ enabled: false, reason: 'leader_unreachable' })
})

test('returns a retryable problem with a reason when leadership is not ready', async () => {
    let elected = false
    let failed = false
    const relay = createAssistantRelay({
        authSecret: 'test-secret',
        isLeader: () => elected,
        findAddress: async () => null,
        state: () => ({ ready: false, reason: failed ? 'runtime_unavailable' : 'handover' }),
    })
    const status = () => relay.intercept(new Request('http://studio.test/api/assistant'))
    for (const isLeader of [false, true]) {
        elected = isLeader
        const result = await status()
        expect(result?.status).toBe(503)
        expect(result?.headers.get('retry-after')).toBe('2')
        expect(await result?.json()).toMatchObject({
            enabled: false,
            reason: 'handover',
            error: { code: 'assistant_unavailable' },
        })
    }
    failed = true
    expect(await (await status())?.json()).toMatchObject({ reason: 'runtime_unavailable' })
    expect(
        relay.intercept(new Request('http://studio.test/api/settings/assistant'))
    ).toBeUndefined()
})
