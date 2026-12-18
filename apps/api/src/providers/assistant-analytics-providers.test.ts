import { describe, expect, test } from 'bun:test'

import { assistantHistoryProvider } from '@postdot/core'
import { Check } from 'typebox/value'

import { assistantAnalyticsProviders, providerAnalyticsIds } from './operation-registry'

describe('assistant analytics providers', () => {
    test('the assistant charts every provider whose analytics Postdot collects', () => {
        const charts: string[] = [...assistantAnalyticsProviders].sort()
        expect(charts).toEqual([...providerAnalyticsIds].sort())
    })

    test('the block schema accepts exactly the same providers', () => {
        for (const provider of providerAnalyticsIds) {
            expect(Check(assistantHistoryProvider, provider)).toBe(true)
        }
        for (const provider of ['threads', 'youtube', 'ghost', 'custom']) {
            expect(providerAnalyticsIds.has(provider)).toBe(false)
            expect(Check(assistantHistoryProvider, provider)).toBe(false)
        }
    })
})
