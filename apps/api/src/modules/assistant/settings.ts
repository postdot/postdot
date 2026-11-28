import type { createInstallationAssistantSettingsStore } from '@postdot/db'
import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

/**
 * Assistant settings (SPEC-018, ADR-104): the model provider and the limits that bound what the
 * assistant may use on this installation. Edited in Studio, the API, MCP or the CLI while Postdot
 * runs; environment variables only provide the initial provider. Importing this module never
 * loads the model libraries.
 */
export const assistantProviderKinds = [
    'openai-compatible',
    'openai',
    'anthropic',
    'google',
    'openrouter',
] as const
export type AssistantProviderKind = (typeof assistantProviderKinds)[number]

export const assistantLimitsSchema = Type.Object({
    /** Conversations answering at the same time; a run waiting for approval does not count. */
    maxRunning: Type.Integer({ minimum: 1, maximum: 50 }),
    /** Tool rounds in one answer. */
    maxTurns: Type.Integer({ minimum: 1, maximum: 50 }),
    /** How long one model response may take. */
    answerTimeoutSeconds: Type.Integer({ minimum: 10, maximum: 900 }),
    /** A person's conversation is deleted after this many days without use. */
    retentionDays: Type.Integer({ minimum: 1, maximum: 3650 }),
})
export type AssistantLimits = Static<typeof assistantLimitsSchema>

export const defaultAssistantLimits: AssistantLimits = {
    maxRunning: 4,
    maxTurns: 12,
    answerTimeoutSeconds: 120,
    retentionDays: 90,
}

export const assistantProviderKindSchema = Type.Union([
    Type.Literal('openai-compatible'),
    Type.Literal('openai'),
    Type.Literal('anthropic'),
    Type.Literal('google'),
    Type.Literal('openrouter'),
])
export const assistantModelSchema = Type.Object({
    id: Type.String({ minLength: 1, maxLength: 200 }),
    note: Type.Optional(Type.String({ maxLength: 120 })),
})
export type AssistantModel = Static<typeof assistantModelSchema>
const modelList = Type.Array(assistantModelSchema, {
    maxItems: 50,
    description:
        'Enabled models on this provider connection. Each model has an ID and an optional short note.',
})
const sharedFields = {
    enabled: Type.Boolean(),
    provider: assistantProviderKindSchema,
    /** Required for an OpenAI-compatible server (Ollama, LM Studio, vLLM, a gateway). */
    baseUrl: Type.String({ maxLength: 2048 }),
    model: Type.String({ maxLength: 200, description: 'ID of the default enabled model.' }),
    /**
     * The context budget in tokens. Long conversations are summarized to stay under it. `null`
     * uses the model's own window when Postdot knows it.
     */
    contextWindow: Type.Union([Type.Integer({ minimum: 4_000, maximum: 2_000_000 }), Type.Null()]),
    limits: assistantLimitsSchema,
}

export const assistantSettingsInputSchema = Type.Object({
    ...sharedFields,
    models: Type.Optional(modelList),
    /** Omitted keeps the stored key, `null` removes it. */
    apiKey: Type.Optional(
        Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()])
    ),
})
export const assistantSettingsSchema = Type.Object({
    ...sharedFields,
    models: modelList,
    hasApiKey: Type.Boolean(),
    source: Type.Union([
        Type.Literal('database'),
        Type.Literal('deployment'),
        Type.Literal('none'),
    ]),
})
export type AssistantSettingsInput = Static<typeof assistantSettingsInputSchema>
export type AssistantSettingsView = Static<typeof assistantSettingsSchema>

const storedSchema = Type.Object({
    ...sharedFields,
    models: Type.Optional(modelList),
    apiKey: Type.Optional(Type.String({ minLength: 1 })),
})
type StoredAssistantSettings = Static<typeof storedSchema>

/** What the assistant runs with; present only while the assistant is enabled. */
export interface AssistantProviderConfig {
    readonly provider: AssistantProviderKind
    readonly baseUrl?: string
    readonly model: string
    readonly models?: readonly AssistantModel[]
    readonly apiKey?: string
    readonly contextWindow: number | null
    readonly limits: AssistantLimits
}

export interface AssistantInitialSettings {
    readonly provider: AssistantProviderKind
    readonly baseUrl?: string
    readonly model: string
    readonly apiKey?: string
    readonly contextWindow?: number
}

export class AssistantSettingsError extends Error {
    constructor(
        readonly reason: 'missing_fields' | 'invalid_base_url' | 'missing_api_key',
        message: string
    ) {
        super(message)
        this.name = 'AssistantSettingsError'
    }
}

/** Providers reached through their own catalog; only an OpenAI-compatible server needs an address. */
export function providerNeedsBaseUrl(provider: AssistantProviderKind): boolean {
    return provider === 'openai-compatible'
}

function isMetadataHost(hostname: string): boolean {
    const host = hostname.replace(/^\[|\]$/g, '').toLowerCase()
    return (
        host === '169.254.169.254' ||
        host === '169.254.170.2' ||
        host === '100.100.100.200' ||
        host === 'fd00:ec2::254' ||
        host === 'fd00:ec2::253' ||
        host === '::ffff:169.254.169.254' ||
        host === '::ffff:a9fe:a9fe' ||
        host === '::ffff:169.254.170.2' ||
        host === '::ffff:a9fe:aa02' ||
        host === '::ffff:100.100.100.200' ||
        host === '::ffff:6464:64c8' ||
        host === 'metadata.google.internal' ||
        host === 'metadata.goog'
    )
}

function sameOrigin(left: string, right: string): boolean {
    try {
        return new URL(left).origin === new URL(right).origin
    } catch {
        return false
    }
}

function validate(settings: StoredAssistantSettings): void {
    const models = enabledModels(settings)
    if (
        models.some(model => !model.id.trim()) ||
        new Set(models.map(model => model.id)).size !== models.length
    )
        throw new AssistantSettingsError(
            'missing_fields',
            'Model names must be nonempty and unique'
        )
    if (!settings.enabled) return
    if (!models.some(model => model.id === settings.model))
        throw new AssistantSettingsError(
            'missing_fields',
            'Choose a default from the enabled models'
        )
    if (settings.model.trim() === '')
        throw new AssistantSettingsError('missing_fields', 'Choose the model the assistant uses')
    if (providerNeedsBaseUrl(settings.provider)) {
        let parsed: URL
        try {
            parsed = new URL(settings.baseUrl)
        } catch {
            throw new AssistantSettingsError(
                'invalid_base_url',
                'The server address must be absolute, such as http://ollama:11434/v1'
            )
        }
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:')
            throw new AssistantSettingsError(
                'invalid_base_url',
                'The server address must use http or https'
            )
        if (parsed.username !== '' || parsed.password !== '')
            throw new AssistantSettingsError(
                'invalid_base_url',
                'The server address must not contain credentials; use the API key field instead'
            )
        if (parsed.search !== '' || parsed.hash !== '')
            throw new AssistantSettingsError(
                'invalid_base_url',
                'The server address must not contain a query string or fragment'
            )
        if (isMetadataHost(parsed.hostname))
            throw new AssistantSettingsError(
                'invalid_base_url',
                'The server address cannot target an infrastructure metadata endpoint'
            )
    } else if (settings.apiKey === undefined) {
        throw new AssistantSettingsError('missing_api_key', 'This provider needs an API key')
    }
}

export function enabledModels(settings: { model: string; models?: readonly AssistantModel[] }) {
    return settings.models ?? (settings.model ? [{ id: settings.model }] : [])
}

export function selectAssistantModel(
    settings: AssistantProviderConfig,
    preferred?: string
): string {
    return enabledModels(settings).find(model => model.id === preferred)?.id ?? settings.model
}

export async function createAssistantSettingsService(options: {
    readonly store: ReturnType<typeof createInstallationAssistantSettingsStore>
    readonly initial?: AssistantInitialSettings
    readonly onChange?: () => void
}) {
    const read = async (): Promise<StoredAssistantSettings | null> => {
        const persisted = await options.store.read()
        if (persisted === null) return null
        const decoded: unknown = JSON.parse(persisted)
        if (!Value.Check(storedSchema, decoded))
            throw new Error('Stored assistant configuration is invalid')
        return decoded
    }
    let stored = await read()
    const initial = (): StoredAssistantSettings | undefined =>
        options.initial === undefined
            ? undefined
            : {
                  enabled: true,
                  provider: options.initial.provider,
                  baseUrl: options.initial.baseUrl ?? '',
                  model: options.initial.model,
                  contextWindow: options.initial.contextWindow ?? null,
                  limits: defaultAssistantLimits,
                  ...(options.initial.apiKey === undefined
                      ? {}
                      : { apiKey: options.initial.apiKey }),
              }
    const configured = () => stored ?? initial()

    const view = (): AssistantSettingsView => {
        const settings = configured()
        return {
            enabled: settings?.enabled ?? false,
            provider: settings?.provider ?? 'openai-compatible',
            baseUrl: settings?.baseUrl ?? '',
            model: settings?.model ?? '',
            models: settings ? [...enabledModels(settings)] : [],
            contextWindow: settings?.contextWindow ?? null,
            limits: settings?.limits ?? defaultAssistantLimits,
            hasApiKey: settings?.apiKey !== undefined,
            source: stored !== null ? 'database' : options.initial ? 'deployment' : 'none',
        }
    }

    /** Merges an input with the stored key and checks it, without saving. */
    const resolve = (input: AssistantSettingsInput): StoredAssistantSettings => {
        const baseUrl = providerNeedsBaseUrl(input.provider) ? input.baseUrl.trim() : ''
        const previous = configured()
        const sameDestination =
            previous !== undefined &&
            previous.provider === input.provider &&
            (!providerNeedsBaseUrl(input.provider) || sameOrigin(previous.baseUrl, baseUrl))
        const apiKey =
            input.apiKey === undefined
                ? sameDestination
                    ? previous?.apiKey
                    : undefined
                : (input.apiKey ?? undefined)
        const next: StoredAssistantSettings = {
            enabled: input.enabled,
            provider: input.provider,
            baseUrl,
            model: input.model.trim(),
            contextWindow: input.contextWindow,
            limits: input.limits,
            ...(apiKey === undefined ? {} : { apiKey }),
        }
        const models =
            input.models ??
            (previous?.provider === input.provider &&
            previous.baseUrl === next.baseUrl &&
            enabledModels(previous).some(model => model.id === next.model)
                ? previous.models
                : undefined)
        if (models !== undefined)
            next.models = models.map(model => ({
                id: model.id.trim(),
                ...(model.note?.trim() ? { note: model.note.trim() } : {}),
            }))
        validate(next)
        return next
    }

    const toConfig = (settings: StoredAssistantSettings): AssistantProviderConfig => ({
        provider: settings.provider,
        ...(settings.baseUrl === '' ? {} : { baseUrl: settings.baseUrl }),
        model: settings.model,
        models: enabledModels(settings),
        ...(settings.apiKey === undefined ? {} : { apiKey: settings.apiKey }),
        contextWindow: settings.contextWindow,
        limits: settings.limits,
    })

    let tail: Promise<unknown> = Promise.resolve()
    return {
        view,
        /** The provider the assistant runs with, or nothing when it is off. */
        current(): AssistantProviderConfig | undefined {
            const settings = configured()
            return settings?.enabled === true ? toConfig(settings) : undefined
        },
        /** The configuration an unsaved form would produce, for a connection test. */
        candidate(input: AssistantSettingsInput): AssistantProviderConfig {
            return toConfig(resolve({ ...input, enabled: true }))
        },
        /** Rereads the stored settings after another instance changed them. */
        async reload() {
            stored = await read()
        },
        async save(input: AssistantSettingsInput): Promise<AssistantSettingsView> {
            const operation = tail.then(async () => {
                const next = resolve(input)
                await options.store.write(JSON.stringify(next))
                stored = next
                options.onChange?.()
            })
            tail = operation.catch(() => {})
            await operation
            return view()
        },
    }
}
export type AssistantSettingsService = Awaited<ReturnType<typeof createAssistantSettingsService>>
