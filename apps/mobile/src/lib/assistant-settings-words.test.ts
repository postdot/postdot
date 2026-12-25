import { describe, expect, test } from 'bun:test'

import { MobileApiError } from './api'
import {
    connectionProblem,
    transcriptionProblem,
    transcriptionProviderLabel,
    webSearchProblem,
    webSearchProviderLabel,
} from './assistant-settings-words'

describe('assistant settings error mapping', () => {
    test('maps transcription API error codes to Studio messages', () => {
        expect(
            transcriptionProblem(new MobileApiError(400, 'transcription_missing_model', ''))
        ).toBe('transcription_settings_error_model')
        expect(
            transcriptionProblem(new MobileApiError(400, 'transcription_invalid_base_url', ''))
        ).toBe('transcription_settings_error_base_url')
        expect(
            transcriptionProblem(new MobileApiError(400, 'transcription_missing_api_key', ''))
        ).toBe('assistant_settings_error_api_key')
        expect(transcriptionProblem(new Error('network'))).toBe('assistant_settings_save_failed')
    })

    test('maps web search API error codes to Studio messages', () => {
        expect(webSearchProblem(new MobileApiError(400, 'web_search_missing_api_key', ''))).toBe(
            'web_search_settings_error_api_key'
        )
        expect(
            webSearchProblem(new MobileApiError(400, 'web_search_invalid_searxng_url', ''))
        ).toBe('web_search_settings_error_searxng_url')
        expect(webSearchProblem(new Error('network'))).toBe('assistant_settings_save_failed')
    })

    test('keeps connection error codes mapped', () => {
        expect(connectionProblem(new MobileApiError(400, 'assistant_missing_api_key', ''))).toBe(
            'assistant_settings_error_api_key'
        )
    })

    test('formats provider display labels', () => {
        expect(transcriptionProviderLabel('openai-compatible', 'Compatible')).toBe('Compatible')
        expect(transcriptionProviderLabel('groq', 'Compatible')).toBe('Groq')
        expect(webSearchProviderLabel('tinyfish', 'SearXNG server')).toBe('TinyFish')
        expect(webSearchProviderLabel('searxng', 'SearXNG server')).toBe('SearXNG server')
    })
})
