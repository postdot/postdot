import { describe, expect, test } from 'bun:test'

import {
    assistantBudgetsInputFromCaps,
    assistantMemoryAllProjectsScope,
    assistantMemoryLimitsFromParsed,
    assistantUsagePersonName,
    formatAssistantMemoryExport,
    groupAssistantMemoriesByScope,
    memoryInstallationGuidance,
    parseAssistantBudgetCap,
    parseAssistantMemoryLimits,
    parseProjectGuidelineLimits,
    parseTranscriptionMaxSeconds,
    parseWebSearchBudget,
    sortAssistantUsagePeople,
    transcriptionCanQueryModels,
    transcriptionFormDirty,
    transcriptionFormStart,
    transcriptionKeepsKey,
    transcriptionPayload,
    webSearchCanTest,
    webSearchFormDirty,
    webSearchFormStart,
    webSearchKeepsKey,
    webSearchPayload,
} from './assistant-settings-forms'

describe('assistant usage budgets helpers', () => {
    test('treats blank caps as unlimited and rejects zero or non-integers', () => {
        expect(parseAssistantBudgetCap('  ', 'en')).toBeNull()
        expect(parseAssistantBudgetCap('1,000', 'en')).toBe(1000)
        expect(parseAssistantBudgetCap('١٬٥٠٠', 'ar')).toBe(1500)
        expect(parseAssistantBudgetCap('0', 'en')).toBeUndefined()
        expect(parseAssistantBudgetCap('2.5', 'en')).toBeUndefined()
        expect(parseAssistantBudgetCap('abc', 'en')).toBeUndefined()

        expect(
            assistantBudgetsInputFromCaps(
                {
                    monthlyInstallationTokenCap: '',
                    monthlyUserTokenCap: '5000',
                    perRunTokenCap: '250',
                    monthlyImageGenerationCap: '',
                },
                'en'
            )
        ).toEqual({
            monthlyInstallationTokenCap: null,
            monthlyUserTokenCap: 5000,
            perRunTokenCap: 250,
            monthlyImageGenerationCap: null,
        })
        expect(
            assistantBudgetsInputFromCaps(
                {
                    monthlyInstallationTokenCap: '100',
                    monthlyUserTokenCap: '0',
                    perRunTokenCap: '',
                    monthlyImageGenerationCap: '',
                },
                'en'
            )
        ).toBeUndefined()
    })

    test('orders usage rows by total tokens, then calls, then person id', () => {
        const sorted = sortAssistantUsagePeople([
            {
                userId: 'b',
                name: 'Ben',
                inputTokens: 10,
                outputTokens: 10,
                totalTokens: 20,
                events: 2,
            },
            {
                userId: 'a',
                name: 'Ada',
                inputTokens: 10,
                outputTokens: 10,
                totalTokens: 20,
                events: 2,
            },
            {
                userId: 'c',
                name: null,
                inputTokens: 50,
                outputTokens: 50,
                totalTokens: 100,
                events: 1,
            },
        ])
        expect(sorted.map(row => row.userId)).toEqual(['c', 'a', 'b'])
        expect(assistantUsagePersonName(sorted[0]!, 'Former participant')).toBe(
            'Former participant'
        )
        expect(assistantUsagePersonName(sorted[1]!, 'Former participant')).toBe('Ada')
        expect(assistantUsagePersonName({ name: '  ' }, 'Former participant')).toBe(
            'Former participant'
        )
    })
})

describe('transcription settings form helpers', () => {
    const saved = {
        enabled: true,
        provider: 'openai-compatible' as const,
        baseUrl: 'http://speaches:8000/v1',
        model: 'whisper-1',
        maxSeconds: 120,
        language: 'fr',
        vocabulary: 'Postdot',
        hasApiKey: true,
        source: 'database' as const,
    }

    test('keeps a stored key only for the same provider and server origin', () => {
        const form = transcriptionFormStart(saved)
        expect(transcriptionKeepsKey(form, saved)).toBe(true)
        expect(transcriptionKeepsKey({ ...form, baseUrl: 'http://speaches:8000/v2' }, saved)).toBe(
            true
        )
        expect(transcriptionKeepsKey({ ...form, baseUrl: 'http://other:8000/v1' }, saved)).toBe(
            false
        )
        expect(transcriptionKeepsKey({ ...form, provider: 'openai' }, saved)).toBe(false)
        expect(transcriptionKeepsKey({ ...form, apiKey: null }, saved)).toBe(false)
    })

    test('validates recording seconds range and omits untouched apiKey', () => {
        expect(parseTranscriptionMaxSeconds('10')).toBe(10)
        expect(parseTranscriptionMaxSeconds('600')).toBe(600)
        expect(parseTranscriptionMaxSeconds('9')).toBeUndefined()
        expect(parseTranscriptionMaxSeconds('601')).toBeUndefined()

        const form = transcriptionFormStart(saved)
        const payload = transcriptionPayload({ ...form, maxSeconds: '999' }, saved.maxSeconds)
        expect(payload.maxSeconds).toBe(120)
        expect('apiKey' in payload).toBe(false)

        const cleared = transcriptionPayload({ ...form, apiKey: null }, saved.maxSeconds)
        expect(cleared.apiKey).toBeNull()
        expect(transcriptionFormDirty(form, saved)).toBe(false)
        expect(transcriptionFormDirty({ ...form, model: 'whisper-2' }, saved)).toBe(true)
        expect(transcriptionFormDirty({ ...form, apiKey: null }, saved)).toBe(true)
    })

    test('queries live models only when credentials or server URL are present', () => {
        expect(
            transcriptionCanQueryModels({
                provider: 'openai-compatible',
                baseUrl: 'http://speaches:8000/v1',
                apiKey: undefined,
                keyKept: false,
            })
        ).toBe(true)
        expect(
            transcriptionCanQueryModels({
                provider: 'openai-compatible',
                baseUrl: 'not-a-url',
                apiKey: undefined,
                keyKept: false,
            })
        ).toBe(false)
        expect(
            transcriptionCanQueryModels({
                provider: 'groq',
                baseUrl: '',
                apiKey: undefined,
                keyKept: false,
            })
        ).toBe(false)
        expect(
            transcriptionCanQueryModels({
                provider: 'groq',
                baseUrl: '',
                apiKey: undefined,
                keyKept: true,
            })
        ).toBe(true)
    })
})

describe('web search settings form helpers', () => {
    const saved = {
        provider: 'tinyfish' as const,
        searxngUrl: '',
        searchesPerDay: 100,
        pageReadsPerDay: 300,
        hasApiKey: true,
        ready: true,
        source: 'database' as const,
    }

    test('keeps key until removed and checks test readiness per provider', () => {
        const form = webSearchFormStart(saved)
        expect(webSearchKeepsKey(form, saved)).toBe(true)
        expect(webSearchCanTest(form, true)).toBe(true)
        expect(webSearchCanTest({ ...form, apiKey: null }, false)).toBe(false)
        expect(webSearchCanTest({ ...form, provider: 'searxng', searxngUrl: '' }, true)).toBe(false)
        expect(
            webSearchCanTest(
                { ...form, provider: 'searxng', searxngUrl: 'http://searxng:8080' },
                false
            )
        ).toBe(true)
    })

    test('validates daily budgets and falls back to saved values when building a test payload', () => {
        expect(parseWebSearchBudget('1')).toBe(1)
        expect(parseWebSearchBudget('10000')).toBe(10_000)
        expect(parseWebSearchBudget('0')).toBeUndefined()
        expect(parseWebSearchBudget('10001')).toBeUndefined()

        const form = webSearchFormStart(saved)
        const payload = webSearchPayload({ ...form, searchesPerDay: '0' }, saved)
        expect(payload.searchesPerDay).toBe(100)
        expect(payload.pageReadsPerDay).toBe(300)
        expect('apiKey' in payload).toBe(false)
        expect(webSearchFormDirty(form, saved)).toBe(false)
        expect(webSearchFormDirty({ ...form, searchesPerDay: '200' }, saved)).toBe(true)
        expect(webSearchFormDirty({ ...form, apiKey: null }, saved)).toBe(true)
    })
})

describe('memory and guideline limit parsing', () => {
    test('checks installation memory limit bounds', () => {
        const ok = parseAssistantMemoryLimits(
            {
                maxEntriesAllProjects: '20',
                maxEntriesPerProject: '5',
                maxCharactersAllProjects: '1,600',
                maxCharactersPerProject: '4,000',
            },
            'en'
        )
        expect(assistantMemoryLimitsFromParsed(ok)).toEqual({
            maxEntriesAllProjects: 20,
            maxEntriesPerProject: 5,
            maxCharactersAllProjects: 1600,
            maxCharactersPerProject: 4000,
        })

        const bad = parseAssistantMemoryLimits(
            {
                maxEntriesAllProjects: '4',
                maxEntriesPerProject: '20',
                maxCharactersAllProjects: '1600',
                maxCharactersPerProject: '1600',
            },
            'en'
        )
        expect(bad.maxEntriesAllProjects).toBeUndefined()
        expect(assistantMemoryLimitsFromParsed(bad)).toBeUndefined()
    })

    test('checks project guideline limit bounds', () => {
        expect(
            parseProjectGuidelineLimits({ maxEntries: '30', maxCharacters: '2,400' }, 'en')
        ).toEqual({ maxEntries: 30, maxCharacters: 2400 })
        expect(
            parseProjectGuidelineLimits({ maxEntries: '4', maxCharacters: '5000' }, 'en')
        ).toEqual({ maxEntries: undefined, maxCharacters: undefined })
    })
})

describe('personal memory grouping, guidance and export', () => {
    test('places all-projects entries ahead of project-specific ones', () => {
        const groups = groupAssistantMemoriesByScope([
            { id: '1', projectId: 'p1' },
            { id: '2', projectId: null },
            { id: '3', projectId: 'p1' },
        ])
        expect(groups.map(([key, items]) => [key, items.map(item => item.id)])).toEqual([
            [assistantMemoryAllProjectsScope, ['2']],
            ['p1', ['1', '3']],
        ])
    })

    test('formats plain-text export by scope with channels and expiry', () => {
        const text = formatAssistantMemoryExport(
            [
                {
                    projectId: 'p1',
                    projectName: 'Acme',
                    topic: 'tone',
                    statement: 'Keep posts short.',
                    channels: [{ name: 'Bluesky' }],
                    expiresAt: 2000,
                },
                {
                    projectId: null,
                    projectName: null,
                    topic: 'language',
                    statement: 'Write in French.',
                    channels: null,
                    expiresAt: null,
                },
            ],
            {
                title: 'Assistant memory',
                downloaded: date => `Downloaded on ${date}`,
                scopeAll: 'All my projects',
                scopeProject: project => `Only in ${project}`,
                topicLabel: topic => topic,
                until: date => `Until ${date}`,
                formatDate: value => `D${value}`,
                now: 1000,
            }
        )
        expect(text).toBe(
            [
                'Assistant memory',
                'Downloaded on D1000',
                '',
                'All my projects',
                '- Write in French. (language)',
                '',
                'Only in Acme',
                '- Keep posts short. (tone, Bluesky, Until D2000)',
                '',
            ].join('\n')
        )
    })

    test('computes switch guidance for admins and members', () => {
        expect(memoryInstallationGuidance({ installationOff: false, isInstanceAdmin: false })).toBe(
            'description'
        )
        expect(memoryInstallationGuidance({ installationOff: true, isInstanceAdmin: true })).toBe(
            'installation-admin-link'
        )
        expect(memoryInstallationGuidance({ installationOff: true, isInstanceAdmin: false })).toBe(
            'installation-short'
        )
    })
})
