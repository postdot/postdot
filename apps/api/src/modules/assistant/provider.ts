import type * as PiAi from '@earendil-works/pi-ai'
import type { Api, Model, Models, Provider } from '@earendil-works/pi-ai'
import { assistantFailureKind } from '@postdot/core/assistant-conversation'
import { assistantRegions } from '@postdot/core/assistant-models'

import {
    isOpenCode,
    openCodeCatalog,
    openCodeProvider,
    openCodeSession,
    openCodeUserAgent,
    withOpenCodeSession,
} from './opencode'
import { timeReasoning } from './reasoning-timer'
import type {
    AssistantProviderConfig,
    AssistantProviderKind,
    AssistantReasoningLevel,
} from './settings'

/**
 * Builds pi-ai model access from the assistant settings. Every import of pi happens here, on
 * first use, so an installation without the assistant never loads it. Server environment
 * variables and files never resolve a key: only the key saved in the settings is used.
 */

const customProviderId = 'postdot-assistant'
const closedAuth = { env: async () => undefined, fileExists: async () => false }
const identity = { userAgent: { custom: 'Postdot' }, attribution: null } as const

export interface AssistantCatalogModel {
    readonly id: string
    readonly name: string
    readonly contextWindow: number
    readonly reasoningLevels: readonly AssistantReasoningLevel[]
    /** The catalog lists image input for this model. */
    readonly images: boolean
    /** Told by OpenCode only: dollars per million tokens, and what a model asks in return. */
    readonly price?: { readonly input: number; readonly output: number }
    readonly free?: boolean
    readonly trainsOnData?: boolean
    readonly limitedRegions?: boolean
}

type CatalogKind = Exclude<AssistantProviderKind, 'openai-compatible' | 'opencode' | 'opencode-go'>

async function catalogProvider(kind: CatalogKind) {
    switch (kind) {
        case 'openai':
            return (await import('@earendil-works/pi-ai/providers/openai')).openaiProvider()
        case 'anthropic':
            return (await import('@earendil-works/pi-ai/providers/anthropic')).anthropicProvider()
        case 'google':
            return (await import('@earendil-works/pi-ai/providers/google')).googleProvider()
        case 'openrouter':
            return (await import('@earendil-works/pi-ai/providers/openrouter')).openrouterProvider()
        case 'mistral':
            return (await import('@earendil-works/pi-ai/providers/mistral')).mistralProvider()
        // Meta's sign-in for a Muse Code subscription is never used: its key is for Muse Code only.
        case 'meta':
            return (await import('@earendil-works/pi-ai/providers/meta')).metaProvider()
        case 'deepseek':
            return (await import('@earendil-works/pi-ai/providers/deepseek')).deepseekProvider()
        case 'groq':
            return (await import('@earendil-works/pi-ai/providers/groq')).groqProvider()
        case 'minimax':
            return (await import('@earendil-works/pi-ai/providers/minimax')).minimaxProvider()
        case 'moonshotai':
            return (await import('@earendil-works/pi-ai/providers/moonshotai')).moonshotaiProvider()
        case 'vercel-ai-gateway':
            return (
                await import('@earendil-works/pi-ai/providers/vercel-ai-gateway')
            ).vercelAIGatewayProvider()
        // Its sign-in for a SuperGrok or X Premium subscription is never used.
        case 'xai':
            return (await import('@earendil-works/pi-ai/providers/xai')).xaiProvider()
        case 'zai':
            return (await import('@earendil-works/pi-ai/providers/zai')).zaiProvider()
    }
}

type Pi = typeof PiAi

/**
 * Models of the catalog that the lists leave out: batch jobs, moderation, voice and drawing models,
 * unreleased models whose maker may train on what is sent, and Kimi K2, retired in December 2026.
 */
const notOffered: Partial<Record<AssistantProviderKind, RegExp>> = {
    groq: /safeguard/,
    moonshotai: /^kimi-k2/,
    'vercel-ai-gateway': /-batch$|safeguard|voice|^quiverai\/|^stealth\/|-contributor$/,
}

/** Where the key of a service with two platforms is sent. Undefined for the others. */
function regionAddress(config: AssistantProviderConfig): string | undefined {
    const region = assistantRegions[config.provider]
    return config.baseUrl === region?.china ? region?.china : region?.international
}

function reasoningLevelsOf(ai: Pi, model: Model<Api>): readonly AssistantReasoningLevel[] {
    const supported = model.reasoning ? ai.getSupportedThinkingLevels(model) : []
    return supported.length > 1 ? (supported as AssistantReasoningLevel[]) : []
}

function catalogModel(ai: Pi, model: Model<Api>): AssistantCatalogModel {
    return {
        id: model.id,
        name: model.name,
        contextWindow: model.contextWindow,
        reasoningLevels: reasoningLevelsOf(ai, model),
        images: model.input.includes('image'),
    }
}

const catalogCache = new Map<CatalogKind, Promise<ReadonlyMap<string, AssistantCatalogModel>>>()

async function catalogMap(
    kind: Exclude<AssistantProviderKind, 'openai-compatible'>
): Promise<ReadonlyMap<string, AssistantCatalogModel>> {
    if (isOpenCode(kind)) {
        const ai = await import('@earendil-works/pi-ai')
        return new Map(
            (await openCodeCatalog.models(kind)).map(({ model, ...told }) => [
                model.id,
                { ...catalogModel(ai, model), ...told },
            ])
        )
    }
    let cached = catalogCache.get(kind)
    if (cached === undefined) {
        cached = (async () => {
            const ai = await import('@earendil-works/pi-ai')
            const models = ai.createModels({ authContext: closedAuth })
            const provider = await catalogProvider(kind)
            models.setProvider(provider)
            const map = new Map<string, AssistantCatalogModel>()
            for (const model of models.getModels(provider.id))
                if (!notOffered[kind]?.test(model.id)) map.set(model.id, catalogModel(ai, model))
            return map
        })()
        catalogCache.set(kind, cached)
    }
    return cached
}

/** Supported reasoning levels for a provider and model; empty when reasoning is not selectable. */
export async function getCatalogModelInfo(
    kind: AssistantProviderKind,
    modelId: string
): Promise<AssistantCatalogModel | undefined> {
    if (kind === 'openai-compatible') return undefined
    return (await catalogMap(kind)).get(modelId)
}

export async function getModelReasoningLevels(
    kind: AssistantProviderKind,
    modelId: string
): Promise<readonly AssistantReasoningLevel[]> {
    return (await getCatalogModelInfo(kind, modelId))?.reasoningLevels ?? []
}

/**
 * Whether the selected model takes image input. An OpenAI-compatible model does only when its
 * connection says so, because text-only servers reject image blocks. A catalog model keeps its
 * catalog capability; one newer than the catalog follows the provider's first model, as
 * `createModelAccess` does.
 */
export async function modelAcceptsImages(config: AssistantProviderConfig): Promise<boolean> {
    if (config.provider === 'openai-compatible')
        return config.models?.find(item => item.id === config.model)?.images === true
    if (isOpenCode(config.provider))
        return (await openCodeCatalog.model(config.provider, config.model)).input.includes('image')
    const catalog = await catalogMap(config.provider)
    return (catalog.get(config.model) ?? catalog.values().next().value)?.images ?? false
}

/** A provider can repeat the key in its refusal; what is kept, shown or logged never holds it. */
export function withoutKey(
    stream: PiAi.AssistantMessageEventStream,
    key: string | undefined
): PiAi.AssistantMessageEventStream {
    if (key === undefined || key.length < 8) return stream
    const clean = (message: PiAi.AssistantMessage) => {
        if (message.errorMessage?.includes(key))
            message.errorMessage = message.errorMessage.split(key).join('[key]')
        return message
    }
    const events = stream[Symbol.asyncIterator].bind(stream)
    const result = stream.result.bind(stream)
    Object.defineProperties(stream, {
        [Symbol.asyncIterator]: {
            configurable: true,
            value: async function* () {
                for await (const event of { [Symbol.asyncIterator]: events }) {
                    if (event.type === 'error') clean(event.error)
                    yield event
                }
            },
        },
        result: { configurable: true, value: async () => clean(await result()) },
    })
    return stream
}

export interface AssistantModelAccess {
    readonly models: Models
    readonly model: Model<Api>
    /** The context budget the conversation is kept under. */
    readonly contextWindow: number
    readonly knownContextWindow: number | null
    /** Selectable reasoning levels supported by this model; empty when unsupported. */
    readonly reasoningLevels: readonly AssistantReasoningLevel[]
}

export async function createModelAccess(
    config: AssistantProviderConfig,
    /** The conversation this serves, for a service that asks for one session per conversation. */
    conversationId?: string
): Promise<AssistantModelAccess> {
    const ai = await import('@earendil-works/pi-ai')
    const credentials = new ai.InMemoryCredentialStore()
    const models = ai.createModels({
        credentials,
        authContext: closedAuth,
        identity: isOpenCode(config.provider)
            ? { userAgent: { custom: openCodeUserAgent() }, attribution: null }
            : identity,
    })
    const streamSimple = models.streamSimple.bind(models)
    models.streamSimple = (model, context, options) =>
        withoutKey(timeReasoning(streamSimple(model, context, options)), config.apiKey)

    if (config.provider === 'openai-compatible') {
        const { openAICompletionsApi } =
            await import('@earendil-works/pi-ai/api/openai-completions.lazy')
        const contextWindow = config.contextWindow ?? 32_000
        const model: Model<'openai-completions'> = {
            id: config.model,
            name: config.model,
            api: 'openai-completions',
            provider: customProviderId,
            baseUrl: config.baseUrl ?? '',
            reasoning: false,
            input:
                config.models?.find(item => item.id === config.model)?.images === true
                    ? ['text', 'image']
                    : ['text'],
            cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
            contextWindow,
            maxTokens: Math.min(8_000, Math.floor(contextWindow / 4)),
            compat: { supportsDeveloperRole: false, supportsReasoningEffort: false },
        }
        models.setProvider(
            ai.createProvider({
                id: customProviderId,
                name: 'OpenAI-compatible server',
                baseUrl: config.baseUrl ?? '',
                auth: {
                    apiKey: {
                        name: 'Assistant',
                        // Local servers accept any key; one is always sent.
                        resolve: async () => ({ auth: { apiKey: config.apiKey ?? 'none' } }),
                    },
                },
                models: [model],
                api: openAICompletionsApi(),
            })
        )
        return {
            models,
            model,
            contextWindow,
            knownContextWindow: config.contextWindow,
            reasoningLevels: [],
        }
    }

    // The catalog providers differ only in their wire protocol, which the model carries.
    const openCode = isOpenCode(config.provider)
        ? {
              provider: await openCodeProvider(config.provider),
              model: await openCodeCatalog.model(config.provider, config.model),
              session: openCodeSession(conversationId),
          }
        : undefined
    const provider =
        openCode?.provider ??
        ((await catalogProvider(config.provider as CatalogKind)) as unknown as Provider<Api>)
    models.setProvider(provider)
    if (config.apiKey !== undefined) {
        const key = config.apiKey
        await credentials.modify(provider.id, async () => ({ type: 'api_key', key }))
    }
    const known = openCode?.model ?? models.getModel(provider.id, config.model)
    // A model newer than the bundled catalog: same wire protocol as the provider's first model.
    const template = known ?? models.getModels(provider.id)[0]
    if (template === undefined) throw new Error(`No model is known for ${config.provider}`)
    const contextWindow =
        known && config.contextWindow !== null
            ? Math.min(config.contextWindow, known.contextWindow)
            : (config.contextWindow ?? template.contextWindow)
    const address = regionAddress(config)
    const model: Model<Api> = {
        ...template,
        ...(address === undefined ? {} : { baseUrl: address }),
        id: config.model,
        name: known?.name ?? config.model,
        reasoning: known?.reasoning ?? false,
        contextWindow,
        maxTokens: Math.min(template.maxTokens, Math.floor(contextWindow / 4)),
    }
    const reasoningLevels = known === undefined ? [] : reasoningLevelsOf(ai, known)
    if (
        openCode !== undefined ||
        address !== undefined ||
        known === undefined ||
        contextWindow !== known.contextWindow
    )
        models.setProvider(
            ai.createProvider({
                id: provider.id,
                name: provider.name,
                auth: provider.auth,
                models: [model],
                api: {
                    stream: (m, context, options) =>
                        provider.stream(
                            m,
                            context,
                            openCode ? withOpenCodeSession(options, openCode.session) : options
                        ),
                    streamSimple: (m, context, options) =>
                        provider.streamSimple(
                            m,
                            context,
                            openCode ? withOpenCodeSession(options, openCode.session) : options
                        ),
                },
            })
        )
    return {
        models,
        model,
        contextWindow,
        knownContextWindow: known ? contextWindow : config.contextWindow,
        reasoningLevels,
    }
}

/** The models the bundled catalog knows for a provider, for suggestions in the settings form. */
export async function listCatalogModels(
    kind: AssistantProviderKind
): Promise<readonly AssistantCatalogModel[]> {
    if (kind === 'openai-compatible') return []
    return [...(await catalogMap(kind)).values()].toSorted((left, right) =>
        left.id.localeCompare(right.id)
    )
}

/** Whose unexpected errors are shown as they are written. */
const showsOwnWords: ReadonlySet<AssistantProviderKind> = new Set([
    'openai-compatible',
    'openai',
    'anthropic',
    'google',
    'openrouter',
])

/** Provider error text without the key, in case a provider echoes it. */
function safeMessage(text: string, config: AssistantProviderConfig): string {
    switch (assistantFailureKind(`model_error: ${text}`)) {
        case 'free':
            return 'OpenCode keeps its free models for its own app. Choose a paid model or use OpenCode Go.'
        case 'billing':
            return 'The provider requires payment (402). Check your billing settings or choose another provider.'
        case 'balance':
            return 'The provider balance is empty. Add credit or choose another provider.'
        case 'access':
            return config.provider === 'opencode-go'
                ? 'OpenCode Go denied access. Check your subscription and API key.'
                : 'The provider denied access. Check the permissions of your API key.'
        case 'key':
            return 'The provider rejected the API key. Check the key and try again.'
        case 'missing':
            return 'The provider could not find this model. Choose another model.'
        case 'daily':
            return 'You reached the daily limit. Choose another provider or wait for the limit to reset.'
        case 'timeout':
            return 'The provider took too long to answer. Try again or choose another model.'
        case 'temporary':
            return 'The provider is temporarily unavailable. Try again later or choose another model.'
        default: {
            if (!showsOwnWords.has(config.provider))
                return 'The provider did not return an answer. Check the connection and model.'
            const key = config.apiKey
            const cleaned =
                key === undefined || key.length < 8 ? text : text.split(key).join('[key]')
            return cleaned.slice(0, 300)
        }
    }
}

export type AssistantConnectionResult =
    | { readonly ok: true; readonly model: string; readonly latencyMs: number }
    | { readonly ok: false; readonly message: string }

/** Sends one short request to check the provider, key and model work together. */
export async function testConnection(
    config: AssistantProviderConfig,
    timeoutMs = 30_000
): Promise<AssistantConnectionResult> {
    const started = performance.now()
    try {
        const access = await createModelAccess(config)
        const signal = AbortSignal.timeout(timeoutMs)
        const reply = await access.models.completeSimple(
            access.model,
            {
                messages: [
                    {
                        role: 'user',
                        content: 'Reply with the single word OK.',
                        timestamp: Date.now(),
                    },
                ],
            },
            { signal, maxTokens: 20 }
        )
        if (reply.stopReason === 'length')
            return {
                ok: false,
                message: 'The reply was cut short at the output limit. Try another model.',
            }
        if (reply.stopReason === 'error' || reply.stopReason === 'aborted')
            return {
                ok: false,
                message: safeMessage(
                    signal.aborted
                        ? 'Timeout'
                        : (reply.errorMessage ?? 'The provider did not answer'),
                    config
                ),
            }
        if (!reply.content.some(part => part.type === 'text' && part.text.trim()))
            return {
                ok: false,
                message: 'The provider returned no text. Check the model and try again.',
            }
        return {
            ok: true,
            model: access.model.id,
            latencyMs: Math.round(performance.now() - started),
        }
    } catch (error) {
        return {
            ok: false,
            message: safeMessage(
                error instanceof Error ? error.message : 'The provider did not answer',
                config
            ),
        }
    }
}

export async function nameConversation(
    config: AssistantProviderConfig,
    question: string,
    answer: string,
    conversationId?: string
): Promise<string> {
    const { conversationTitle } = await import('./conversation-title')
    const fallback = conversationTitle(question)
    try {
        const access = await createModelAccess(config, conversationId)
        const result = await access.models.completeSimple(
            access.model,
            {
                systemPrompt:
                    'Name this conversation in the language of the question. Return only a short title.',
                messages: [
                    {
                        role: 'user',
                        content: JSON.stringify({
                            question: question.slice(0, 2000),
                            answer: answer.slice(0, 3000),
                        }),
                        timestamp: Date.now(),
                    },
                ],
            },
            { signal: AbortSignal.timeout(10_000), maxTokens: 80 }
        )
        if (result.stopReason === 'error' || result.stopReason === 'aborted') return fallback
        return (
            conversationTitle(
                result.content.flatMap(part => (part.type === 'text' ? [part.text] : [])).join('')
            ) || fallback
        )
    } catch {
        return fallback
    }
}
