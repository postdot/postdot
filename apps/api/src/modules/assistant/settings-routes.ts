import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { preserveAuthenticatedRoutes, widenAuthenticatedElysia } from '../../plugins/auth'
import { labsFeatureDisabledError } from '../labs/gate'
import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { isOpenCode, openCodeCatalog } from './opencode'
import { listCatalogModels, testConnection } from './provider'
import {
    AssistantSettingsError,
    assistantConnectionCreateInputSchema,
    assistantConnectionsListSchema,
    assistantConnectionTestInputSchema,
    assistantConnectionUpdateInputSchema,
    assistantConnectionViewSchema,
    assistantProviderKindSchema,
    assistantReasoningLevelSchema,
    assistantSettingsInputSchema,
    assistantSettingsSchema,
    type AssistantProviderKind,
    type AssistantSettingsService,
} from './settings'
import {
    listTranscriptionModels,
    TranscriptionSettingsError,
    testTranscription,
    transcriptionModelsInputSchema,
    transcriptionModelsResultSchema,
    transcriptionSettingsInputSchema,
    transcriptionSettingsSchema,
    type TranscriptionSettingsService,
} from './transcription'
import {
    WebSearchSettingsError,
    testWebSearch,
    webSearchSettingsInputSchema,
    webSearchSettingsSchema,
    type WebSearcher,
    type WebSearchSettingsService,
} from './web-search'

const denied = {
    error: { code: 'forbidden', message: 'An installation administrator role is required' },
}
const unavailable = {
    error: { code: 'unavailable', message: 'Assistant configuration is unavailable' },
}
const invalidSettings = Type.Object({
    error: Type.Object({
        code: Type.Union([
            Type.Literal('assistant_missing_fields'),
            Type.Literal('assistant_invalid_base_url'),
            Type.Literal('assistant_missing_api_key'),
            Type.Literal('assistant_refused_model'),
            Type.Literal('assistant_unsupported_model'),
            Type.Literal('assistant_too_many_connections'),
        ]),
        message: Type.String(),
    }),
})
const connectionMissing = Type.Object({
    error: Type.Object({
        code: Type.Literal('assistant_connection_missing'),
        message: Type.String(),
    }),
})
const connectionResultSchema = Type.Union([
    Type.Object({ ok: Type.Literal(true), model: Type.String(), latencyMs: Type.Integer() }),
    Type.Object({ ok: Type.Literal(false), message: Type.String() }),
])
const catalogModelsSchema = Type.Object({
    models: Type.Array(
        Type.Object({
            id: Type.String(),
            name: Type.String(),
            contextWindow: Type.Integer(),
            reasoningLevels: Type.Array(assistantReasoningLevelSchema),
            price: Type.Optional(
                Type.Object(
                    { input: Type.Number(), output: Type.Number() },
                    { description: 'OpenCode only: US dollars per million tokens.' }
                )
            ),
            free: Type.Optional(Type.Boolean()),
            trainsOnData: Type.Optional(
                Type.Boolean({
                    description:
                        'OpenCode only: what is sent to this model may be used to train it.',
                })
            ),
            limitedRegions: Type.Optional(
                Type.Boolean({ description: 'OpenCode only: refused in some countries.' })
            ),
        })
    ),
})
const connectionMutationSchema = Type.Object({
    connection: assistantConnectionViewSchema,
    settings: assistantSettingsSchema,
})
const connectionDeleteSchema = Type.Object({
    deletedId: Type.String(),
    affectedConversations: Type.Integer({ minimum: 0 }),
    settings: assistantSettingsSchema,
})

const invalidTranscription = Type.Object({
    error: Type.Object({
        code: Type.Union([
            Type.Literal('transcription_missing_model'),
            Type.Literal('transcription_invalid_base_url'),
            Type.Literal('transcription_missing_api_key'),
        ]),
        message: Type.String(),
    }),
})
const transcriptionTestSchema = Type.Union([
    Type.Object({ ok: Type.Literal(true), latencyMs: Type.Integer() }),
    Type.Object({ ok: Type.Literal(false), message: Type.String() }),
])
const transcriptionUnavailable = {
    error: { code: 'unavailable', message: 'Dictation configuration is unavailable' },
}

const invalidWebSearch = Type.Object({
    error: Type.Object({
        code: Type.Union([
            Type.Literal('web_search_missing_api_key'),
            Type.Literal('web_search_invalid_searxng_url'),
        ]),
        message: Type.String(),
    }),
})
const webSearchErrorCode = Type.Union([
    Type.Literal('unauthorized'),
    Type.Literal('payment_required'),
    Type.Literal('rate_limited'),
    Type.Literal('invalid_query'),
    Type.Literal('unavailable'),
    Type.Literal('invalid_response'),
])
const webSearchTestSchema = Type.Union([
    Type.Object({
        ok: Type.Literal(true),
        latencyMs: Type.Integer(),
        results: Type.Integer({ minimum: 0 }),
    }),
    Type.Object({ ok: Type.Literal(false), code: webSearchErrorCode, message: Type.String() }),
])
const webSearchLabsFeature = 'assistant-web-search'
/** Not an administrator, or the Labs switch is off (`labs_feature_disabled` with `featureId`). */
const webSearchForbidden = Type.Object({
    error: Type.Object({
        code: Type.String(),
        message: Type.String(),
        featureId: Type.Optional(Type.String()),
    }),
})
const webSearchUnavailable = {
    error: { code: 'unavailable', message: 'Web search configuration is unavailable' },
}

function invalidSearch(error: WebSearchSettingsError) {
    return {
        error: { code: `web_search_${error.reason}` as const, message: error.message },
    }
}

/**
 * What the web search settings routes need: the saved settings, the shared searcher and the
 * Labs switch `assistant-web-search`, which hides the settings while it is off.
 */
export interface WebSearchAdministration {
    readonly settings: WebSearchSettingsService
    readonly searcher: WebSearcher
    readonly enabled: () => Promise<boolean>
}

function invalidDictation(error: TranscriptionSettingsError) {
    return {
        error: { code: `transcription_${error.reason}` as const, message: error.message },
    }
}

function invalid(error: {
    readonly message: string
    readonly reason: Exclude<AssistantSettingsError['reason'], 'connection_missing'>
}) {
    return {
        error: { code: `assistant_${error.reason}` as const, message: error.message },
    }
}

/** Reject known exclusions while allowing models newer than the list. */
async function requireOfferedModels(
    provider: AssistantProviderKind,
    ids: readonly string[]
): Promise<void> {
    if (!isOpenCode(provider)) return
    const names = ids.map(id => id.trim())
    const unsupported = await openCodeCatalog.unsupportedModel(provider, names)
    if (unsupported !== undefined)
        throw new AssistantSettingsError(
            'unsupported_model',
            `${unsupported} does not support chat with tools. Choose another model.`
        )
    const refused = await openCodeCatalog.refusedModel(provider, names)
    if (refused !== undefined)
        throw new AssistantSettingsError(
            'refused_model',
            `${refused} is a free model that OpenCode keeps for its own app. Choose a paid model, or use OpenCode Go.`
        )
}

function missingConnection(error: AssistantSettingsError) {
    return {
        error: { code: 'assistant_connection_missing' as const, message: error.message },
    }
}

export function registerAssistantSettingsRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    access: AccessStore,
    service?: AssistantSettingsService,
    transcription?: TranscriptionSettingsService,
    webSearch?: WebSearchAdministration
) {
    const routeGroup1 = app
        .get(
            '/api/settings/assistant',
            {
                auth: true,
                response: {
                    200: assistantSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getAssistantSettings',
                    summary:
                        'Read the assistant settings: provider connections, default model and limits',
                    description:
                        'Provider API keys are never returned; `hasApiKey` tells whether one is stored on each connection. Top-level `provider`, `model` and `models` mirror the default connection for backward compatibility.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                return await service.view()
            }
        )
        .put(
            '/api/settings/assistant',
            {
                auth: true,
                body: assistantSettingsInputSchema,
                response: {
                    200: assistantSettingsSchema,
                    400: invalidSettings,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveAssistantSettings',
                    summary:
                        'Save installation assistant settings: enabled toggle, default model and limits',
                    description:
                        'Updates whether the assistant is offered, its default connection and model (`defaultConnectionId`, `defaultModel`), limits and optional installation memory settings. Manage provider connections under `/api/settings/assistant/connections`.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                try {
                    return await service.save(body)
                } catch (error) {
                    if (!(error instanceof AssistantSettingsError)) throw error
                    if (error.reason === 'connection_missing')
                        return status(400, {
                            error: { code: 'assistant_missing_fields', message: error.message },
                        })
                    return status(400, invalid({ message: error.message, reason: error.reason }))
                }
            }
        )
        .get(
            '/api/settings/assistant/connections',
            {
                auth: true,
                response: {
                    200: assistantConnectionsListSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listAssistantConnections',
                    summary: 'List configured assistant provider connections',
                    description:
                        'Returns each connection with its provider, label, enabled models, whether an API key is stored, and how many conversations currently use it. API keys are never returned.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                return await service.listConnections()
            }
        )
        .post(
            '/api/settings/assistant/connections',
            {
                auth: true,
                body: assistantConnectionCreateInputSchema,
                response: {
                    201: connectionMutationSchema,
                    400: invalidSettings,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'createAssistantConnection',
                    summary: 'Add a model provider connection for the Studio assistant',
                    description:
                        'Stores an encrypted API key for this provider connection and enables the listed models. Pass `defaultModel` to make one of its models the installation default.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                try {
                    await requireOfferedModels(
                        body.provider,
                        body.models.map(model => model.id)
                    )
                    return status(201, await service.createConnection(body))
                } catch (error) {
                    if (!(error instanceof AssistantSettingsError)) throw error
                    if (error.reason === 'connection_missing')
                        return status(400, {
                            error: { code: 'assistant_missing_fields', message: error.message },
                        })
                    return status(400, invalid({ message: error.message, reason: error.reason }))
                }
            }
        )
        .put(
            '/api/settings/assistant/connections/:id',
            {
                auth: true,
                params: Type.Object({
                    id: Type.String({ minLength: 1, maxLength: 100 }),
                }),
                body: assistantConnectionUpdateInputSchema,
                response: {
                    200: connectionMutationSchema,
                    400: invalidSettings,
                    401: errorResponse,
                    403: errorResponse,
                    404: connectionMissing,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'updateAssistantConnection',
                    summary: 'Update an assistant provider connection',
                    description:
                        'Omit `apiKey` to keep this connection’s stored key while the provider type and server origin stay the same; pass `null` to remove it. Changing provider or server origin clears the stored key.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, params, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                try {
                    if (body.enabled)
                        await requireOfferedModels(
                            body.provider,
                            body.models.map(model => model.id)
                        )
                    return await service.updateConnection(params.id, body)
                } catch (error) {
                    if (!(error instanceof AssistantSettingsError)) throw error
                    if (error.reason === 'connection_missing')
                        return status(404, missingConnection(error))
                    return status(400, invalid({ message: error.message, reason: error.reason }))
                }
            }
        )
        .delete(
            '/api/settings/assistant/connections/:id',
            {
                auth: true,
                params: Type.Object({
                    id: Type.String({ minLength: 1, maxLength: 100 }),
                }),
                response: {
                    200: connectionDeleteSchema,
                    401: errorResponse,
                    403: errorResponse,
                    404: connectionMissing,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'deleteAssistantConnection',
                    summary: 'Remove an assistant provider connection',
                    description:
                        'Deletes the connection and its stored API key. Conversations that used it keep their history and ask to choose another enabled model before continuing.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, params, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                try {
                    return await service.deleteConnection(params.id)
                } catch (error) {
                    if (!(error instanceof AssistantSettingsError)) throw error
                    return status(404, missingConnection(error))
                }
            }
        )
    const routeGroup2 = widenAuthenticatedElysia(routeGroup1)
        .post(
            '/api/settings/assistant/connections/test',
            {
                auth: true,
                body: assistantConnectionTestInputSchema,
                response: {
                    200: connectionResultSchema,
                    400: invalidSettings,
                    401: errorResponse,
                    403: errorResponse,
                    404: connectionMissing,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'testAssistantConnection',
                    summary: 'Check that a provider connection answers, without saving',
                    description:
                        'Sends one short request to the given provider and model. Pass `connectionId` and omit `apiKey` to test with that connection’s stored key while its provider type and server origin stay unchanged.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                try {
                    await requireOfferedModels(body.provider, [body.model])
                    return await testConnection(service.candidateConnection(body))
                } catch (error) {
                    if (!(error instanceof AssistantSettingsError)) throw error
                    if (error.reason === 'connection_missing')
                        return status(404, missingConnection(error))
                    return status(400, invalid({ message: error.message, reason: error.reason }))
                }
            }
        )
        .get(
            '/api/settings/assistant/models',
            {
                auth: true,
                query: Type.Object({
                    provider: assistantProviderKindSchema,
                }),
                response: {
                    200: catalogModelsSchema,
                    401: errorResponse,
                    403: errorResponse,
                },
                detail: {
                    operationId: 'listAssistantModels',
                    summary: 'List the models Postdot knows for an assistant provider',
                    description:
                        'Suggestions with each model’s context window and supported reasoning levels. A newer model can still be typed by name. OpenCode Models (`opencode`) and OpenCode Go (`opencode-go`) are read from the service, with prices; the free models of `opencode` answer only to OpenCode itself and are left out. Empty for an OpenAI-compatible server.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, query, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                return {
                    models: (await listCatalogModels(query.provider)).map(model => ({
                        id: model.id,
                        name: model.name,
                        contextWindow: model.contextWindow,
                        reasoningLevels: [...model.reasoningLevels],
                        ...(model.price === undefined ? {} : { price: { ...model.price } }),
                        ...(model.free ? { free: true } : {}),
                        ...(model.trainsOnData ? { trainsOnData: true } : {}),
                        ...(model.limitedRegions ? { limitedRegions: true } : {}),
                    })),
                }
            }
        )
        .get(
            '/api/settings/assistant/transcription',
            {
                auth: true,
                response: {
                    200: transcriptionSettingsSchema,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getTranscriptionSettings',
                    summary:
                        'Read the dictation settings: transcription provider, model and recording limit',
                    description:
                        'Dictation is off until an administrator enables a transcription model. The API key is never returned; `hasApiKey` tells whether one is stored.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!transcription) return status(503, transcriptionUnavailable)
                return transcription.view()
            }
        )
        .put(
            '/api/settings/assistant/transcription',
            {
                auth: true,
                body: transcriptionSettingsInputSchema,
                response: {
                    200: transcriptionSettingsSchema,
                    400: invalidTranscription,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveTranscriptionSettings',
                    summary:
                        'Save the dictation settings: transcription provider, model and recording limit',
                    description:
                        'The provider must offer an OpenAI-compatible `/audio/transcriptions` endpoint. Omit `apiKey` to keep the stored key; send `null` to remove it. Postdot keeps no audio after a transcription.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!transcription) return status(503, transcriptionUnavailable)
                try {
                    return await transcription.save(body)
                } catch (error) {
                    if (!(error instanceof TranscriptionSettingsError)) throw error
                    return status(400, invalidDictation(error))
                }
            }
        )
        .post(
            '/api/settings/assistant/transcription/test',
            {
                auth: true,
                body: transcriptionSettingsInputSchema,
                response: {
                    200: transcriptionTestSchema,
                    400: invalidTranscription,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'testTranscriptionSettings',
                    summary: 'Check that a transcription model answers, without saving',
                    description:
                        'Sends one second of silence with the given settings (the stored key when `apiKey` is omitted) and reports whether the model answered.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!transcription) return status(503, transcriptionUnavailable)
                try {
                    return await testTranscription(transcription.candidate(body))
                } catch (error) {
                    if (!(error instanceof TranscriptionSettingsError)) throw error
                    return status(400, invalidDictation(error))
                }
            }
        )
        .post(
            '/api/settings/assistant/transcription/models',
            {
                auth: true,
                body: transcriptionModelsInputSchema,
                response: {
                    200: transcriptionModelsResultSchema,
                    400: invalidTranscription,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'listTranscriptionModels',
                    summary: 'List models returned by a dictation provider, without saving',
                    description:
                        'Queries the provider’s live `/models` endpoint using the given destination and API key (or the stored key when omitted) so Studio can offer up-to-date model choices.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!transcription) return status(503, transcriptionUnavailable)
                try {
                    return await listTranscriptionModels(transcription.destination(body))
                } catch (error) {
                    if (!(error instanceof TranscriptionSettingsError)) throw error
                    return status(400, invalidDictation(error))
                }
            }
        )
        .get(
            '/api/settings/assistant/web-search',
            {
                auth: true,
                response: {
                    200: webSearchSettingsSchema,
                    401: errorResponse,
                    403: webSearchForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'getWebSearchSettings',
                    summary:
                        'Read the assistant web search settings: search service, address and budgets',
                    description:
                        'Web search is a Labs feature: these routes answer 403 `labs_feature_disabled` until an administrator turns on `assistant-web-search`. The TinyFish API key is never returned; `hasApiKey` tells whether one is stored.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!webSearch) return status(503, webSearchUnavailable)
                if (!(await webSearch.enabled()))
                    return status(403, labsFeatureDisabledError(webSearchLabsFeature))
                return webSearch.settings.view()
            }
        )
    const routeGroup3 = widenAuthenticatedElysia(routeGroup2)
        .put(
            '/api/settings/assistant/web-search',
            {
                auth: true,
                body: webSearchSettingsInputSchema,
                response: {
                    200: webSearchSettingsSchema,
                    400: invalidWebSearch,
                    401: errorResponse,
                    403: webSearchForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'saveWebSearchSettings',
                    summary: 'Save the assistant web search settings',
                    description:
                        'Choose TinyFish (needs an API key) or a SearXNG server you run (`searxngUrl`, which may be a private address), and the daily budgets for searches and page reads. Omit `apiKey` or a budget to keep it; send `apiKey: null` to remove the key. Only public search terms leave Postdot, and queries are not logged. Needs the Labs feature `assistant-web-search`.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!webSearch) return status(503, webSearchUnavailable)
                if (!(await webSearch.enabled()))
                    return status(403, labsFeatureDisabledError(webSearchLabsFeature))
                try {
                    return await webSearch.settings.save(body)
                } catch (error) {
                    if (!(error instanceof WebSearchSettingsError)) throw error
                    return status(400, invalidSearch(error))
                }
            }
        )
        .post(
            '/api/settings/assistant/web-search/test',
            {
                auth: true,
                body: webSearchSettingsInputSchema,
                response: {
                    200: webSearchTestSchema,
                    400: invalidWebSearch,
                    401: errorResponse,
                    403: webSearchForbidden,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'testWebSearchSettings',
                    summary: 'Check that a search service answers, without saving',
                    description:
                        'Sends one fixed public query with the given settings (the stored key when `apiKey` is omitted) and reports whether the service answered and how many results it returned.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!webSearch) return status(503, webSearchUnavailable)
                if (!(await webSearch.enabled()))
                    return status(403, labsFeatureDisabledError(webSearchLabsFeature))
                try {
                    return await testWebSearch(
                        webSearch.searcher,
                        webSearch.settings.candidate(body)
                    )
                } catch (error) {
                    if (!(error instanceof WebSearchSettingsError)) throw error
                    return status(400, invalidSearch(error))
                }
            }
        )
    return preserveAuthenticatedRoutes<
        (typeof routeGroup1)['~Routes'] &
            (typeof routeGroup2)['~Routes'] &
            (typeof routeGroup3)['~Routes']
    >(routeGroup3)
}
