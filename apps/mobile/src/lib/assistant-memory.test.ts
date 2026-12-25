import { describe, expect, test } from 'bun:test'

import { MobileApiError } from './api'
import { assistantMemoryShareText, memoryProblem, type AssistantMemory } from './assistant-memory'

describe('assistant memory helpers', () => {
    test('maps known refusal codes to specific messages and falls back otherwise', () => {
        expect(memoryProblem(new MobileApiError(409, 'memory_full', ''))).toBe('memory_error_full')
        expect(memoryProblem(new MobileApiError(400, 'memory_credential', ''))).toBe(
            'memory_error_credential'
        )
        expect(memoryProblem(new MobileApiError(409, 'memory_off', ''))).toBe('memory_error_off')
        expect(memoryProblem(new Error('offline'))).toBe('memory_error_generic')
    })

    test('formats saved preferences for the share sheet grouped by scope', () => {
        const entries: AssistantMemory[] = [
            {
                id: 'm1',
                projectId: 'p1',
                projectName: 'Acme',
                topic: 'tone',
                statement: 'Keep posts concise.',
                channelIds: ['c1'],
                channels: [{ id: 'c1', name: 'Bluesky' }],
                expiresAt: null,
                basisMessageId: null,
                basis: null,
                source: 'studio',
                sourceRef: null,
                revision: 1,
                createdAt: 100,
                updatedAt: 100,
            },
            {
                id: 'm2',
                projectId: null,
                projectName: null,
                topic: 'language',
                statement: 'Write in English.',
                channelIds: null,
                channels: null,
                expiresAt: 200,
                basisMessageId: null,
                basis: null,
                source: 'assistant',
                sourceRef: null,
                revision: 1,
                createdAt: 100,
                updatedAt: 100,
            },
        ]
        const say = (key: string, params?: Readonly<Record<string, string | number>>) =>
            params === undefined ? key : `${key}:${JSON.stringify(params)}`
        const text = assistantMemoryShareText(entries, say as never, value => `T${value}`, 50)
        expect(text).toContain('memory_file_title')
        expect(text.indexOf('memory_scope_all')).toBeLessThan(text.indexOf('memory_scope_project'))
        expect(text).toContain(
            '- Write in English. (memory_topic_language, memory_until:{"date":"T200"})'
        )
        expect(text).toContain('- Keep posts concise. (memory_topic_tone, Bluesky)')
    })
})
