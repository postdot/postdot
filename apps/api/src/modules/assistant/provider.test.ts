import { afterEach, describe, expect, test } from 'bun:test'

import { createModels } from '@earendil-works/pi-ai'
import { openrouterProvider } from '@earendil-works/pi-ai/providers/openrouter'

import { listCatalogModels, testConnection } from './provider'
import { defaultAssistantLimits } from './settings'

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

describe('Mistral and Meta', () => {
    const realFetch = globalThis.fetch
    afterEach(() => {
        globalThis.fetch = realFetch
    })

    for (const [provider, model, address] of [
        ['mistral', 'mistral-large-latest', 'https://api.mistral.ai/v1/'],
        ['meta', 'muse-spark-1.3', 'https://api.meta.ai/v1/responses'],
    ] as const)
        test(`${provider}: the saved key goes to its API, under the name of Postdot`, async () => {
            const calls: Request[] = []
            globalThis.fetch = (async (input: string, init?: RequestInit) => {
                calls.push(new Request(input, init))
                return Response.json({ message: 'Payment required' }, { status: 402 })
            }) as unknown as typeof fetch
            const result = await testConnection({
                provider,
                model,
                apiKey: 'key-only-for-this-test',
                contextWindow: null,
                limits: defaultAssistantLimits,
            })
            expect(result).toMatchObject({ ok: false, message: expect.stringContaining('402') })
            if (!result.ok) {
                expect(result.message).not.toContain('{')
                expect(result.message).toMatch(/credit|payment|billing/i)
            }
            expect(calls).toHaveLength(1)
            expect(calls[0]!.url).toStartWith(address)
            expect(calls[0]!.headers.get('authorization')).toBe('Bearer key-only-for-this-test')
            expect(calls[0]!.headers.get('user-agent')).toBe('Postdot')
        })
})
