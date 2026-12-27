import type {
    TranscriptionProvider,
    WebSearchProvider,
} from '@postdot/core/assistant-settings-forms'

import { MobileApiError } from './api'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** Why a connection could not be kept, in the words of Studio. */
export function connectionProblem(caught: unknown): StudioMessageKey {
    switch (caught instanceof MobileApiError ? caught.code : '') {
        case 'assistant_missing_fields':
            return studioKey('assistant_settings_error_model')
        case 'assistant_invalid_base_url':
            return studioKey('assistant_settings_error_base_url')
        case 'assistant_missing_api_key':
            return studioKey('assistant_settings_error_api_key')
        case 'assistant_unsupported_model':
            return studioKey('assistant_model_missing_error')
        case 'assistant_refused_model':
            return studioKey('assistant_settings_error_opencode_free')
        case 'assistant_too_many_connections':
            return studioKey('assistant_connection_error_too_many')
        default:
            return studioKey('assistant_settings_save_failed')
    }
}

/** Why dictation settings were refused, in the words of Studio. */
export function transcriptionProblem(caught: unknown): StudioMessageKey {
    switch (caught instanceof MobileApiError ? caught.code : '') {
        case 'transcription_missing_model':
            return studioKey('transcription_settings_error_model')
        case 'transcription_invalid_base_url':
            return studioKey('transcription_settings_error_base_url')
        case 'transcription_missing_api_key':
            return studioKey('assistant_settings_error_api_key')
        default:
            return studioKey('assistant_settings_save_failed')
    }
}

/** Why web search settings were refused, in the words of Studio. */
export function webSearchProblem(caught: unknown): StudioMessageKey {
    switch (caught instanceof MobileApiError ? caught.code : '') {
        case 'web_search_missing_api_key':
            return studioKey('web_search_settings_error_api_key')
        case 'web_search_invalid_searxng_url':
            return studioKey('web_search_settings_error_searxng_url')
        default:
            return studioKey('assistant_settings_save_failed')
    }
}

export function transcriptionProviderLabel(
    provider: TranscriptionProvider,
    compatibleLabel: string
): string {
    switch (provider) {
        case 'openai-compatible':
            return compatibleLabel
        case 'openai':
            return 'OpenAI'
        case 'groq':
            return 'Groq'
        case 'mistral':
            return 'Mistral'
    }
}

export function webSearchProviderLabel(provider: WebSearchProvider, searxngLabel: string): string {
    return provider === 'tinyfish' ? 'TinyFish' : searxngLabel
}
