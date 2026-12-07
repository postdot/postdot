import { expect, spyOn, test } from 'bun:test'
import * as os from 'node:os'

import type { PostdotAuth } from '@postdot/auth'

import { createAssistantRelay, defaultAssistantInternalUrl } from './relay'

const cookie = 'postdot.session=fixture'
const auth = {
    api: {
        getSession: async ({ headers }: { headers: Headers }) =>
            headers.get('cookie') === cookie ? { user: { id: 'fixture' } } : null,
    },
} as unknown as PostdotAuth
const createRelay = (
    options: Omit<Parameters<typeof createAssistantRelay>[0], 'auth' | 'configured'>
) => createAssistantRelay({ auth, configured: () => true, ...options })

test('relays the session and request body to the leader without accepting client relay headers', async () => {
    let authenticated = 0
    let revoked = false
    const leader = createRelay({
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
            if (revoked || request.headers.get('cookie') !== cookie)
                return new Response(null, { status: 401 })
            authenticated++
            const body = new Uint8Array(await request.arrayBuffer())
            return Response.json({ bytes: [...body], path: new URL(request.url).search })
        },
    })
    const follower = createRelay({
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
        const wrongKey = createRelay({
            authSecret: 'wrong-secret',
            isLeader: () => false,
            findAddress: async () => server.url.origin,
            state: () => ({ ready: false }),
        })
        expect(
            (await wrongKey.intercept(request({ cookie: 'postdot.session=fixture' })))?.status
        ).toBe(503)
        revoked = true
        const deniedByLeader = await follower.intercept(request({ cookie }))
        expect(deniedByLeader?.status).toBe(401)
        expect(authenticated).toBe(1)
        expect(await follower.diagnostics()).toMatchObject({ ready: true, host: 'remote' })
    } finally {
        await server.stop(true)
    }
})

test.each(['', '?scope=workspace'])(
    'forwards SSE%s before completion and cancels the leader stream',
    async query => {
        const cancelled = Promise.withResolvers<void>()
        const leader = Bun.serve({
            port: 0,
            hostname: '127.0.0.1',
            fetch(request) {
                return new Response(
                    new ReadableStream({
                        start(controller) {
                            controller.enqueue(
                                new TextEncoder().encode(`: ${new URL(request.url).search}\n\n`)
                            )
                        },
                        cancel() {
                            cancelled.resolve()
                        },
                    }),
                    { headers: { 'content-type': 'text/event-stream' } }
                )
            },
        })
        let configured = false
        const findAddress = async () => leader.url.origin
        const relay = createAssistantRelay({
            auth,
            configured: () => configured,
            authSecret: 'test-secret',
            isLeader: () => false,
            findAddress,
            state: () => ({ ready: false }),
        })
        try {
            const request = () =>
                new Request(`http://studio.test/api/assistant/stream${query}`, {
                    headers: { cookie },
                })
            expect(relay.intercept(request())).toBeUndefined()
            configured = true
            const response = await relay.intercept(request())
            expect(response?.status).toBe(200)
            const reader = response!.body!.getReader()
            expect(new TextDecoder().decode((await reader.read()).value)).toBe(`: ${query}\n\n`)
            await reader.cancel()
            await cancelled.promise
        } finally {
            await leader.stop(true)
        }
    },
    5_000
)

test('cancels an upstream request while awaiting headers and bounds a slow discovery', async () => {
    const started = Promise.withResolvers<void>()
    const aborted = Promise.withResolvers<void>()
    const relay = createRelay({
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
        new Request('http://studio.test/api/assistant', {
            signal: client.signal,
            headers: { cookie },
        })
    )
    await started.promise
    client.abort()
    await aborted.promise
    await waiting

    const unavailable = createRelay({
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
    const timedOut = await unavailable.intercept(
        new Request('http://studio.test/api/assistant', { headers: { cookie } })
    )
    expect(timedOut?.status).toBe(503)
    expect(await timedOut?.json()).toMatchObject({ enabled: false, reason: 'leader_unreachable' })
})

test('returns a retryable problem with a reason when leadership is not ready', async () => {
    let elected = false
    let failed = false
    const relay = createRelay({
        authSecret: 'test-secret',
        isLeader: () => elected,
        findAddress: async () => null,
        state: () => ({ ready: false, reason: failed ? 'runtime_unavailable' : 'handover' }),
    })
    const status = () =>
        relay.intercept(new Request('http://studio.test/api/assistant', { headers: { cookie } }))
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

test('does not advertise IPv4 link-local addresses', () => {
    const address = {
        family: 'IPv4' as const,
        internal: false,
        address: '169.254.1.2',
        netmask: '255.255.0.0',
        mac: '00:00:00:00:00:00',
        cidr: '169.254.1.2/16',
    }
    const network = spyOn(os, 'networkInterfaces').mockReturnValue({
        link: [address],
        private: [{ ...address, address: '10.0.0.2', cidr: '10.0.0.2/24' }],
    })
    try {
        expect(defaultAssistantInternalUrl(3000)).toBe('http://10.0.0.2:3000')
    } finally {
        network.mockRestore()
    }
})

test('strips hop-by-hop headers and cancels failed probe bodies', async () => {
    let cancelled = false
    const relay = createRelay({
        authSecret: 'test-secret',
        isLeader: () => false,
        findAddress: async () => 'http://leader.test',
        state: () => ({ ready: false }),
        fetch: (async (_url, options) => {
            if (new Headers(options?.headers).get('x-postdot-assistant-relay')?.includes('.probe.'))
                return new Response(
                    new ReadableStream({
                        cancel: () => {
                            cancelled = true
                        },
                    }),
                    { status: 503 }
                )
            return new Response('fixture', {
                headers: {
                    connection: 'X-Internal, upgrade',
                    'x-internal': 'fixture',
                    'keep-alive': 'timeout=5',
                    'proxy-authenticate': 'Basic',
                    'proxy-authorization': 'Basic',
                    te: 'trailers',
                    trailer: 'X-Metadata',
                    'transfer-encoding': 'chunked',
                    upgrade: 'websocket',
                    'x-end-to-end': 'preserved',
                },
            })
        }) as typeof fetch,
    })
    const response = await relay.intercept(
        new Request('http://studio.test/api/assistant', { headers: { cookie } })
    )
    expect(Object.fromEntries(response!.headers)).toEqual({
        'x-end-to-end': 'preserved',
    })
    expect(await response?.text()).toBe('fixture')
    expect(await relay.diagnostics()).toMatchObject({ ready: false, reason: 'leader_unreachable' })
    expect(cancelled).toBe(true)
})

test('serves Assistant memory on every server and relays memory Undo to the leader', async () => {
    let relayed = 0
    const follower = createRelay({
        authSecret: 'test-secret',
        isLeader: () => false,
        findAddress: async () => {
            relayed++
            return null
        },
        state: () => ({ ready: false }),
    })
    const request = (path: string, method = 'GET') =>
        new Request(`http://studio.test${path}`, { method, headers: { cookie } })
    // Memory and shared conversations live in the database: no relay, whatever the caller.
    for (const path of [
        '/api/assistant/memories',
        '/api/assistant/memories/export',
        '/api/assistant/memories/m1',
        '/api/assistant/memory-settings',
        '/api/assistant/shared/conversations',
        '/api/assistant/shared/conversations/c1/messages',
        '/api/assistant/shared/search',
        '/api/assistant/shared/inbox',
    ])
        expect(await follower.intercept(request(path))).toBeUndefined()
    expect(relayed).toBe(0)
    // Undo reads the conversation the leader holds.
    expect(await follower.intercept(request('/api/assistant/memory-undo', 'POST'))).toBeDefined()
})
