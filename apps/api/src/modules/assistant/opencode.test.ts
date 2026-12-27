// cspell:ignore opencode kimi
import { afterEach, describe, expect, test } from 'bun:test'

import { createOpenCodeCatalog } from './opencode'
import { createModelAccess, nameConversation, testConnection } from './provider'
import { defaultAssistantLimits, type AssistantProviderConfig } from './settings'

const paid = { text: { input: { price: 2 }, output: { price: 10 } } }
const nothing = { text: { input: { price: 0 }, output: { price: 0 } } }
const chat = (id: string, more: Record<string, unknown> = {}) => ({
    id,
    object: 'model',
    name: id,
    type: 'chat',
    limit: { context: 200_000, output: 32_000 },
    cost: paid,
    modalities: { input: ['text'] },
    capabilities: { tools: { supported: true } },
    recommended_api: 'chat-completions',
    ...more,
})
const lists = {
    zen: [
        chat('gpt-6.2-sol', { recommended_api: 'responses' }),
        chat('claude-haiku-5-5', { recommended_api: 'messages' }),
        chat('gemini-4-argon', { recommended_api: 'interactions' }),
        chat('big-pickle', { cost: nothing }),
        chat('hy4-flash-free', { cost: undefined }),
        chat('tomorrow-1', {
            name: 'Tomorrow 1',
            modalities: { input: ['text', 'image/png'] },
            // Never followed: the key would go there.
            api: { 'chat-completions': { base_url: 'https://elsewhere.example/v1' } },
        }),
        chat('no-tools-1', { capabilities: { tools: { supported: false } } }),
        { id: 'text-embedding-3-small', object: 'model', type: 'embedding' },
        { object: 'model' },
    ],
    go: [
        chat('kimi-k3', {
            limit: { context: 16_000, output: 512 },
            go: { training: false, limited_regions: false },
        }),
        chat('beam-contributor', { cost: nothing, go: { training: true, limited_regions: true } }),
    ],
}

const realFetch = globalThis.fetch
afterEach(() => {
    globalThis.fetch = realFetch
})

interface Call {
    readonly url: string
    readonly headers: Headers
    readonly body: string
}

/** OpenCode as a client sees it: public lists, and an answer in the protocol of each address. */
function fakeOpenCode(): Call[] {
    const calls: Call[] = []
    globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
        const request = new Request(input as string, init)
        const { pathname, origin } = new URL(request.url)
        if (origin !== 'https://opencode.ai') throw new Error(`Unexpected call to ${origin}`)
        if (pathname === '/inference/v1/models') return Response.json({ data: lists.zen })
        if (pathname === '/inference/go/v1/models') return Response.json({ data: lists.go })
        calls.push({ url: request.url, headers: request.headers, body: await request.text() })
        return new Response(answer(pathname), { headers: { 'content-type': 'text/event-stream' } })
    }) as typeof fetch
    return calls
}

function answer(pathname: string): string {
    const events = (items: readonly unknown[]) =>
        items
            .map(item => {
                const type = (item as { type?: string }).type
                return `${type ? `event: ${type}\n` : ''}data: ${JSON.stringify(item)}\n\n`
            })
            .join('')
    if (pathname.endsWith('/chat/completions'))
        return `${events([
            { id: 'c', choices: [{ index: 0, delta: { role: 'assistant', content: 'OK' } }] },
            { id: 'c', choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] },
        ])}data: [DONE]\n\n`
    if (pathname.endsWith('/messages'))
        return events([
            {
                type: 'message_start',
                message: {
                    id: 'm',
                    type: 'message',
                    role: 'assistant',
                    model: 'm',
                    content: [],
                    usage: { input_tokens: 1, output_tokens: 1 },
                },
            },
            { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
            { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'OK' } },
            { type: 'content_block_stop', index: 0 },
            {
                type: 'message_delta',
                delta: { stop_reason: 'end_turn' },
                usage: { output_tokens: 1 },
            },
            { type: 'message_stop' },
        ])
    if (pathname.endsWith('/responses')) {
        const item = { type: 'message', id: 'i', role: 'assistant', status: 'completed' }
        const text = { type: 'output_text', text: 'OK', annotations: [] }
        return events([
            { type: 'response.created', response: { id: 'r', status: 'in_progress', output: [] } },
            { type: 'response.output_item.added', output_index: 0, item: { ...item, content: [] } },
            {
                type: 'response.content_part.added',
                output_index: 0,
                content_index: 0,
                item_id: 'i',
                part: { ...text, text: '' },
            },
            {
                type: 'response.output_text.delta',
                output_index: 0,
                content_index: 0,
                item_id: 'i',
                delta: 'OK',
            },
            {
                type: 'response.output_item.done',
                output_index: 0,
                item: { ...item, content: [text] },
            },
            {
                type: 'response.completed',
                response: {
                    id: 'r',
                    status: 'completed',
                    output: [{ ...item, content: [text] }],
                    usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 },
                },
            },
        ])
    }
    return events([
        {
            candidates: [
                { content: { role: 'model', parts: [{ text: 'OK' }] }, finishReason: 'STOP' },
            ],
        },
    ])
}

const config = (provider: 'opencode' | 'opencode-go', model: string): AssistantProviderConfig => ({
    provider,
    model,
    apiKey: 'oc_sk_only_for_this_test',
    contextWindow: null,
    limits: defaultAssistantLimits,
})

describe('what OpenCode offers', () => {
    test('free models of OpenCode itself are left out, and named when somebody asks for one', async () => {
        fakeOpenCode()
        const catalog = createOpenCodeCatalog()
        const offered = (await catalog.models('opencode')).map(({ model }) => model.id)
        expect(offered.toSorted()).toEqual([
            'claude-haiku-5-5',
            'gemini-4-argon',
            'gpt-6.2-sol',
            'tomorrow-1',
        ])
        expect(await catalog.refusedModel('opencode', ['gpt-6.2-sol', 'big-pickle'])).toBe(
            'big-pickle'
        )
        expect(await catalog.refusedModel('opencode', ['hy4-flash-free'])).toBe('hy4-flash-free')
        expect(await catalog.refusedModel('opencode', ['gpt-6.2-sol'])).toBeUndefined()
        expect(await catalog.refusedModel('opencode-go', ['beam-contributor'])).toBeUndefined()
    })

    test('a free model of Go says what it asks in return', async () => {
        fakeOpenCode()
        const catalog = createOpenCodeCatalog()
        expect(await catalog.find('opencode-go', 'beam-contributor')).toMatchObject({
            free: true,
            trainsOnData: true,
            limitedRegions: true,
        })
        expect(await catalog.find('opencode-go', 'kimi-k3')).toMatchObject({
            free: false,
            price: { input: 2, output: 10 },
            trainsOnData: false,
            limitedRegions: false,
        })
    })

    test('without the service, the known models serve and the same free ones stay out', async () => {
        const catalog = createOpenCodeCatalog({
            fetch: async () => {
                throw new TypeError('offline')
            },
        })
        const models = await catalog.models('opencode')
        expect(models.length).toBeGreaterThan(10)
        expect(models.some(({ free }) => free)).toBe(false)
        const go = await catalog.models('opencode-go')
        expect(go.filter(({ free }) => free).every(({ trainsOnData }) => trainsOnData)).toBe(true)
    })

    test('a list that can no longer be read keeps the last one', async () => {
        let time = 0
        let answers = true
        let asked = 0
        const catalog = createOpenCodeCatalog({
            now: () => time,
            fetch: async () => {
                asked += 1
                return answers
                    ? Response.json({ data: [chat('tomorrow-1')] })
                    : new Response('', { status: 503 })
            },
        })
        expect(await catalog.models('opencode')).toHaveLength(1)
        answers = false
        time = 24 * 60 * 60_000
        // The first reading after the hour is served at once, and asks the service meanwhile.
        expect(await catalog.models('opencode')).toHaveLength(1)
        expect(asked).toBe(2)
        expect(await catalog.models('opencode')).toHaveLength(1)
    })
})

describe('how Postdot calls OpenCode', () => {
    for (const [provider, model, address] of [
        ['opencode', 'gpt-6.2-sol', '/inference/openai/v1/responses'],
        ['opencode', 'claude-haiku-5-5', '/inference/anthropic/v1/messages'],
        ['opencode', 'gemini-4-argon', '/inference/google/v1beta/models/'],
        ['opencode', 'tomorrow-1', '/inference/openai/v1/chat/completions'],
        ['opencode-go', 'kimi-k3', '/inference/go/openai/v1/chat/completions'],
    ] as const)
        test(`${provider} ${model}: its address, its own name and a session`, async () => {
            const calls = fakeOpenCode()
            expect(await testConnection(config(provider, model))).toMatchObject({ ok: true, model })
            expect(calls).toHaveLength(1)
            const [call] = calls
            expect(new URL(call!.url).pathname).toStartWith(address)
            expect(call!.headers.get('user-agent')).toMatch(/^postdot\/\S+$/)
            expect(call!.headers.get('x-opencode-session')).toMatch(/^\S{16,}$/)
            expect(call!.headers.get('x-opencode-client')).toBeNull()
            expect(JSON.stringify([...call!.headers])).toContain('oc_sk_only_for_this_test')
        })

    test('a model listed as text only does not get pictures from an earlier turn', async () => {
        const calls = fakeOpenCode()
        const access = await createModelAccess(config('opencode-go', 'kimi-k3'))
        await access.models.completeSimple(access.model, {
            messages: [
                {
                    role: 'user',
                    timestamp: 0,
                    content: [
                        { type: 'text', text: 'Question' },
                        { type: 'image', mimeType: 'image/png', data: 'aGVsbG8=' },
                    ],
                },
            ],
        })
        expect(calls[0]?.body).toContain('Question')
        expect(calls[0]?.body).not.toContain('aGVsbG8=')
    })

    test('the service can lower both limits of a bundled model', async () => {
        fakeOpenCode()
        const access = await createModelAccess({
            ...config('opencode-go', 'kimi-k3'),
            contextWindow: 64_000,
        })
        expect(access.model.maxTokens).toBeLessThanOrEqual(512)
        expect(access.contextWindow).toBe(16_000)
        expect(access.knownContextWindow).toBe(16_000)
    })

    for (const [provider, model, status, type, message, advice] of [
        [
            'opencode',
            'gpt-6.2-sol',
            429,
            'FreeUsageLimitError',
            'Free models work in OpenCode',
            /paid/i,
        ],
        [
            'opencode',
            'claude-haiku-5-5',
            400,
            'invalid_request_error',
            'Your balance is empty',
            /credit|fund/i,
        ],
        ['opencode-go', 'kimi-k3', 403, 'permission_error', 'Permission denied', /subscription/i],
        ['opencode-go', 'kimi-k3', 401, 'authentication_error', 'Unauthorized', /key/i],
        ['opencode-go', 'kimi-k3', 404, 'model_not_found', 'Model removed', /another model/i],
        ['opencode-go', 'kimi-k3', 429, 'rate_limit_error', 'Daily limit exceeded', /daily/i],
    ] as const)
        test(`${provider} explains ${type} without showing a response body`, async () => {
            const settings = config(provider, model)
            const list = provider === 'opencode' ? lists.zen : lists.go
            globalThis.fetch = (async (input: string) =>
                String(input).endsWith('/models')
                    ? Response.json({ data: list })
                    : Response.json(
                          { error: { type, message } },
                          { status }
                      )) as unknown as typeof fetch
            const result = await testConnection(settings)
            expect(result.ok).toBe(false)
            if (!result.ok) {
                expect(result.message).not.toContain('{')
                expect(result.message).toMatch(advice)
            }
        })

    test('a reply cut off at the output limit is not a successful check', async () => {
        globalThis.fetch = (async (input: string) =>
            String(input).endsWith('/models')
                ? Response.json({ data: lists.go })
                : new Response(answer('/chat/completions').replace('"stop"', '"length"'), {
                      headers: { 'content-type': 'text/event-stream' },
                  })) as unknown as typeof fetch
        expect(await testConnection(config('opencode-go', 'kimi-k3'))).toMatchObject({
            ok: false,
            message: expect.stringMatching(/cut|limit/i),
        })
    })

    test('a conversation keeps one session, title included, and never tells its identifier', async () => {
        const calls = fakeOpenCode()
        const settings = config('opencode-go', 'kimi-k3')
        const ask = async (conversationId: string, sessionId?: string) => {
            const access = await createModelAccess(settings, conversationId)
            await access.models.completeSimple(
                access.model,
                { messages: [{ role: 'user', content: 'Hello', timestamp: 0 }] },
                sessionId === undefined ? {} : { sessionId }
            )
        }
        await ask('conversation-one', 'chosen-by-the-harness')
        await ask('conversation-one')
        await nameConversation(settings, 'Hello', 'Hi', 'conversation-one')
        await ask('conversation-two')
        const sessions = calls.map(({ headers }) => headers.get('x-opencode-session'))
        expect(new Set(sessions.slice(0, 3)).size).toBe(1)
        expect(sessions[3]).not.toBe(sessions[0])
        expect(sessions.join()).not.toContain('conversation-one')
    })
})
