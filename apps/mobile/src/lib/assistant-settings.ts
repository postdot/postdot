import type {
    AssistantCatalogEntry,
    assistantConnectionInput,
    AssistantConnectionRecord,
} from '@postdot/core/assistant-connection-form'
import type { AssistantProviderKind } from '@postdot/core/assistant-models'
import type {
    AssistantBudgetCaps,
    AssistantUsagePerson,
    TranscriptionProvider,
    TranscriptionSettingsPayload,
    TranscriptionSettingsRecord,
    WebSearchSettingsPayload,
    WebSearchSettingsRecord,
} from '@postdot/core/assistant-settings-forms'

import { sharedJson, type SharedConnection } from './api'

/** The assistant of the installation, for the person who runs it: as `/api/settings/assistant`. */

export interface AssistantConnection extends AssistantConnectionRecord {
    readonly id: string
    /** The conversations that would have to choose another model. */
    readonly conversationCount: number
}

export interface AssistantLimits {
    readonly maxRunning: number
    readonly maxTurns: number
    readonly answerTimeoutSeconds: number
    readonly retentionDays: number
}

export interface AssistantMemoryInstallationInput {
    readonly enabled: boolean
    readonly maxEntriesAllProjects: number
    readonly maxEntriesPerProject: number
    readonly maxCharactersAllProjects: number
    readonly maxCharactersPerProject: number
}

export interface AssistantMemoryInstallationView extends AssistantMemoryInstallationInput {
    readonly entryCount: number
}

export interface AssistantSettings {
    readonly enabled: boolean
    readonly source: 'database' | 'deployment' | 'none'
    readonly defaultConnectionId: string
    readonly defaultModel: string
    readonly limits: AssistantLimits
    readonly connections: readonly AssistantConnection[]
    readonly memory: AssistantMemoryInstallationView
}

export interface AssistantSettingsInput {
    readonly enabled: boolean
    readonly defaultConnectionId?: string
    readonly defaultModel?: string
    readonly limits: AssistantLimits
    readonly memory?: AssistantMemoryInstallationInput
}

export interface AssistantUsageTotals {
    readonly inputTokens: number
    readonly outputTokens: number
    readonly totalTokens: number
    readonly events: number
}

export interface AssistantBudgets extends AssistantBudgetCaps {
    readonly automationsPaused: boolean
    /** The most bots one person may have; absent from a server without bots. */
    readonly botsPerPerson?: number
}

export interface AssistantUsage {
    readonly monthStart: number
    readonly installation: AssistantUsageTotals
    readonly perUser: readonly AssistantUsagePerson[]
    readonly budgets: AssistantBudgets
    readonly monthlyImageGenerationCount?: number
}

export interface AssistantBudgetsInput {
    readonly monthlyInstallationTokenCap?: number | null
    readonly monthlyUserTokenCap?: number | null
    readonly perRunTokenCap?: number | null
    readonly monthlyImageGenerationCap?: number | null
    readonly automationsPaused?: boolean
    readonly botsPerPerson?: number
}

export interface ComposerAssistSettings {
    readonly enabled: boolean
    readonly usage: Readonly<Record<string, number>>
}

export type TranscriptionSettings = TranscriptionSettingsRecord

export interface TranscriptionLiveModel {
    readonly id: string
    readonly recommended: boolean
}

export type TranscriptionModelsResult =
    | { readonly ok: true; readonly models: readonly TranscriptionLiveModel[] }
    | { readonly ok: false; readonly message: string }

export type TranscriptionTestResult =
    | { readonly ok: true; readonly latencyMs: number }
    | { readonly ok: false; readonly message: string }

export type WebSearchSettings = WebSearchSettingsRecord

export type WebSearchTestResult =
    | { readonly ok: true; readonly latencyMs: number; readonly results: number }
    | { readonly ok: false; readonly code: string; readonly message: string }

export interface ProjectGuidelineLimits {
    readonly maxEntries: number
    readonly maxCharacters: number
}

type ConnectionInput = ReturnType<typeof assistantConnectionInput>

const BASE = '/api/settings/assistant'
const of = (id: string) => `${BASE}/connections/${encodeURIComponent(id)}`
/** A model that loads before it answers takes its time. */
const TEST_TIMEOUT_MS = 90_000

export const readAssistantSettings = (server: SharedConnection) =>
    sharedJson(server, BASE, { method: 'GET' }) as Promise<AssistantSettings>

export const saveAssistantSettings = (server: SharedConnection, values: AssistantSettingsInput) =>
    sharedJson(server, BASE, { method: 'PUT', body: values }) as Promise<AssistantSettings>

export async function saveConnection(
    server: SharedConnection,
    id: string | null,
    values: ConnectionInput
): Promise<AssistantSettings> {
    const saved = await sharedJson(server, id === null ? `${BASE}/connections` : of(id), {
        method: id === null ? 'POST' : 'PUT',
        body: values,
    })
    return (saved as { readonly settings: AssistantSettings }).settings
}

export async function deleteConnection(
    server: SharedConnection,
    id: string
): Promise<AssistantSettings> {
    const left = await sharedJson(server, of(id), { method: 'DELETE' })
    return (left as { readonly settings: AssistantSettings }).settings
}

export type ConnectionTest =
    | { readonly ok: true; readonly latencyMs: number }
    | { readonly ok: false; readonly message: string }

/** Asks the first model for a word, with what is typed and not saved yet. */
export const testConnection = (
    server: SharedConnection,
    id: string | null,
    { provider, baseUrl, contextWindow, models, apiKey }: ConnectionInput
) =>
    sharedJson(
        server,
        `${BASE}/connections/test`,
        {
            method: 'POST',
            body: {
                ...(id === null ? {} : { connectionId: id }),
                provider,
                baseUrl,
                model: models[0]?.id ?? '',
                contextWindow,
                ...(apiKey === undefined ? {} : { apiKey }),
            },
        },
        TEST_TIMEOUT_MS
    ) as Promise<ConnectionTest>

export async function listCatalog(server: SharedConnection, provider: AssistantProviderKind) {
    const read = await sharedJson(server, `${BASE}/models?provider=${provider}`, { method: 'GET' })
    return (read as { readonly models: readonly AssistantCatalogEntry[] }).models
}

// --- Usage and budgets ---

export const readAssistantUsage = (server: SharedConnection) =>
    sharedJson(server, `${BASE}/usage`, { method: 'GET' }) as Promise<AssistantUsage>

export const saveAssistantBudgets = (server: SharedConnection, values: AssistantBudgetsInput) =>
    sharedJson(server, `${BASE}/usage/budgets`, {
        method: 'PUT',
        body: values,
    }) as Promise<AssistantUsage>

// --- Composer writing help ---

export const readComposerAssistSettings = (server: SharedConnection) =>
    sharedJson(server, '/api/settings/composer-assist', {
        method: 'GET',
    }) as Promise<ComposerAssistSettings>

export const saveComposerAssistSettings = (server: SharedConnection, enabled: boolean) =>
    sharedJson(server, '/api/settings/composer-assist', {
        method: 'PUT',
        body: { enabled },
    }) as Promise<ComposerAssistSettings>

// --- Dictation / transcription ---

export const readTranscriptionSettings = (server: SharedConnection) =>
    sharedJson(server, `${BASE}/transcription`, {
        method: 'GET',
    }) as Promise<TranscriptionSettings>

export const saveTranscriptionSettings = (
    server: SharedConnection,
    values: TranscriptionSettingsPayload
) =>
    sharedJson(server, `${BASE}/transcription`, {
        method: 'PUT',
        body: values,
    }) as Promise<TranscriptionSettings>

export const testTranscriptionSettings = (
    server: SharedConnection,
    values: TranscriptionSettingsPayload
) =>
    sharedJson(
        server,
        `${BASE}/transcription/test`,
        { method: 'POST', body: values },
        TEST_TIMEOUT_MS
    ) as Promise<TranscriptionTestResult>

export const listTranscriptionModels = (
    server: SharedConnection,
    values: {
        readonly provider: TranscriptionProvider
        readonly baseUrl: string
        readonly apiKey?: string | null
    }
) =>
    sharedJson(server, `${BASE}/transcription/models`, {
        method: 'POST',
        body: values,
    }) as Promise<TranscriptionModelsResult>

// --- Web search ---

export const readWebSearchSettings = (server: SharedConnection) =>
    sharedJson(server, `${BASE}/web-search`, { method: 'GET' }) as Promise<WebSearchSettings>

export const saveWebSearchSettings = (server: SharedConnection, values: WebSearchSettingsPayload) =>
    sharedJson(server, `${BASE}/web-search`, {
        method: 'PUT',
        body: values,
    }) as Promise<WebSearchSettings>

export const testWebSearchSettings = (server: SharedConnection, values: WebSearchSettingsPayload) =>
    sharedJson(
        server,
        `${BASE}/web-search/test`,
        { method: 'POST', body: values },
        TEST_TIMEOUT_MS
    ) as Promise<WebSearchTestResult>

// --- Assistant memory installation erasure ---

export const eraseAllAssistantMemories = (server: SharedConnection) =>
    sharedJson(server, `${BASE}/memories?confirm=true`, {
        method: 'DELETE',
    }) as Promise<{ readonly deleted: number }>

// --- Project guideline limits ---

export const readProjectGuidelineLimits = (server: SharedConnection) =>
    sharedJson(server, `${BASE}/guideline-limits`, {
        method: 'GET',
    }) as Promise<ProjectGuidelineLimits>

export const saveProjectGuidelineLimits = (
    server: SharedConnection,
    values: ProjectGuidelineLimits
) =>
    sharedJson(server, `${BASE}/guideline-limits`, {
        method: 'PUT',
        body: values,
    }) as Promise<ProjectGuidelineLimits>
