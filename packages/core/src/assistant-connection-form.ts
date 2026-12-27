import { assistantRegions, type AssistantProviderKind } from './assistant-models'

/** What is asked to connect a service of models, in Studio and in the phone app. */

/** One's own server, then the services by name. */
export const assistantProviders: readonly AssistantProviderKind[] = [
    'openai-compatible',
    'anthropic',
    'deepseek',
    'google',
    'groq',
    'moonshotai',
    'meta',
    'minimax',
    'mistral',
    'openai',
    'opencode-go',
    'opencode',
    'openrouter',
    'vercel-ai-gateway',
    'xai',
    'zai',
]

/** The subscription of a service that is easily taken for its API, and that Postdot may not use. */
export const assistantClosedPlans: Partial<Record<AssistantProviderKind, string>> = {
    minimax: 'MiniMax M Plan',
    moonshotai: 'Kimi Code',
    zai: 'GLM Coding Plan',
}

/** Local servers people already run, so the address field is one click away. */
export const assistantLocalServers = [
    { name: 'Ollama', url: 'http://localhost:11434/v1' },
    { name: 'LM Studio', url: 'http://localhost:1234/v1' },
] as const

export const maxConnectionModels = 50

export interface AssistantConnectionModel {
    readonly id: string
    readonly note?: string
    /** Only asked of a server of one's own: the others say it themselves. */
    readonly images?: boolean
}

/** A model the service offers, before it is added to the connection. */
export interface AssistantCatalogEntry {
    readonly id: string
    readonly name: string
    /** US dollars per million tokens, when the service tells it. */
    readonly price?: { readonly input: number; readonly output: number }
    readonly free?: boolean
    readonly trainsOnData?: boolean
    readonly limitedRegions?: boolean
}

/** Whether the list leaves out free models that only the service's own app may use. */
export const hidesOwnFreeModels = (provider: AssistantProviderKind): boolean =>
    provider === 'opencode'

export interface AssistantConnectionRecord {
    readonly provider: AssistantProviderKind
    readonly label: string
    readonly baseUrl: string
    readonly enabled: boolean
    readonly models: readonly AssistantConnectionModel[]
    readonly contextWindow: number | null
    readonly hasApiKey: boolean
}

export interface AssistantConnectionForm {
    provider: AssistantProviderKind
    label: string
    baseUrl: string
    enabled: boolean
    models: AssistantConnectionModel[]
    contextWindow: string
    /** Undefined keeps the stored key, null removes it. */
    apiKey: string | null | undefined
}

const emptyModel: AssistantConnectionModel = { id: '', note: '' }

export function assistantConnectionStart(
    editing: AssistantConnectionRecord | null
): AssistantConnectionForm {
    return {
        provider: editing?.provider ?? 'openai-compatible',
        label: editing?.label ?? '',
        baseUrl: editing?.baseUrl ?? '',
        enabled: editing?.enabled ?? true,
        models: editing?.models.length
            ? editing.models.map(item => ({ ...item }))
            : [{ ...emptyModel }],
        contextWindow: editing?.contextWindow == null ? '' : String(editing.contextWindow),
        apiKey: undefined,
    }
}

function sameOrigin(left: string, right: string): boolean {
    try {
        return new URL(left.trim()).origin === new URL(right.trim()).origin
    } catch {
        return false
    }
}

/** The address that is sent: a server of one's own, or the platform of China where there are two. */
function connectionAddress(provider: AssistantProviderKind, baseUrl: string): string {
    const address = baseUrl.trim()
    if (provider === 'openai-compatible') return address
    return address === assistantRegions[provider]?.china ? address : ''
}

/** Whether the key already stored still serves: it never follows to another service or server. */
export const assistantConnectionKeepsKey = (
    form: AssistantConnectionForm,
    editing: AssistantConnectionRecord | null
): boolean =>
    editing !== null &&
    editing.hasApiKey &&
    form.apiKey !== null &&
    form.provider === editing.provider &&
    (form.provider === 'openai-compatible'
        ? sameOrigin(form.baseUrl, editing.baseUrl)
        : connectionAddress(form.provider, form.baseUrl) ===
          connectionAddress(editing.provider, editing.baseUrl))

/** Fills the first line left empty, or adds one. */
export function withCatalogModel(
    models: readonly AssistantConnectionModel[],
    id: string
): AssistantConnectionModel[] {
    if (models.length >= maxConnectionModels || models.some(item => item.id.trim() === id))
        return [...models]
    const empty = models.findIndex(item => item.id.trim() === '')
    return empty < 0
        ? [...models, { ...emptyModel, id }]
        : models.map((item, position) => (position === empty ? { ...item, id } : item))
}

/** The models as they are sent: no empty line, no empty note. */
export const connectionModels = (form: AssistantConnectionForm) =>
    form.models
        .map(item => ({
            id: item.id.trim(),
            ...(item.note?.trim() ? { note: item.note.trim() } : {}),
            ...(form.provider === 'openai-compatible' && item.images === true
                ? { images: true }
                : {}),
        }))
        .filter(item => item.id !== '')

export function assistantConnectionInput(form: AssistantConnectionForm) {
    const contextWindow = Number.parseInt(form.contextWindow.trim(), 10)
    return {
        provider: form.provider,
        label: form.label.trim(),
        baseUrl: connectionAddress(form.provider, form.baseUrl),
        enabled: form.enabled,
        models: connectionModels(form),
        contextWindow: Number.isInteger(contextWindow) ? contextWindow : null,
        ...(form.apiKey === undefined ? {} : { apiKey: form.apiKey }),
    }
}
