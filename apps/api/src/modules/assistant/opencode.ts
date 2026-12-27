// cspell:ignore opencode
import { createHash, randomUUID } from 'node:crypto'

import type { Api, Model, Provider, SimpleStreamOptions } from '@earendil-works/pi-ai'
import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

import { readReleaseInfo } from '../../release'

/**
 * OpenCode Models (pay as you go, called Zen before) and OpenCode Go (subscription).
 *
 * What they serve changes every week, so the list is read from the service. pi-ai supplies the
 * wire protocols and their addresses: an address in the downloaded list is never used, because
 * the person's key is sent there.
 *
 * OpenCode's rules for other clients (opencode.ai/docs/console/harnesses and /go, read on
 * 26 December 2026): an API key, the client's own user agent, the same `x-opencode-session` for
 * a whole conversation, and no free model of the pay-as-you-go list, which is for OpenCode only.
 */
export type OpenCodeKind = 'opencode' | 'opencode-go'

export function isOpenCode(kind: string): kind is OpenCodeKind {
    return kind === 'opencode' || kind === 'opencode-go'
}

export const openCodeUserAgent = () => `postdot/${readReleaseInfo().version ?? 'dev'}`

const listAddresses: Record<OpenCodeKind, string> = {
    opencode: 'https://opencode.ai/inference/v1/models',
    'opencode-go': 'https://opencode.ai/inference/go/v1/models',
}
const listTimeoutMs = 4_000
const listLifetimeMs = 60 * 60_000
const retryAfterMs = 60_000

const priceSchema = Type.Object({ price: Type.Number({ minimum: 0 }) })
const listedModelSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: 200 }),
    name: Type.Optional(Type.String({ minLength: 1, maxLength: 200 })),
    // Everything below is missing while the service cannot read its own catalog.
    type: Type.Optional(Type.String()),
    limit: Type.Optional(
        Type.Object({
            context: Type.Integer({ minimum: 1 }),
            output: Type.Optional(Type.Integer({ minimum: 1 })),
        })
    ),
    cost: Type.Optional(
        Type.Object({
            text: Type.Optional(Type.Object({ input: priceSchema, output: priceSchema })),
        })
    ),
    modalities: Type.Optional(Type.Object({ input: Type.Array(Type.String()) })),
    capabilities: Type.Optional(
        Type.Object({ tools: Type.Optional(Type.Object({ supported: Type.Boolean() })) })
    ),
    recommended_api: Type.Optional(Type.String()),
    go: Type.Optional(
        Type.Object({
            training: Type.Optional(Type.Boolean()),
            limited_regions: Type.Optional(Type.Boolean()),
        })
    ),
})
type ListedModel = Static<typeof listedModelSchema>
const listSchema = Type.Object({ data: Type.Array(Type.Unknown(), { maxItems: 5_000 }) })

export interface OpenCodeModel {
    readonly model: Model<Api>
    /** US dollars per million tokens. */
    readonly price: { readonly input: number; readonly output: number }
    readonly free: boolean
    readonly trainsOnData: boolean
    readonly limitedRegions: boolean
}

interface OpenCodeList {
    readonly models: ReadonlyMap<string, OpenCodeModel>
    /** Free models of the pay-as-you-go list, which answer only to OpenCode itself. */
    readonly refused: ReadonlySet<string>
    readonly unsupported: ReadonlySet<string>
}

const wireProtocols: Readonly<Record<string, Api>> = {
    'chat-completions': 'openai-completions',
    responses: 'openai-responses',
    messages: 'anthropic-messages',
    interactions: 'google-generative-ai',
    'generate-content': 'google-generative-ai',
}

function template(bundled: readonly Model<Api>[], listed: ListedModel | undefined): Model<Api> {
    const api = wireProtocols[listed?.recommended_api ?? ''] ?? 'openai-completions'
    const found = bundled.find(model => model.api === api) ?? bundled[0]
    if (found === undefined) throw new Error('No OpenCode model is known')
    return found
}

/** A model newer than pi-ai: its protocol and address, with what the service says of it. */
function newerModel(bundled: readonly Model<Api>[], listed: ListedModel): Model<Api> {
    const base = template(bundled, listed)
    const contextWindow = listed.limit?.context ?? 32_000
    return {
        ...base,
        id: listed.id,
        name: listed.name ?? listed.id,
        reasoning: false,
        input: ['text'],
        cost: {
            input: listed.cost?.text?.input.price ?? 0,
            output: listed.cost?.text?.output.price ?? 0,
            cacheRead: 0,
            cacheWrite: 0,
        },
        contextWindow,
        maxTokens: Math.min(listed.limit?.output ?? 8_000, Math.floor(contextWindow / 4)),
    }
}

export function readOpenCodeList(
    kind: OpenCodeKind,
    bundled: readonly Model<Api>[],
    /** Undefined when the service did not answer: the models pi-ai knows are used instead. */
    data: readonly unknown[] | undefined
): OpenCodeList {
    const known = new Map(bundled.map(model => [model.id, model]))
    const models = new Map<string, OpenCodeModel>()
    const refused = new Set<string>()
    const unsupported = new Set<string>()
    const listed: readonly ListedModel[] =
        data?.filter(item => Value.Check(listedModelSchema, item)) ??
        bundled.map(({ id }) => ({ id }))
    for (const item of listed) {
        const bundledModel = known.get(item.id)
        if (item.type === undefined && bundledModel === undefined) continue
        if (
            (item.type !== undefined && item.type !== 'chat') ||
            item.capabilities?.tools?.supported === false
        ) {
            unsupported.add(item.id)
            continue
        }
        const model = bundledModel ?? newerModel(bundled, item)
        const price = {
            input: item.cost?.text?.input.price ?? model.cost.input,
            output: item.cost?.text?.output.price ?? model.cost.output,
        }
        const free = price.input === 0 && price.output === 0
        if (kind === 'opencode' && (free || item.id.endsWith('-free'))) {
            refused.add(item.id)
            continue
        }
        models.set(item.id, {
            model: {
                ...model,
                input:
                    item.modalities === undefined
                        ? model.input
                        : item.modalities.input.some(kind => kind.startsWith('image'))
                          ? ['text', 'image']
                          : ['text'],
                maxTokens: Math.min(model.maxTokens, item.limit?.output ?? model.maxTokens),
                contextWindow: Math.min(
                    model.contextWindow,
                    item.limit?.context ?? model.contextWindow
                ),
            },
            price,
            free,
            // Go gives a model away in exchange for the data, so an unknown answer is a yes.
            trainsOnData: item.go?.training ?? (kind === 'opencode-go' && free),
            limitedRegions: item.go?.limited_regions ?? false,
        })
    }
    return { models, refused, unsupported }
}

export function createOpenCodeCatalog(
    options: {
        readonly fetch?: (address: string, init: RequestInit) => Promise<Response>
        readonly now?: () => number
    } = {}
) {
    const request =
        options.fetch ?? ((address: string, init: RequestInit) => globalThis.fetch(address, init))
    const now = options.now ?? Date.now
    const kept = new Map<OpenCodeKind, { readonly list: OpenCodeList; readonly until: number }>()
    const running = new Map<OpenCodeKind, Promise<OpenCodeList>>()

    async function bundledModels(kind: OpenCodeKind): Promise<readonly Model<Api>[]> {
        return (await openCodeProvider(kind)).getModels()
    }

    async function download(kind: OpenCodeKind): Promise<readonly unknown[] | undefined> {
        try {
            // The list is public: the key is not sent for it.
            const response = await request(listAddresses[kind], {
                headers: { accept: 'application/json', 'user-agent': openCodeUserAgent() },
                redirect: 'error',
                signal: AbortSignal.timeout(listTimeoutMs),
            })
            if (!response.ok) return undefined
            const body: unknown = await response.json()
            return Value.Check(listSchema, body) && body.data.length > 0 ? body.data : undefined
        } catch {
            return undefined
        }
    }

    function refresh(kind: OpenCodeKind): Promise<OpenCodeList> {
        const under = running.get(kind)
        if (under !== undefined) return under
        const work = (async () => {
            const [bundled, data] = await Promise.all([bundledModels(kind), download(kind)])
            const list =
                (data === undefined ? kept.get(kind)?.list : undefined) ??
                readOpenCodeList(kind, bundled, data)
            kept.set(kind, {
                list,
                until: now() + (data === undefined ? retryAfterMs : listLifetimeMs),
            })
            return list
        })().finally(() => running.delete(kind))
        running.set(kind, work)
        return work
    }

    /** Waits for the service only the first time; afterwards the last list serves meanwhile. */
    async function list(kind: OpenCodeKind): Promise<OpenCodeList> {
        const last = kept.get(kind)
        if (last === undefined) return refresh(kind)
        if (last.until <= now()) void refresh(kind).catch(() => undefined)
        return last.list
    }

    return {
        async models(kind: OpenCodeKind): Promise<readonly OpenCodeModel[]> {
            return [...(await list(kind)).models.values()]
        },

        async find(kind: OpenCodeKind, id: string): Promise<OpenCodeModel | undefined> {
            return (await list(kind)).models.get(id)
        },

        /** The first of these models that OpenCode keeps for its own app. */
        async refusedModel(
            kind: OpenCodeKind,
            ids: readonly string[]
        ): Promise<string | undefined> {
            const { refused } = await list(kind)
            return ids.find(id => refused.has(id) || (kind === 'opencode' && id.endsWith('-free')))
        },

        async unsupportedModel(kind: OpenCodeKind, ids: readonly string[]) {
            const { unsupported } = await list(kind)
            return ids.find(id => unsupported.has(id))
        },

        /** The model to call; one the list no longer names still goes to the service, which decides. */
        async model(kind: OpenCodeKind, id: string): Promise<Model<Api>> {
            const listed = (await list(kind)).models.get(id)
            if (listed !== undefined) return listed.model
            const bundled = await bundledModels(kind)
            return bundled.find(model => model.id === id) ?? newerModel(bundled, { id })
        },
    }
}

export const openCodeCatalog = createOpenCodeCatalog()

export async function openCodeProvider(kind: OpenCodeKind): Promise<Provider<Api>> {
    const provider =
        kind === 'opencode'
            ? (await import('@earendil-works/pi-ai/providers/opencode')).opencodeProvider()
            : (await import('@earendil-works/pi-ai/providers/opencode-go')).opencodeGoProvider()
    return provider as unknown as Provider<Api>
}

/**
 * The same value for everything a conversation asks, its title and summaries included. The
 * conversation's own identifier stays here. Without a conversation, each request is its own.
 */
export function openCodeSession(conversationId: string | undefined): string {
    return conversationId === undefined
        ? randomUUID()
        : createHash('sha256').update(`opencode:${conversationId}`).digest('hex').slice(0, 32)
}

export function withOpenCodeSession<Options extends Pick<SimpleStreamOptions, 'headers'>>(
    options: Options | undefined,
    session: string
) {
    return { ...options, headers: { ...options?.headers, 'x-opencode-session': session } }
}
