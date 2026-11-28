import type { AccessStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'
import { listCatalogModels, testConnection } from './provider'
import {
    AssistantSettingsError,
    assistantProviderKindSchema,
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
    error: { code: 'forbidden', message: 'An instance administrator role is required' },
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
        ]),
        message: Type.String(),
    }),
})
const connectionResultSchema = Type.Union([
    Type.Object({ ok: Type.Literal(true), model: Type.String(), latencyMs: Type.Integer() }),
    Type.Object({ ok: Type.Literal(false), message: Type.String() }),
])
const catalogModelsSchema = Type.Object({
    models: Type.Array(
        Type.Object({ id: Type.String(), name: Type.String(), contextWindow: Type.Integer() })
    ),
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

function invalid(error: AssistantSettingsError) {
    return {
        error: { code: `assistant_${error.reason}` as const, message: error.message },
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
                        'Read the assistant settings: provider, enabled models, default model and limits',
                    description:
                        'The provider API key is never returned; `hasApiKey` tells whether one is stored.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                if (!service) return status(503, unavailable)
                return service.view()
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
                        'Save the assistant settings: provider, enabled models, default model and limits',
                    description:
                        'Omit `apiKey` to keep the stored key; send `null` to remove it. Choose the default with `model`. Conversations using a removed model require confirmation before switching.',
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
                    return status(400, invalid(error))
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
                    summary: 'Check that a model provider answers, without saving',
                    description:
                        'Sends one short request with the given settings (the stored key when `apiKey` is omitted) and reports whether the model answered.',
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
                    return status(400, invalid(error))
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
                        'Suggestions from the bundled catalog, with each model’s context window. A newer model can still be typed by name. Empty for an OpenAI-compatible server.',
                    tags: ['Configuration'],
                },
            },
            async ({ user, query, status }) => {
                if (!(await access.isInstanceAdmin(user.id))) return status(403, denied)
                return { models: [...(await listCatalogModels(query.provider))] }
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
