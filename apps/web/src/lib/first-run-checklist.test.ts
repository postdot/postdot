import { describe, expect, it } from 'bun:test'

import type { OnboardingChecklist } from './api'
import { isChecklistVisible, nextChecklistStep } from './first-run-checklist'

function state(overrides: {
    readonly steps?: Partial<OnboardingChecklist['steps']>
    readonly complete?: boolean
    readonly dismissed?: boolean
    readonly dismissedAt?: number | null
}): OnboardingChecklist {
    return {
        steps: {
            project: false,
            channel: false,
            draft: false,
            scheduled: false,
            agent: false,
            ...overrides.steps,
        },
        complete: overrides.complete ?? false,
        dismissed: overrides.dismissed ?? false,
        dismissedAt: overrides.dismissedAt ?? null,
    }
}

describe('first-run checklist derivation', () => {
    it('walks the steps in first-run order', () => {
        expect(nextChecklistStep(state({}).steps)).toBe('project')
        expect(nextChecklistStep(state({ steps: { project: true } }).steps)).toBe('channel')
        expect(nextChecklistStep(state({ steps: { project: true, channel: true } }).steps)).toBe(
            'draft'
        )
        expect(
            nextChecklistStep(state({ steps: { project: true, channel: true, draft: true } }).steps)
        ).toBe('scheduled')
        expect(
            nextChecklistStep(
                state({
                    steps: { project: true, channel: true, draft: true, scheduled: true },
                }).steps
            )
        ).toBe('agent')
        expect(
            nextChecklistStep(
                state({
                    steps: {
                        project: true,
                        channel: true,
                        draft: true,
                        scheduled: true,
                        agent: true,
                    },
                }).steps
            )
        ).toBeNull()
    })

    it('shows only while neither dismissed nor complete', () => {
        expect(isChecklistVisible(state({}))).toBe(true)
        expect(isChecklistVisible(state({ steps: { project: true } }))).toBe(true)
        expect(isChecklistVisible(state({ dismissed: true, dismissedAt: 42 }))).toBe(false)
        expect(isChecklistVisible(state({ complete: true }))).toBe(false)
    })
})
