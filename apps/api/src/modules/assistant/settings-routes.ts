import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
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
    type AssistantSettingsService,
} from './settings'
import {
    TranscriptionSettingsError,
    testTranscription,
    transcriptionSettingsInputSchema,
    transcriptionSettingsSchema,
    type TranscriptionSettingsService,
} from './transcription'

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

function invalidDictation(error: TranscriptionSettingsError) {
    return {
        error: { code: `transcription_${error.reason}` as const, message: error.message },
    }
}

function invalid(
    error: AssistantSettingsError & {
        readonly reason:
            | 'missing_fields'
            | 'invalid_base_url'
            | 'missing_api_key'
            | 'too_many_connections'
    }
) {
    return {
        error: { code: `assistant_${error.reason}` as const, message: error.message },
    }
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
    transcription?: TranscriptionSettingsService
) {
    return app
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
                        'Updates whether the assistant is offered, its default connection and model (`defaultConnectionId`, `defaultModel`), and limits. Legacy single-provider fields (`provider`, `baseUrl`, `model`, `models`, `apiKey`) remain accepted for one release as an alias for the default connection.',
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
                    return status(400, invalid({ ...error, reason: error.reason }))
                }
            }
        )
        .post(
            '/api/settings/assistant/test',
            {
                auth: true,
                body: assistantSettingsInputSchema,
                response: {
                    200: connectionResultSchema,
                    400: invalidSettings,
                    401: errorResponse,
                    403: errorResponse,
                    503: errorResponse,
                },
                detail: {
                    operationId: 'testAssistantSettings',
                    summary: 'Check that the default model provider answers, without saving',
                    description:
                        'Thin compatibility alias for `POST /api/settings/assistant/connections/test`. Sends one short request using the default connection (or given fields) and reports whether the model answered.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, body, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                try {
                    return await testConnection(service.candidate(body))
                } catch (error) {
                    if (!(error instanceof AssistantSettingsError)) throw error
                    if (error.reason === 'connection_missing')
                        return status(400, {
                            error: { code: 'assistant_missing_fields', message: error.message },
                        })
                    return status(400, invalid({ ...error, reason: error.reason }))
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
                    return status(201, await service.createConnection(body))
                } catch (error) {
                    if (!(error instanceof AssistantSettingsError)) throw error
                    if (error.reason === 'connection_missing')
                        return status(400, {
                            error: { code: 'assistant_missing_fields', message: error.message },
                        })
                    return status(400, invalid({ ...error, reason: error.reason }))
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
                    return await service.updateConnection(params.id, body)
                } catch (error) {
                    if (!(error instanceof AssistantSettingsError)) throw error
                    if (error.reason === 'connection_missing')
                        return status(404, missingConnection(error))
                    return status(400, invalid({ ...error, reason: error.reason }))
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
                    return await testConnection(service.candidateConnection(body))
                } catch (error) {
                    if (!(error instanceof AssistantSettingsError)) throw error
                    if (error.reason === 'connection_missing')
                        return status(404, missingConnection(error))
                    return status(400, invalid({ ...error, reason: error.reason }))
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
                        'Suggestions from the bundled catalog, with each model’s context window and supported reasoning levels. A newer model can still be typed by name. Empty for an OpenAI-compatible server.',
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
}
