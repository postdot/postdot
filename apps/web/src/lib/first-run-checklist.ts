import type { OnboardingChecklist, OnboardingChecklistSteps } from '@/lib/api'

export type FirstRunChecklistStepId = keyof OnboardingChecklistSteps

/** The first-run steps in the order a new user meets them. */
export const firstRunChecklistStepIds: readonly FirstRunChecklistStepId[] = [
    'project',
    'channel',
    'draft',
    'scheduled',
    'agent',
]

/** The first step still waiting on the user, or null when every step is done. */
export function nextChecklistStep(steps: OnboardingChecklistSteps): FirstRunChecklistStepId | null {
    return firstRunChecklistStepIds.find(id => !steps[id]) ?? null
}

/** The checklist shows only while it can still guide: not dismissed and not complete. */
export function isChecklistVisible(state: OnboardingChecklist): boolean {
    return !state.dismissed && !state.complete
}
