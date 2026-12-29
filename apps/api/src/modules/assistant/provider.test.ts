import { afterEach, describe, expect, test } from 'bun:test'

import { createModels } from '@earendil-works/pi-ai'
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter'
import { assistantTranscriptRows } from '@postdot/core/assistant-conversation'
import { assistantRegions } from '@postdot/core/assistant-models'

import { createModelAccess, listCatalogModels, testConnection } from './provider'
import { defaultAssistantLimits, type AssistantProviderKind } from './settings'
import { renderEntry } from './view'

const closedAuth = { env: async () => undefined, fileExists: async () => false }

function loadBundledOpenRouterModels() {
    const models = createModels({ authContext: closedAuth })
    const provider = openrouterProvider()
    models.setProvider(provider)
    return models.getModels(provider.id)
}

function isZeroCost(cost: {
    readonly input: number
    readonly output: number
    readonly cacheRead: number
    readonly cacheWrite: number
}) {
    return cost.input === 0 && cost.output === 0 && cost.cacheRead === 0 && cost.cacheWrite === 0
}

/** OpenRouter meta-routers report placeholder zero cost because pricing depends on the routed model. */
function isOpenRouterMetaRouter(id: string) {
    return id === 'auto' || id.startsWith('openrouter/') || id.endsWith('-router')
}

describe('OpenRouter :free model catalog contract', () => {
    test('pins :free model IDs, (free) display suffixes and zero pricing in the bundled catalog', () => {
        const all = loadBundledOpenRouterModels()
        const freeVariantModels = all.filter(model => model.id.endsWith(':free'))

        // If OpenRouter stops tagging free variants with `:free`, this breaks here instead of silently hiding UI badges.
        expect(freeVariantModels.length).toBeGreaterThan(0)

        for (const model of freeVariantModels) {
            expect(model.id).toMatch(/^[^/\s]+\/[^/\s]+:free$/)
            expect(isZeroCost(model.cost)).toBe(true)
            expect(model.name).toMatch(/\(free\)\s*$/i)
        }
    })

    test('ensures no priced OpenRouter model carries the :free suffix', () => {
        const all = loadBundledOpenRouterModels()
        const pricedWithFreeSuffix = all.filter(
            model => model.id.endsWith(':free') && (model.cost.input > 0 || model.cost.output > 0)
        )
        expect(pricedWithFreeSuffix).toEqual([])
    })

    test('flags zero-cost non-router models that drop the :free suffix', () => {
        const all = loadBundledOpenRouterModels()
        const untaggedConcreteFreeModels = all.filter(
            model =>
                isZeroCost(model.cost) &&
                !model.id.endsWith(':free') &&
                !isOpenRouterMetaRouter(model.id)
        )
        expect(untaggedConcreteFreeModels).toEqual([])
    })

    test('exposes OpenRouter :free models through listCatalogModels with preserved IDs and names', async () => {
        const listed = await listCatalogModels('openrouter')
        const freeEntries = listed.filter(entry => entry.id.endsWith(':free'))
        expect(freeEntries.length).toBeGreaterThan(0)
        for (const entry of freeEntries) {
            expect(entry.name).toMatch(/\(free\)\s*$/i)
            expect(entry.contextWindow).toBeGreaterThan(0)
        }
    })
})

describe('services with an API key', () => {
    const realFetch = globalThis.fetch
    afterEach(() => {
        globalThis.fetch = realFetch
    })

    function refuseEverything(status: number, body: unknown) {
        const calls: Request[] = []
        globalThis.fetch = (async (input: string, init?: RequestInit) => {
            calls.push(new Request(input, init))
            return Response.json(body, { status, headers: { 'x-should-retry': 'false' } })
        }) as unknown as typeof fetch
        return calls
    }
    const connection = (provider: AssistantProviderKind, model: string, baseUrl?: string) => ({
        provider,
        model,
        ...(baseUrl === undefined ? {} : { baseUrl }),
        apiKey: 'key-only-for-this-test',
        contextWindow: null,
        limits: defaultAssistantLimits,
    })

    for (const [provider, model, address, china] of [
        ['mistral', 'mistral-large-latest', 'https://api.mistral.ai/v1/'],
        ['meta', 'muse-spark-1.3', 'https://api.meta.ai/v1/responses'],
        ['deepseek', 'deepseek-flash', 'https://api.deepseek.com/chat/completions'],
        ['groq', 'openai/gpt-oss-120b', 'https://api.groq.com/openai/v1/chat/completions'],
        ['minimax', 'MiniMax-M4', 'https://api.minimax.io/anthropic/v1/messages'],
        [
            'minimax',
            'MiniMax-M4',
            'https://api.minimaxi.com/anthropic/v1/messages',
            assistantRegions.minimax!.china,
        ],
        ['moonshotai', 'kimi-k3.1-pro', 'https://api.moonshot.ai/v1/chat/completions'],
        [
            'moonshotai',
            'kimi-k3.1-pro',
            'https://api.moonshot.cn/v1/chat/completions',
            assistantRegions.moonshotai!.china,
        ],
        [
            'vercel-ai-gateway',
            'anthropic/claude-haiku-5.5',
            'https://ai-gateway.vercel.sh/v1/messages',
        ],
        ['xai', 'grok-4.7', 'https://api.x.ai/v1/responses'],
        // The GLM Coding Plan has its own address, which Postdot may not use.
        ['zai', 'glm-5.4', 'https://api.z.ai/api/paas/v4/chat/completions'],
        ['zai', 'newer-than-the-catalog', 'https://api.z.ai/api/paas/v4/chat/completions'],
        [
            'zai',
            'glm-5.4',
            'https://open.bigmodel.cn/api/paas/v4/chat/completions',
            assistantRegions.zai!.china,
        ],
    ] as const)
        test(`${provider}, ${model}: the key goes to ${address}, under the name of Postdot`, async () => {
            const calls = refuseEverything(402, { message: 'Payment required' })
            const result = await testConnection(connection(provider, model, china))
            expect(result).toMatchObject({ ok: false, message: expect.stringContaining('402') })
            expect(calls).toHaveLength(1)
            expect(calls[0]!.url).toStartWith(address)
            expect(
                calls[0]!.headers.get('x-api-key') ??
                    calls[0]!.headers.get('authorization')?.replace('Bearer ', '')
            ).toBe('key-only-for-this-test')
            expect(calls[0]!.headers.get('user-agent')).toBe('Postdot')
        })

    // The refusals as the services write them.
    for (const [provider, model, status, body, message] of [
        [
            'zai',
            'glm-5.4',
            429,
            {
                error: {
                    code: '1113',
                    message: 'Insufficient balance or no resource package. Please recharge.',
                },
            },
            /balance is empty/,
        ],
        [
            'moonshotai',
            'kimi-k3',
            429,
            {
                error: {
                    type: 'exceeded_current_quota_error',
                    message: 'Account balance is insufficient or the account has been disabled',
                },
            },
            /balance is empty/,
        ],
        [
            'deepseek',
            'deepseek-flash',
            402,
            { error: { message: 'Insufficient Balance' } },
            /balance is empty/,
        ],
        [
            'groq',
            'openai/gpt-oss-20b',
            429,
            { error: { message: 'Rate limit reached on tokens per day (TPD): Limit 200000' } },
            /daily limit/,
        ],
        [
            'xai',
            'grok-4.7',
            400,
            { error: 'Incorrect API key provided: ke***st' },
            /rejected the API key/,
        ],
        [
            'zai',
            'glm-0',
            400,
            { error: { code: '1211', message: 'Unknown Model, please check the model code.' } },
            /could not find this model/,
        ],
        [
            'minimax',
            'MiniMax-M4',
            401,
            { type: 'error', error: { type: 'authentication_error', message: 'login fail' } },
            /rejected the API key/,
        ],
    ] as const)
        test(`${provider} ${status}: says ${message.source}`, async () => {
            refuseEverything(status, body)
            expect(await testConnection(connection(provider, model))).toMatchObject({
                ok: false,
                message: expect.stringMatching(message),
            })
        })

    test('the lists hold only models that can talk with the Assistant', async () => {
        const vercel = (await listCatalogModels('vercel-ai-gateway')).map(({ id }) => id)
        expect(vercel).toContain('anthropic/claude-haiku-5.5')
        expect(vercel.filter(id => /-batch$|safeguard|voice|stealth|quiverai/.test(id))).toEqual([])
        expect((await listCatalogModels('groq')).map(({ id }) => id)).not.toContain(
            'openai/gpt-oss-safeguard-20b'
        )
        const kimi = (await listCatalogModels('moonshotai')).map(({ id }) => id)
        expect(kimi).toContain('kimi-k3.1-pro')
        expect(kimi.some(id => id.startsWith('kimi-k2'))).toBe(false)
    })
})

test('a refusal that repeats the key is kept without it, in the events and in the result', async () => {
    const apiKey = 'sk-repeated-by-the-provider'
    const upstream = Bun.serve({
        port: 0,
        fetch: () => Response.json({ error: { message: `Bad key ${apiKey}` } }, { status: 401 }),
    })
    try {
        const access = await createModelAccess({
            provider: 'openai-compatible',
            baseUrl: `http://127.0.0.1:${upstream.port}/v1`,
            model: 'any',
            apiKey,
            contextWindow: null,
            limits: defaultAssistantLimits,
        })
        const ask = () =>
            access.models.streamSimple(
                access.model,
                { messages: [{ role: 'user', content: 'Hello', timestamp: 0 }] },
                { maxRetries: 0 }
            )
        const events: unknown[] = []
        for await (const event of ask()) events.push(event)
        const result = await ask().result()
        expect(result.errorMessage).toContain('[key]')
        expect(JSON.stringify([events, result])).not.toContain(apiKey)
    } finally {
        await upstream.stop(true)
    }
})

test('a provider error mid-call leaves no completed action in history', async () => {
    const delta = {
        role: 'assistant',
        tool_calls: [
            {
                index: 0,
                id: 'cancel',
                type: 'function',
                function: { name: 'cancel_publications', arguments: '{"publicationIds":' },
            },
        ],
    }
    const chunks = [
        { id: 'stream', choices: [{ index: 0, delta, finish_reason: null }] },
        { error: { code: 429, message: 'Daily limit exceeded' } },
    ]
    const upstream = Bun.serve({
        hostname: '127.0.0.1',
        port: 0,
        fetch: () =>
            new Response(chunks.map(chunk => `data: ${JSON.stringify(chunk)}\n\n`).join(''), {
                headers: { 'content-type': 'text/event-stream' },
            }),
    })
    try {
        const { models, model } = await createModelAccess({
            provider: 'openai-compatible',
            baseUrl: `${upstream.url}v1`,
            model: 'chat',
            contextWindow: null,
            limits: defaultAssistantLimits,
        })
        const result = await models
            .streamSimple(
                model,
                {
                    messages: [{ role: 'user', content: 'Cancel the newsletter', timestamp: 0 }],
                },
                { maxRetries: 0 }
            )
            .result()
        expect(result.stopReason).toBe('error')
        const entry = renderEntry({ id: '2', kind: 'pi.assistant', model: [result] })
        expect(assistantTranscriptRows(entry ? [entry] : [])).toEqual([])
    } finally {
        await upstream.stop(true)
    }
})
