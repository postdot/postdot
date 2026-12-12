import { describe, expect, it } from 'bun:test'

import type { OnboardingChecklist } from './api'
import {
    canUseFirstRunChecklist,
    isChecklistVisible,
    nextChecklistStep,
    onboardingChecklistQueryKey,
    resolveChecklistTargetProjectId,
    shouldShowAgentConnectPill,
} from './first-run-checklist'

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

    it('lets viewers inside a project neither use nor reopen the guide', () => {
        expect(canUseFirstRunChecklist({ projectId: 'p1', projectRole: 'viewer' })).toBe(false)
        expect(canUseFirstRunChecklist({ projectId: 'p1', projectRole: 'editor' })).toBe(true)
        expect(canUseFirstRunChecklist({ projectId: 'p1', projectRole: 'owner' })).toBe(true)
        expect(canUseFirstRunChecklist({ projectId: null, projectRole: null })).toBe(true)
        expect(canUseFirstRunChecklist({ projectId: null, projectRole: 'viewer' })).toBe(true)
    })

    it('keys checklist cache entries by workspace under one prefix', () => {
        expect(onboardingChecklistQueryKey('ws-1')).toEqual(['onboarding-checklist', 'ws-1'])
        expect(onboardingChecklistQueryKey(null)).toEqual(['onboarding-checklist', null])
        // Dismissal is per user server-side, so prefix invalidation must
        // reach every workspace entry from this key shape.
        expect(onboardingChecklistQueryKey('ws-1')[0]).toBe('onboarding-checklist')
    })

    it('acts only in the selected project of the current workspace', () => {
        const workspaceProjectIds = ['mine-1', 'mine-2']
        expect(
            resolveChecklistTargetProjectId({
                workspaceProjectIds,
                selectedProjectId: 'mine-2',
            })
        ).toBe('mine-2')
        // No project selected: the caller must ask, never guess another one.
        expect(
            resolveChecklistTargetProjectId({ workspaceProjectIds, selectedProjectId: null })
        ).toBeNull()
        // A project from another workspace is not a target here.
        expect(
            resolveChecklistTargetProjectId({
                workspaceProjectIds,
                selectedProjectId: 'theirs-1',
            })
        ).toBeNull()
        expect(
            resolveChecklistTargetProjectId({ workspaceProjectIds: [], selectedProjectId: 'x' })
        ).toBeNull()
    })

    it('shows only while neither dismissed nor complete', () => {
        expect(isChecklistVisible(state({}))).toBe(true)
        expect(isChecklistVisible(state({ steps: { project: true } }))).toBe(true)
        expect(isChecklistVisible(state({ dismissed: true, dismissedAt: 42 }))).toBe(false)
        expect(isChecklistVisible(state({ complete: true }))).toBe(false)
    })
})

describe('sidebar agent pill visibility', () => {
    const pill = (overrides: {
        readonly pillDismissed?: boolean | null
        readonly checklist?: OnboardingChecklist | undefined
        readonly checklistUnavailable?: boolean
    }) =>
        shouldShowAgentConnectPill({
            pillDismissed: overrides.pillDismissed === undefined ? false : overrides.pillDismissed,
            checklist:
                'checklist' in overrides
                    ? overrides.checklist
                    : state({ dismissed: true, dismissedAt: 42 }),
            checklistUnavailable: overrides.checklistUnavailable ?? false,
        })

    it('hides while the checklist is visible, whose row carries the same action', () => {
        expect(pill({ checklist: state({}) })).toBe(false)
        expect(pill({ checklist: state({ steps: { project: true, channel: true } }) })).toBe(false)
    })

    it('shows again once the checklist is dismissed or complete', () => {
        expect(pill({ checklist: state({ dismissed: true, dismissedAt: 42 }) })).toBe(true)
        expect(pill({ checklist: state({ complete: true }) })).toBe(true)
    })

    it('stays hidden after an agent connects, whatever the checklist state', () => {
        expect(pill({ pillDismissed: true, checklist: state({ dismissed: true }) })).toBe(false)
        expect(pill({ pillDismissed: true, checklist: state({ complete: true }) })).toBe(false)
        expect(pill({ pillDismissed: true, checklist: state({}) })).toBe(false)
    })

    it('waits for both answers instead of flashing the duplicate entry point', () => {
        expect(pill({ pillDismissed: null })).toBe(false)
        expect(pill({ checklist: undefined })).toBe(false)
    })

    it('shows when the checklist state cannot be loaded', () => {
        expect(pill({ checklist: undefined, checklistUnavailable: true })).toBe(true)
    })
})
