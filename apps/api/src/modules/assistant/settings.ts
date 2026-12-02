import { randomUUID } from 'node:crypto'

import { assistantMemoryLimitRanges } from '@postdot/core'
import {
    defaultAssistantMemoryInstallationConfig,
    type AssistantConnectionRecord,
    type AssistantConnectionsStore,
    type AssistantConnectionWriteInput,
    type AssistantInstallationConfigRecord,
    type AssistantInstallationConfigWriteInput,
    type AssistantMemoryInstallationConfig,
    type AssistantMemoryStore,
    type createInstallationAssistantSettingsStore,
} from '@postdot/db'
import { Type, type Static } from 'typebox'
import { Value } from 'typebox/value'

/**
 * Assistant settings (SPEC-018, SPEC-019 amendment, ADR-104): provider connections, enabled
 * models, installation default and runtime limits. Edited in Studio, the API, MCP or the CLI
 * while Postdot runs; environment variables only seed the initial configuration. Importing this
 * module never loads the model libraries.
 */
export const assistantProviderKinds = [
    'openai-compatible',
    'openai',
    'anthropic',
    'google',
    'openrouter',
] as const
export type AssistantProviderKind = (typeof assistantProviderKinds)[number]

export const assistantReasoningLevels = [
    'off',
    'minimal',
    'low',
    'medium',
    'high',
    'xhigh',
    'max',
] as const
export type AssistantReasoningLevel = (typeof assistantReasoningLevels)[number]

export const assistantReasoningLevelSchema = Type.Union([
    Type.Literal('off'),
    Type.Literal('minimal'),
    Type.Literal('low'),
    Type.Literal('medium'),
    Type.Literal('high'),
    Type.Literal('xhigh'),
    Type.Literal('max'),
])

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

export const maxAssistantConnections = 20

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
    images: Type.Optional(
        Type.Boolean({
            description:
                'OpenAI-compatible servers only: the model accepts image input. Off by default; catalog providers use their catalog capability.',
        })
    ),
})
export type AssistantModel = Static<typeof assistantModelSchema>

const modelList = Type.Array(assistantModelSchema, {
    maxItems: 50,
    description:
        'Enabled models on this provider connection. Each model has an ID, an optional short note and, on OpenAI-compatible servers, whether it accepts images.',
})

const contextWindowSchema = Type.Union([
    Type.Integer({ minimum: 4_000, maximum: 2_000_000 }),
    Type.Null(),
])

const apiKeyInputSchema = Type.Union([Type.String({ minLength: 1, maxLength: 4096 }), Type.Null()])

export const assistantConnectionViewSchema = Type.Object({
    id: Type.String(),
    provider: assistantProviderKindSchema,
    label: Type.String({ maxLength: 80 }),
    baseUrl: Type.String({ maxLength: 2048 }),
    enabled: Type.Boolean(),
    models: modelList,
    contextWindow: contextWindowSchema,
    hasApiKey: Type.Boolean(),
    conversationCount: Type.Integer({ minimum: 0 }),
    createdAt: Type.Integer(),
    updatedAt: Type.Integer(),
})
export type AssistantConnectionView = Static<typeof assistantConnectionViewSchema>

export const assistantConnectionCreateInputSchema = Type.Object({
    provider: assistantProviderKindSchema,
    label: Type.Optional(Type.String({ maxLength: 80 })),
    baseUrl: Type.Optional(Type.String({ maxLength: 2048 })),
    enabled: Type.Optional(Type.Boolean()),
    models: modelList,
    contextWindow: Type.Optional(contextWindowSchema),
    apiKey: Type.Optional(apiKeyInputSchema),
    /** Optional model ID on this connection to set as the installation default. */
    defaultModel: Type.Optional(Type.String({ maxLength: 200 })),
})
export type AssistantConnectionCreateInput = Static<typeof assistantConnectionCreateInputSchema>

export const assistantConnectionUpdateInputSchema = Type.Object({
    provider: assistantProviderKindSchema,
    label: Type.Optional(Type.String({ maxLength: 80 })),
    baseUrl: Type.Optional(Type.String({ maxLength: 2048 })),
    enabled: Type.Boolean(),
    models: modelList,
    contextWindow: Type.Optional(contextWindowSchema),
    /** Omitted keeps the stored key while provider and server origin stay identical; `null` removes it. */
    apiKey: Type.Optional(apiKeyInputSchema),
})
export type AssistantConnectionUpdateInput = Static<typeof assistantConnectionUpdateInputSchema>

export const assistantConnectionTestInputSchema = Type.Object({
    /** Existing connection ID when testing edits without re-entering its stored key. */
    connectionId: Type.Optional(Type.String({ minLength: 1, maxLength: 100 })),
    provider: assistantProviderKindSchema,
    baseUrl: Type.Optional(Type.String({ maxLength: 2048 })),
    model: Type.String({ maxLength: 200 }),
    contextWindow: Type.Optional(contextWindowSchema),
    apiKey: Type.Optional(apiKeyInputSchema),
})
export type AssistantConnectionTestInput = Static<typeof assistantConnectionTestInputSchema>

export const assistantConnectionsListSchema = Type.Object({
    connections: Type.Array(assistantConnectionViewSchema),
    defaultConnectionId: Type.String(),
    defaultModel: Type.String(),
})
export type AssistantConnectionsListView = Static<typeof assistantConnectionsListSchema>

const memoryLimit = (key: keyof typeof assistantMemoryLimitRanges) =>
    Type.Integer(assistantMemoryLimitRanges[key])

/** Assistant memory for the installation (ADR-106 §8): off by default, with the §5 limits. */
export const assistantMemorySettingsSchema = Type.Object({
    enabled: Type.Boolean(),
    maxEntriesAllProjects: memoryLimit('maxEntriesAllProjects'),
    maxEntriesPerProject: memoryLimit('maxEntriesPerProject'),
    maxCharactersAllProjects: memoryLimit('maxCharactersAllProjects'),
    maxCharactersPerProject: memoryLimit('maxCharactersPerProject'),
})
export type AssistantMemorySettings = Static<typeof assistantMemorySettingsSchema>

export const assistantMemorySettingsViewSchema = Type.Object({
    ...assistantMemorySettingsSchema.properties,
    /** Entries stored for every member; their text is never shown to administrators. */
    entryCount: Type.Integer({ minimum: 0 }),
})

export function memorySettingsOf(
    config: AssistantMemoryInstallationConfig
): AssistantMemorySettings {
    return { enabled: config.enabled, ...config.limits }
}

function memoryConfigOf(settings: AssistantMemorySettings): AssistantMemoryInstallationConfig {
    return {
        enabled: settings.enabled,
        limits: {
            maxEntriesAllProjects: settings.maxEntriesAllProjects,
            maxEntriesPerProject: settings.maxEntriesPerProject,
            maxCharactersAllProjects: settings.maxCharactersAllProjects,
            maxCharactersPerProject: settings.maxCharactersPerProject,
        },
    }
}

export const assistantSettingsInputSchema = Type.Object({
    enabled: Type.Boolean(),
    defaultConnectionId: Type.Optional(Type.String({ maxLength: 100 })),
    defaultModel: Type.Optional(Type.String({ maxLength: 200 })),
    limits: assistantLimitsSchema,
    // Legacy single-provider fields (thin alias of the default connection for one release).
    provider: Type.Optional(assistantProviderKindSchema),
    baseUrl: Type.Optional(Type.String({ maxLength: 2048 })),
    model: Type.Optional(Type.String({ maxLength: 200 })),
    models: Type.Optional(modelList),
    contextWindow: Type.Optional(contextWindowSchema),
    apiKey: Type.Optional(apiKeyInputSchema),
    /** Assistant memory for the installation; omit it to keep the current values. */
    memory: Type.Optional(assistantMemorySettingsSchema),
})
export type AssistantSettingsInput = Static<typeof assistantSettingsInputSchema>

export const assistantSettingsSchema = Type.Object({
    enabled: Type.Boolean(),
    defaultConnectionId: Type.String(),
    defaultModel: Type.String(),
    limits: assistantLimitsSchema,
    connections: Type.Array(assistantConnectionViewSchema),
    source: Type.Union([
        Type.Literal('database'),
        Type.Literal('deployment'),
        Type.Literal('none'),
    ]),
    // Backward-compatible fields derived from the default (or first) connection.
    provider: assistantProviderKindSchema,
    baseUrl: Type.String({ maxLength: 2048 }),
    model: Type.String({ maxLength: 200 }),
    models: modelList,
    contextWindow: contextWindowSchema,
    hasApiKey: Type.Boolean(),
    memory: assistantMemorySettingsViewSchema,
})
export type AssistantSettingsView = Static<typeof assistantSettingsSchema>

const legacyStoredSchema = Type.Object({
    enabled: Type.Boolean(),
    provider: assistantProviderKindSchema,
    baseUrl: Type.String({ maxLength: 2048 }),
    model: Type.String({ maxLength: 200 }),
    models: Type.Optional(modelList),
    contextWindow: contextWindowSchema,
    limits: assistantLimitsSchema,
    apiKey: Type.Optional(Type.String({ minLength: 1 })),
})
type LegacyStoredAssistantSettings = Static<typeof legacyStoredSchema>

/** One resolved provider connection and model, used by `createModelAccess` and `testConnection`. */
export interface AssistantProviderConfig {
    readonly connectionId?: string
    readonly provider: AssistantProviderKind
    readonly label?: string
    readonly baseUrl?: string
    readonly model: string
    readonly models?: readonly AssistantModel[]
    readonly apiKey?: string
    readonly contextWindow: number | null
    readonly limits: AssistantLimits
}

/** One enabled provider connection held in the active runtime configuration. */
export interface AssistantConnectionConfig {
    readonly id: string
    readonly provider: AssistantProviderKind
    readonly label: string
    readonly baseUrl?: string
    readonly models: readonly AssistantModel[]
    readonly apiKey?: string
    readonly contextWindow: number | null
}

/** Active assistant configuration returned by `current()` while the assistant is enabled. */
export interface AssistantActiveConfig {
    readonly defaultConnectionId: string
    readonly defaultModel: string
    readonly connections: readonly AssistantConnectionConfig[]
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
        readonly reason:
            | 'missing_fields'
            | 'invalid_base_url'
            | 'missing_api_key'
            | 'connection_missing'
            | 'too_many_connections',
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

export function isAssistantReasoningLevel(value: unknown): value is AssistantReasoningLevel {
    return (
        typeof value === 'string' && (assistantReasoningLevels as readonly string[]).includes(value)
    )
}

function isMetadataHost(hostname: string): boolean {
    const host = hostname
        .replace(/^\[|\]$/g, '')
        .replace(/\.+$/, '')
        .toLowerCase()
    return (
        host.startsWith('169.254.') ||
        host.startsWith('::ffff:169.254.') ||
        host.startsWith('::ffff:a9fe:') ||
        /^fe[89ab][0-9a-f]:/.test(host) ||
        host === '100.100.100.200' ||
        host === 'fd00:ec2::254' ||
        host === 'fd00:ec2::253' ||
        host === '::ffff:100.100.100.200' ||
        host === '::ffff:6464:64c8' ||
        host === 'metadata.google.internal' ||
        host === 'metadata.goog'
    )
}

export function sameOrigin(left: string, right: string): boolean {
    try {
        return new URL(left).origin === new URL(right).origin
    } catch {
        return false
    }
}

function validateBaseUrl(baseUrl: string): void {
    let parsed: URL
    try {
        parsed = new URL(baseUrl)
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
}

function normalizeModels(models: readonly AssistantModel[]): AssistantModel[] {
    const normalized = models.map(model => ({
        id: model.id.trim(),
        ...(model.note?.trim() ? { note: model.note.trim() } : {}),
        ...(model.images === true ? { images: true } : {}),
    }))
    if (
        normalized.some(model => !model.id) ||
        new Set(normalized.map(model => model.id)).size !== normalized.length
    )
        throw new AssistantSettingsError(
            'missing_fields',
            'Model names must be nonempty and unique'
        )
    return normalized
}

function decodeModelsJson(raw: string): AssistantModel[] {
    try {
        const parsed: unknown = JSON.parse(raw)
        if (!Value.Check(modelList, parsed)) return []
        return parsed
    } catch {
        return []
    }
}

interface InternalConnection {
    readonly id: string
    readonly provider: AssistantProviderKind
    readonly label: string
    readonly baseUrl: string
    readonly enabled: boolean
    readonly models: readonly AssistantModel[]
    readonly contextWindow: number | null
    readonly apiKey?: string
    readonly createdAt: number
    readonly updatedAt: number
}

function toInternalConnection(record: AssistantConnectionRecord): InternalConnection {
    return {
        id: record.id,
        provider: record.provider as AssistantProviderKind,
        label: record.label,
        baseUrl: record.baseUrl,
        enabled: record.enabled,
        models: decodeModelsJson(record.modelsJson),
        contextWindow: record.contextWindow,
        ...(record.apiKey === undefined ? {} : { apiKey: record.apiKey }),
        createdAt: record.createdAt,
        updatedAt: record.updatedAt,
    }
}

function toWriteInput(connection: InternalConnection): AssistantConnectionWriteInput {
    return {
        id: connection.id,
        provider: connection.provider,
        label: connection.label,
        baseUrl: connection.baseUrl,
        enabled: connection.enabled,
        modelsJson: JSON.stringify(connection.models),
        contextWindow: connection.contextWindow,
        ...(connection.apiKey === undefined ? {} : { apiKey: connection.apiKey }),
        createdAt: connection.createdAt,
    }
}

function validateConnection(
    connection: Pick<InternalConnection, 'provider' | 'baseUrl' | 'enabled' | 'models' | 'apiKey'>,
    options: { readonly requireModel?: boolean } = {}
): void {
    normalizeModels(connection.models)
    if (providerNeedsBaseUrl(connection.provider)) {
        if (connection.enabled || connection.baseUrl !== '') validateBaseUrl(connection.baseUrl)
    } else if (connection.enabled && connection.apiKey === undefined) {
        throw new AssistantSettingsError('missing_api_key', 'This provider needs an API key')
    }
    if ((connection.enabled || options.requireModel) && connection.models.length === 0) {
        throw new AssistantSettingsError(
            'missing_fields',
            'Choose at least one model for this provider'
        )
    }
}

function resolveApiKey(
    inputApiKey: string | null | undefined,
    existing: InternalConnection | undefined,
    nextProvider: AssistantProviderKind,
    nextBaseUrl: string
): string | undefined {
    if (inputApiKey !== undefined) return inputApiKey ?? undefined
    if (existing === undefined) return undefined
    const sameDestination =
        existing.provider === nextProvider &&
        (!providerNeedsBaseUrl(nextProvider) || sameOrigin(existing.baseUrl, nextBaseUrl))
    return sameDestination ? existing.apiKey : undefined
}

export function enabledModels(settings: { model: string; models?: readonly AssistantModel[] }) {
    return settings.models ?? (settings.model ? [{ id: settings.model }] : [])
}

export function resolveAssistantSelection(
    active: AssistantActiveConfig,
    connectionId: string,
    model: string
): AssistantProviderConfig | undefined {
    const connection =
        active.connections.find(item => item.id === connectionId) ??
        (connectionId === ''
            ? (active.connections.find(item => item.id === 'default') ??
              (() => {
                  const matches = active.connections.filter(item =>
                      item.models.some(candidate => candidate.id === model)
                  )
                  return matches.length === 1 ? matches[0] : undefined
              })())
            : undefined)
    if (connection === undefined) return undefined
    if (!connection.models.some(candidate => candidate.id === model)) return undefined
    return {
        connectionId: connection.id,
        provider: connection.provider,
        label: connection.label,
        ...(connection.baseUrl === undefined ? {} : { baseUrl: connection.baseUrl }),
        model,
        models: connection.models,
        ...(connection.apiKey === undefined ? {} : { apiKey: connection.apiKey }),
        contextWindow: connection.contextWindow,
        limits: active.limits,
    }
}

function firstAvailableSelection(
    connections: readonly InternalConnection[]
): { readonly connectionId: string; readonly model: string } | undefined {
    for (const connection of connections) {
        if (!connection.enabled) continue
        const first = connection.models[0]
        if (first) return { connectionId: connection.id, model: first.id }
    }
    return undefined
}

function hasEnabledModel(
    connections: readonly InternalConnection[],
    connectionId: string,
    model: string
): boolean {
    const connection = connections.find(item => item.id === connectionId && item.enabled)
    return connection !== undefined && connection.models.some(item => item.id === model)
}

function resolveDefaultAfterChange(
    connections: readonly InternalConnection[],
    preferredConnectionId: string,
    preferredModel: string
): { readonly defaultConnectionId: string; readonly defaultModel: string } {
    if (
        preferredConnectionId !== '' &&
        preferredModel !== '' &&
        hasEnabledModel(connections, preferredConnectionId, preferredModel)
    ) {
        return { defaultConnectionId: preferredConnectionId, defaultModel: preferredModel }
    }
    const fallback = firstAvailableSelection(connections)
    return fallback
        ? { defaultConnectionId: fallback.connectionId, defaultModel: fallback.model }
        : { defaultConnectionId: '', defaultModel: '' }
}

export async function createAssistantSettingsService(options: {
    readonly connectionsStore: AssistantConnectionsStore
    readonly legacyStore?: ReturnType<typeof createInstallationAssistantSettingsStore>
    /** Reads and writes the memory columns of the installation settings (ADR-106 §3). */
    readonly memoryStore?: AssistantMemoryStore
    readonly initial?: AssistantInitialSettings
    readonly onChange?: () => void
    readonly now?: () => number
    readonly createId?: () => string
}) {
    const now = options.now ?? Date.now
    const createId = options.createId ?? randomUUID

    async function migrateFromLegacyIfNeeded(): Promise<void> {
        if (options.legacyStore === undefined) return
        if ((await options.connectionsStore.readConfig()) !== null) return
        const raw = await options.legacyStore.read()
        if (raw === null) return
        const decoded: unknown = JSON.parse(raw)
        if (!Value.Check(legacyStoredSchema, decoded))
            throw new Error('Stored assistant configuration is invalid')
        const legacy: LegacyStoredAssistantSettings = decoded
        const models = enabledModels(legacy)
            .map(item => ({
                id: item.id.trim(),
                ...(item.note?.trim() ? { note: item.note.trim() } : {}),
            }))
            .filter(item => item.id !== '')
        const baseUrl = providerNeedsBaseUrl(legacy.provider) ? legacy.baseUrl.trim() : ''
        const hasConnection =
            models.length > 0 || legacy.apiKey !== undefined || baseUrl !== '' || legacy.enabled
        const defaultModel = legacy.model.trim() || models[0]?.id || ''
        const config: AssistantInstallationConfigWriteInput = {
            enabled: legacy.enabled,
            defaultConnectionId: hasConnection ? 'default' : '',
            defaultModel: hasConnection ? defaultModel : '',
            maxRunning: legacy.limits.maxRunning,
            maxTurns: legacy.limits.maxTurns,
            answerTimeoutSeconds: legacy.limits.answerTimeoutSeconds,
            retentionDays: legacy.limits.retentionDays,
        }
        await options.connectionsStore.migrateLegacy({
            config,
            ...(hasConnection
                ? {
                      connection: {
                          id: 'default',
                          provider: legacy.provider,
                          label: '',
                          baseUrl,
                          enabled: true,
                          modelsJson: JSON.stringify(models),
                          contextWindow: legacy.contextWindow,
                          ...(legacy.apiKey === undefined ? {} : { apiKey: legacy.apiKey }),
                      },
                      backfillConnectionId: 'default',
                  }
                : {}),
        })
    }

    let storedConfig: AssistantInstallationConfigRecord | null = null
    let storedConnections: InternalConnection[] = []
    let storedMemory: AssistantMemoryInstallationConfig = defaultAssistantMemoryInstallationConfig

    async function loadFromStore(): Promise<void> {
        await migrateFromLegacyIfNeeded()
        storedConfig = await options.connectionsStore.readConfig()
        storedMemory =
            (await options.memoryStore?.installation()) ?? defaultAssistantMemoryInstallationConfig
        storedConnections = (await options.connectionsStore.listConnections()).map(
            toInternalConnection
        )
    }
    await loadFromStore()

    function deploymentState():
        | {
              readonly config: AssistantInstallationConfigRecord
              readonly connections: readonly InternalConnection[]
          }
        | undefined {
        if (options.initial === undefined) return undefined
        const timestamp = now()
        const baseUrl = providerNeedsBaseUrl(options.initial.provider)
            ? (options.initial.baseUrl ?? '').trim()
            : ''
        const connection: InternalConnection = {
            id: 'deployment',
            provider: options.initial.provider,
            label: '',
            baseUrl,
            enabled: true,
            models: [{ id: options.initial.model }],
            contextWindow: options.initial.contextWindow ?? null,
            ...(options.initial.apiKey === undefined ? {} : { apiKey: options.initial.apiKey }),
            createdAt: timestamp,
            updatedAt: timestamp,
        }
        return {
            config: {
                enabled: true,
                defaultConnectionId: 'deployment',
                defaultModel: options.initial.model,
                maxRunning: defaultAssistantLimits.maxRunning,
                maxTurns: defaultAssistantLimits.maxTurns,
                answerTimeoutSeconds: defaultAssistantLimits.answerTimeoutSeconds,
                retentionDays: defaultAssistantLimits.retentionDays,
                updatedAt: timestamp,
            },
            connections: [connection],
        }
    }

    function effectiveState(): {
        readonly source: 'database' | 'deployment' | 'none'
        readonly config: AssistantInstallationConfigRecord | undefined
        readonly connections: readonly InternalConnection[]
    } {
        if (storedConfig !== null) {
            return {
                source: 'database',
                config: storedConfig,
                connections: storedConnections,
            }
        }
        const seed = deploymentState()
        if (seed !== undefined) {
            return {
                source: 'deployment',
                config: seed.config,
                connections: seed.connections,
            }
        }
        return { source: 'none', config: undefined, connections: [] }
    }

    function limitsOf(config: AssistantInstallationConfigRecord | undefined): AssistantLimits {
        if (config === undefined) return defaultAssistantLimits
        return {
            maxRunning: config.maxRunning,
            maxTurns: config.maxTurns,
            answerTimeoutSeconds: config.answerTimeoutSeconds,
            retentionDays: config.retentionDays,
        }
    }

    function toConnectionView(
        connection: InternalConnection,
        counts: Record<string, number>
    ): AssistantConnectionView {
        return {
            id: connection.id,
            provider: connection.provider,
            label: connection.label,
            baseUrl: connection.baseUrl,
            enabled: connection.enabled,
            models: [...connection.models],
            contextWindow: connection.contextWindow,
            hasApiKey: connection.apiKey !== undefined,
            conversationCount: counts[connection.id] ?? 0,
            createdAt: connection.createdAt,
            updatedAt: connection.updatedAt,
        }
    }

    async function view(): Promise<AssistantSettingsView> {
        const state = effectiveState()
        const counts = await options.connectionsStore.countConversationsByConnection()
        const connections = state.connections.map(item => toConnectionView(item, counts))
        const defaultConnectionId = state.config?.defaultConnectionId ?? ''
        const defaultModel = state.config?.defaultModel ?? ''
        const primary =
            state.connections.find(item => item.id === defaultConnectionId) ?? state.connections[0]
        return {
            enabled: state.config?.enabled ?? false,
            defaultConnectionId,
            defaultModel,
            limits: limitsOf(state.config),
            connections,
            source: state.source,
            // Backward-compatible summary derived from the default (or first) connection.
            provider: primary?.provider ?? 'openai-compatible',
            baseUrl: primary?.baseUrl ?? '',
            model: defaultModel || primary?.models[0]?.id || '',
            models: primary ? [...primary.models] : [],
            contextWindow: primary?.contextWindow ?? null,
            hasApiKey: primary?.apiKey !== undefined,
            memory: {
                ...memorySettingsOf(storedMemory),
                entryCount: (await options.memoryStore?.countAll()) ?? 0,
            },
        }
    }

    async function listConnections(): Promise<AssistantConnectionsListView> {
        const state = effectiveState()
        const counts = await options.connectionsStore.countConversationsByConnection()
        return {
            connections: state.connections.map(item => toConnectionView(item, counts)),
            defaultConnectionId: state.config?.defaultConnectionId ?? '',
            defaultModel: state.config?.defaultModel ?? '',
        }
    }

    function current(): AssistantActiveConfig | undefined {
        const state = effectiveState()
        if (state.config?.enabled !== true) return undefined
        const enabledConnections: AssistantConnectionConfig[] = state.connections
            .filter(item => item.enabled && item.models.length > 0)
            .map(item => ({
                id: item.id,
                provider: item.provider,
                label: item.label,
                ...(item.baseUrl === '' ? {} : { baseUrl: item.baseUrl }),
                models: [...item.models],
                ...(item.apiKey === undefined ? {} : { apiKey: item.apiKey }),
                contextWindow: item.contextWindow,
            }))
        const resolvedDefault = resolveDefaultAfterChange(
            state.connections,
            state.config.defaultConnectionId,
            state.config.defaultModel
        )
        return {
            defaultConnectionId: resolvedDefault.defaultConnectionId,
            defaultModel: resolvedDefault.defaultModel,
            connections: enabledConnections,
            limits: limitsOf(state.config),
        }
    }

    function candidateConnection(input: AssistantConnectionTestInput): AssistantProviderConfig {
        const state = effectiveState()
        const model = input.model.trim()
        if (model === '')
            throw new AssistantSettingsError('missing_fields', 'Choose a model to test')
        const baseUrl = providerNeedsBaseUrl(input.provider) ? (input.baseUrl ?? '').trim() : ''
        const existing =
            input.connectionId === undefined
                ? undefined
                : state.connections.find(item => item.id === input.connectionId)
        if (input.connectionId !== undefined && existing === undefined) {
            throw new AssistantSettingsError(
                'connection_missing',
                'This provider connection was not found'
            )
        }
        const apiKey = resolveApiKey(input.apiKey, existing, input.provider, baseUrl)
        validateConnection(
            {
                provider: input.provider,
                baseUrl,
                enabled: true,
                models: [{ id: model }],
                ...(apiKey === undefined ? {} : { apiKey }),
            },
            { requireModel: true }
        )
        return {
            ...(existing === undefined ? {} : { connectionId: existing.id, label: existing.label }),
            provider: input.provider,
            ...(baseUrl === '' ? {} : { baseUrl }),
            model,
            models: [{ id: model }],
            ...(apiKey === undefined ? {} : { apiKey }),
            contextWindow: input.contextWindow ?? existing?.contextWindow ?? null,
            limits: limitsOf(state.config),
        }
    }

    function candidate(input: AssistantSettingsInput): AssistantProviderConfig {
        const state = effectiveState()
        const primary =
            state.connections.find(item => item.id === state.config?.defaultConnectionId) ??
            state.connections[0]
        const provider = input.provider ?? primary?.provider ?? 'openai-compatible'
        const model = (input.model ?? input.defaultModel ?? state.config?.defaultModel ?? '').trim()
        const baseUrl = input.baseUrl ?? primary?.baseUrl ?? ''
        const connectionId = input.defaultConnectionId ?? primary?.id
        return candidateConnection({
            ...(connectionId === undefined ? {} : { connectionId }),
            provider,
            baseUrl,
            model,
            contextWindow: input.contextWindow ?? primary?.contextWindow ?? null,
            ...(input.apiKey === undefined ? {} : { apiKey: input.apiKey }),
        })
    }

    let tail: Promise<unknown> = Promise.resolve()
    function serialize<T>(run: () => Promise<T>): Promise<T> {
        const operation = tail.then(run)
        tail = operation.catch(() => undefined)
        return operation
    }

    /** Seeds connections to write if the installation is currently running on environment defaults. */
    function materializedSeedConnections(
        excludeId?: string
    ): readonly AssistantConnectionWriteInput[] {
        if (storedConfig !== null) return []
        const seed = deploymentState()
        if (seed === undefined) return []
        return seed.connections.filter(item => item.id !== excludeId).map(toWriteInput)
    }

    /** Backfills legacy empty `connection_id` rows when first persisting the `'deployment'` seed. */
    function deploymentBackfillId(
        connectionsToWrite: readonly AssistantConnectionWriteInput[]
    ): string | undefined {
        if (storedConfig !== null || options.initial === undefined) return undefined
        return connectionsToWrite.some(item => item.id === 'deployment') ? 'deployment' : undefined
    }

    /**
     * Mirrors the `'default'` connection into the legacy `installation_assistant_settings` row
     * and deletes that row once `'default'` is gone so rotated or removed keys never linger in
     * backups, transfers or a rollback to `0.1.0-alpha.11`.
     */
    async function syncLegacyStore(): Promise<void> {
        if (options.legacyStore === undefined || storedConfig === null) return
        const defaultConnection = storedConnections.find(item => item.id === 'default')
        if (defaultConnection === undefined) {
            await options.legacyStore.remove()
            return
        }
        const model =
            storedConfig.defaultConnectionId === 'default' && storedConfig.defaultModel !== ''
                ? storedConfig.defaultModel
                : (defaultConnection.models[0]?.id ?? '')
        const legacyPayload: LegacyStoredAssistantSettings = {
            enabled: storedConfig.enabled && defaultConnection.enabled,
            provider: defaultConnection.provider,
            baseUrl: defaultConnection.baseUrl,
            model,
            models: [...defaultConnection.models],
            contextWindow: defaultConnection.contextWindow,
            limits: limitsOf(storedConfig),
            ...(defaultConnection.apiKey === undefined ? {} : { apiKey: defaultConnection.apiKey }),
        }
        await options.legacyStore.write(JSON.stringify(legacyPayload))
    }

    /**
     * Saves the memory columns. Without a stored row, the effective settings (environment seed
     * or defaults) are saved first, as any other change to the Assistant settings does.
     */
    async function writeMemory(memory: AssistantMemorySettings): Promise<void> {
        const store = options.memoryStore
        if (store === undefined) return
        const config = memoryConfigOf(memory)
        if (await store.writeInstallation(config)) return
        const state = effectiveState()
        const connectionsToWrite = materializedSeedConnections()
        const backfillConnectionId = deploymentBackfillId(connectionsToWrite)
        const limits = limitsOf(state.config)
        await options.connectionsStore.saveSnapshot({
            config: {
                enabled: state.config?.enabled ?? false,
                defaultConnectionId: state.config?.defaultConnectionId ?? '',
                defaultModel: state.config?.defaultModel ?? '',
                maxRunning: limits.maxRunning,
                maxTurns: limits.maxTurns,
                answerTimeoutSeconds: limits.answerTimeoutSeconds,
                retentionDays: limits.retentionDays,
            },
            connections: connectionsToWrite,
            ...(backfillConnectionId === undefined ? {} : { backfillConnectionId }),
        })
        if (!(await store.writeInstallation(config)))
            throw new Error('The Assistant settings row was not saved')
    }

    return {
        view,
        listConnections,
        current,

        /** Assistant memory for the installation, whether or not the Assistant is configured. */
        memory(): AssistantMemoryInstallationConfig {
            return storedMemory
        },

        /** Changes only the memory switch and limits, for example from an opt-in card. */
        async saveMemory(memory: AssistantMemorySettings): Promise<void> {
            await serialize(async () => {
                await writeMemory(memory)
                await loadFromStore()
                options.onChange?.()
            })
        },
        candidate,
        candidateConnection,

        async reload() {
            await loadFromStore()
        },

        async save(input: AssistantSettingsInput): Promise<AssistantSettingsView> {
            await serialize(async () => {
                const state = effectiveState()
                const isLegacyPayload = input.provider !== undefined

                if (isLegacyPayload) {
                    const provider = input.provider!
                    const baseUrl = providerNeedsBaseUrl(provider)
                        ? (input.baseUrl ?? '').trim()
                        : ''
                    const model = (input.model ?? '').trim()
                    const existing =
                        state.connections.find(
                            item => item.id === state.config?.defaultConnectionId
                        ) ?? state.connections[0]
                    const connectionId = existing?.id ?? createId()
                    const apiKey = resolveApiKey(input.apiKey, existing, provider, baseUrl)
                    const models =
                        input.models !== undefined
                            ? normalizeModels(input.models)
                            : existing !== undefined &&
                                existing.provider === provider &&
                                existing.baseUrl === baseUrl &&
                                existing.models.some(item => item.id === model)
                              ? [...existing.models]
                              : model !== ''
                                ? [{ id: model }]
                                : []

                    if (input.enabled) {
                        if (model === '')
                            throw new AssistantSettingsError(
                                'missing_fields',
                                'Choose the model the assistant uses'
                            )
                        if (!models.some(item => item.id === model))
                            throw new AssistantSettingsError(
                                'missing_fields',
                                'Choose a default from the enabled models'
                            )
                        validateConnection(
                            {
                                provider,
                                baseUrl,
                                enabled: true,
                                models,
                                ...(apiKey === undefined ? {} : { apiKey }),
                            },
                            { requireModel: true }
                        )
                    } else {
                        validateConnection({
                            provider,
                            baseUrl,
                            enabled: false,
                            models,
                            ...(apiKey === undefined ? {} : { apiKey }),
                        })
                    }

                    const shouldPersistConnection =
                        existing !== undefined ||
                        input.enabled ||
                        models.length > 0 ||
                        apiKey !== undefined ||
                        baseUrl !== ''
                    const timestamp = now()
                    const nextConnection: InternalConnection | undefined = shouldPersistConnection
                        ? {
                              id: connectionId,
                              provider,
                              label: existing?.label ?? '',
                              baseUrl,
                              enabled: input.enabled ? true : (existing?.enabled ?? true),
                              models,
                              contextWindow: input.contextWindow ?? existing?.contextWindow ?? null,
                              ...(apiKey === undefined ? {} : { apiKey }),
                              createdAt: existing?.createdAt ?? timestamp,
                              updatedAt: timestamp,
                          }
                        : undefined

                    const nextConnections = nextConnection
                        ? [
                              ...state.connections.filter(item => item.id !== connectionId),
                              nextConnection,
                          ]
                        : state.connections
                    const nextDefault =
                        nextConnection && hasEnabledModel(nextConnections, connectionId, model)
                            ? { defaultConnectionId: connectionId, defaultModel: model }
                            : resolveDefaultAfterChange(
                                  nextConnections,
                                  state.config?.defaultConnectionId ?? '',
                                  state.config?.defaultModel ?? ''
                              )

                    const isUpdatingStored = storedConfig !== null && existing !== undefined
                    const connectionsToWrite = [
                        ...materializedSeedConnections(connectionId),
                        ...(!isUpdatingStored && nextConnection
                            ? [toWriteInput(nextConnection)]
                            : []),
                    ]
                    const backfillConnectionId = deploymentBackfillId(connectionsToWrite)
                    const applied = await options.connectionsStore.saveSnapshot({
                        config: {
                            enabled: input.enabled,
                            defaultConnectionId: nextDefault.defaultConnectionId,
                            defaultModel: nextDefault.defaultModel,
                            maxRunning: input.limits.maxRunning,
                            maxTurns: input.limits.maxTurns,
                            answerTimeoutSeconds: input.limits.answerTimeoutSeconds,
                            retentionDays: input.limits.retentionDays,
                        },
                        connections: connectionsToWrite,
                        ...(isUpdatingStored && nextConnection
                            ? { updateConnections: [toWriteInput(nextConnection)] }
                            : {}),
                        ...(backfillConnectionId === undefined ? {} : { backfillConnectionId }),
                    })
                    if (!applied) {
                        await loadFromStore()
                        throw new AssistantSettingsError(
                            'connection_missing',
                            'This provider connection was not found'
                        )
                    }
                    if (input.memory !== undefined) await writeMemory(input.memory)
                    await loadFromStore()
                    await syncLegacyStore()
                    options.onChange?.()
                    return
                }

                // General settings update (enabled, defaultConnectionId, defaultModel, limits).
                const connections = state.connections
                const requestedConnectionId =
                    input.defaultConnectionId ?? state.config?.defaultConnectionId ?? ''
                const requestedModel =
                    input.defaultModel ?? input.model ?? state.config?.defaultModel ?? ''

                let defaultConnectionId = requestedConnectionId
                let defaultModel = requestedModel

                if (
                    input.defaultConnectionId !== undefined ||
                    input.defaultModel !== undefined ||
                    input.model !== undefined
                ) {
                    if (defaultConnectionId !== '' || defaultModel !== '') {
                        if (!hasEnabledModel(connections, defaultConnectionId, defaultModel)) {
                            throw new AssistantSettingsError(
                                'missing_fields',
                                'Choose a default from an enabled provider and model'
                            )
                        }
                    }
                } else {
                    const resolved = resolveDefaultAfterChange(
                        connections,
                        defaultConnectionId,
                        defaultModel
                    )
                    defaultConnectionId = resolved.defaultConnectionId
                    defaultModel = resolved.defaultModel
                }

                if (input.enabled && (defaultConnectionId === '' || defaultModel === '')) {
                    const fallback = firstAvailableSelection(connections)
                    if (fallback === undefined) {
                        throw new AssistantSettingsError(
                            'missing_fields',
                            'Add at least one enabled provider with a model before enabling the assistant'
                        )
                    }
                    defaultConnectionId = fallback.connectionId
                    defaultModel = fallback.model
                }

                const connectionsToWrite = materializedSeedConnections()
                const backfillConnectionId = deploymentBackfillId(connectionsToWrite)
                await options.connectionsStore.saveSnapshot({
                    config: {
                        enabled: input.enabled,
                        defaultConnectionId,
                        defaultModel,
                        maxRunning: input.limits.maxRunning,
                        maxTurns: input.limits.maxTurns,
                        answerTimeoutSeconds: input.limits.answerTimeoutSeconds,
                        retentionDays: input.limits.retentionDays,
                    },
                    connections: connectionsToWrite,
                    ...(backfillConnectionId === undefined ? {} : { backfillConnectionId }),
                })
                if (input.memory !== undefined) await writeMemory(input.memory)
                await loadFromStore()
                await syncLegacyStore()
                options.onChange?.()
            })
            return view()
        },

        async createConnection(input: AssistantConnectionCreateInput): Promise<{
            readonly connection: AssistantConnectionView
            readonly settings: AssistantSettingsView
        }> {
            const id = createId()
            await serialize(async () => {
                const state = effectiveState()
                if (state.connections.length >= maxAssistantConnections) {
                    throw new AssistantSettingsError(
                        'too_many_connections',
                        `At most ${maxAssistantConnections} provider connections can be configured`
                    )
                }
                const enabled = input.enabled ?? true
                const baseUrl = providerNeedsBaseUrl(input.provider)
                    ? (input.baseUrl ?? '').trim()
                    : ''
                const models = normalizeModels(input.models)
                const apiKey = input.apiKey ?? undefined
                const timestamp = now()
                const connection: InternalConnection = {
                    id,
                    provider: input.provider,
                    label: (input.label ?? '').trim(),
                    baseUrl,
                    enabled,
                    models,
                    contextWindow: input.contextWindow ?? null,
                    ...(apiKey === undefined ? {} : { apiKey }),
                    createdAt: timestamp,
                    updatedAt: timestamp,
                }
                validateConnection(connection)

                const nextConnections = [...state.connections, connection]
                const requestedDefaultModel = input.defaultModel?.trim()
                if (
                    requestedDefaultModel !== undefined &&
                    requestedDefaultModel !== '' &&
                    (!enabled || !models.some(item => item.id === requestedDefaultModel))
                ) {
                    throw new AssistantSettingsError(
                        'missing_fields',
                        'Choose a default from the enabled models'
                    )
                }

                const nextDefault =
                    requestedDefaultModel && requestedDefaultModel !== ''
                        ? { defaultConnectionId: id, defaultModel: requestedDefaultModel }
                        : resolveDefaultAfterChange(
                              nextConnections,
                              state.config?.defaultConnectionId ?? '',
                              state.config?.defaultModel ?? ''
                          )
                const limits = limitsOf(state.config)

                const connectionsToWrite = [
                    ...materializedSeedConnections(),
                    toWriteInput(connection),
                ]
                const backfillConnectionId = deploymentBackfillId(connectionsToWrite)
                await options.connectionsStore.saveSnapshot({
                    config: {
                        enabled: state.config?.enabled ?? false,
                        defaultConnectionId: nextDefault.defaultConnectionId,
                        defaultModel: nextDefault.defaultModel,
                        maxRunning: limits.maxRunning,
                        maxTurns: limits.maxTurns,
                        answerTimeoutSeconds: limits.answerTimeoutSeconds,
                        retentionDays: limits.retentionDays,
                    },
                    connections: connectionsToWrite,
                    ...(backfillConnectionId === undefined ? {} : { backfillConnectionId }),
                })
                await loadFromStore()
                await syncLegacyStore()
                options.onChange?.()
            })
            const settings = await view()
            const connection = settings.connections.find(item => item.id === id)
            if (connection === undefined)
                throw new Error('Created assistant provider connection could not be read')
            return { connection, settings }
        },

        async updateConnection(
            id: string,
            input: AssistantConnectionUpdateInput
        ): Promise<{
            readonly connection: AssistantConnectionView
            readonly settings: AssistantSettingsView
        }> {
            await serialize(async () => {
                const state = effectiveState()
                const existing = state.connections.find(item => item.id === id)
                if (existing === undefined) {
                    throw new AssistantSettingsError(
                        'connection_missing',
                        'This provider connection was not found'
                    )
                }
                const baseUrl = providerNeedsBaseUrl(input.provider)
                    ? (input.baseUrl ?? '').trim()
                    : ''
                const models = normalizeModels(input.models)
                const apiKey = resolveApiKey(input.apiKey, existing, input.provider, baseUrl)
                const timestamp = now()
                const updated: InternalConnection = {
                    id: existing.id,
                    provider: input.provider,
                    label: input.label === undefined ? existing.label : input.label.trim(),
                    baseUrl,
                    enabled: input.enabled,
                    models,
                    contextWindow:
                        input.contextWindow === undefined
                            ? existing.contextWindow
                            : input.contextWindow,
                    ...(apiKey === undefined ? {} : { apiKey }),
                    createdAt: existing.createdAt,
                    updatedAt: timestamp,
                }
                validateConnection(updated)

                const nextConnections = state.connections.map(item =>
                    item.id === id ? updated : item
                )
                const nextDefault = resolveDefaultAfterChange(
                    nextConnections,
                    state.config?.defaultConnectionId ?? '',
                    state.config?.defaultModel ?? ''
                )
                const limits = limitsOf(state.config)

                const isUpdatingStored = storedConfig !== null
                const connectionsToWrite = isUpdatingStored
                    ? materializedSeedConnections(id)
                    : [...materializedSeedConnections(id), toWriteInput(updated)]
                const backfillConnectionId = deploymentBackfillId(connectionsToWrite)
                const applied = await options.connectionsStore.saveSnapshot({
                    config: {
                        enabled: state.config?.enabled ?? false,
                        defaultConnectionId: nextDefault.defaultConnectionId,
                        defaultModel: nextDefault.defaultModel,
                        maxRunning: limits.maxRunning,
                        maxTurns: limits.maxTurns,
                        answerTimeoutSeconds: limits.answerTimeoutSeconds,
                        retentionDays: limits.retentionDays,
                    },
                    connections: connectionsToWrite,
                    ...(isUpdatingStored ? { updateConnections: [toWriteInput(updated)] } : {}),
                    ...(backfillConnectionId === undefined ? {} : { backfillConnectionId }),
                })
                if (!applied) {
                    await loadFromStore()
                    throw new AssistantSettingsError(
                        'connection_missing',
                        'This provider connection was not found'
                    )
                }
                await loadFromStore()
                await syncLegacyStore()
                options.onChange?.()
            })
            const settings = await view()
            const connection = settings.connections.find(item => item.id === id)
            if (connection === undefined)
                throw new Error('Updated assistant provider connection could not be read')
            return { connection, settings }
        },

        async deleteConnection(id: string): Promise<{
            readonly deletedId: string
            readonly affectedConversations: number
            readonly settings: AssistantSettingsView
        }> {
            let affectedConversations = 0
            await serialize(async () => {
                const state = effectiveState()
                const existing = state.connections.find(item => item.id === id)
                if (existing === undefined) {
                    throw new AssistantSettingsError(
                        'connection_missing',
                        'This provider connection was not found'
                    )
                }
                const counts = await options.connectionsStore.countConversationsByConnection()
                affectedConversations = counts[id] ?? 0

                const remaining = state.connections.filter(item => item.id !== id)
                const nextDefault = resolveDefaultAfterChange(
                    remaining,
                    state.config?.defaultConnectionId ?? '',
                    state.config?.defaultModel ?? ''
                )
                const limits = limitsOf(state.config)

                await options.connectionsStore.saveSnapshot({
                    config: {
                        enabled: state.config?.enabled ?? false,
                        defaultConnectionId: nextDefault.defaultConnectionId,
                        defaultModel: nextDefault.defaultModel,
                        maxRunning: limits.maxRunning,
                        maxTurns: limits.maxTurns,
                        answerTimeoutSeconds: limits.answerTimeoutSeconds,
                        retentionDays: limits.retentionDays,
                    },
                    connections: materializedSeedConnections(id),
                    deleteConnectionIds: storedConfig !== null ? [id] : [],
                })
                await loadFromStore()
                await syncLegacyStore()
                options.onChange?.()
            })
            return { deletedId: id, affectedConversations, settings: await view() }
        },
    }
}

export type AssistantSettingsService = Awaited<ReturnType<typeof createAssistantSettingsService>>
