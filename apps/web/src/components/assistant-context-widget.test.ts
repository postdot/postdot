import { describe, expect, test } from 'bun:test'

import { computeContextUsageMetrics } from './assistant-context-widget'

describe('computeContextUsageMetrics', () => {
    test('returns null ratio and percent when context window or tokens are unknown', () => {
        expect(
            computeContextUsageMetrics({
                input: 400,
                output: 120,
                total: 520,
                contextTokens: null,
                contextWindow: 128_000,
                compactedAt: null,
            })
        ).toEqual({ ratio: null, percent: null, tone: 'normal' })

        expect(
            computeContextUsageMetrics({
                input: 400,
                output: 120,
                total: 520,
                contextTokens: 520,
                contextWindow: null,
                compactedAt: null,
            })
        ).toEqual({ ratio: null, percent: null, tone: 'normal' })
    })

    test('computes clamped percentage and semantic tone thresholds', () => {
        expect(
            computeContextUsageMetrics({
                input: 900,
                output: 20,
                total: 920,
                contextTokens: 920,
                contextWindow: 4096,
                compactedAt: null,
            })
        ).toEqual({ ratio: 920 / 4096, percent: 22, tone: 'normal' })

        expect(
            computeContextUsageMetrics({
                input: 76_000,
                output: 4_000,
                total: 80_000,
                contextTokens: 80_000,
                contextWindow: 100_000,
                compactedAt: null,
            })
        ).toEqual({ ratio: 0.8, percent: 80, tone: 'attention' })

        expect(
            computeContextUsageMetrics({
                input: 110_000,
                output: 5_000,
                total: 115_000,
                contextTokens: 115_000,
                contextWindow: 100_000,
                compactedAt: null,
            })
        ).toEqual({ ratio: 1, percent: 100, tone: 'critical' })
    })
})
