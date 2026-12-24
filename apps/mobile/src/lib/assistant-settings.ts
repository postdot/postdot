import type {
    assistantConnectionInput,
    AssistantConnectionRecord,
} from '@postdot/core/assistant-connection-form'
import type { AssistantProviderKind } from '@postdot/core/assistant-models'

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

export interface AssistantSettings {
    readonly enabled: boolean
    readonly source: string
    readonly defaultConnectionId: string
    readonly defaultModel: string
    readonly limits: AssistantLimits
    readonly connections: readonly AssistantConnection[]
}

export type AssistantSettingsInput = Pick<
    AssistantSettings,
    'enabled' | 'defaultConnectionId' | 'defaultModel' | 'limits'
>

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
    return (read as { readonly models: readonly { readonly id: string; readonly name: string }[] })
        .models
}
