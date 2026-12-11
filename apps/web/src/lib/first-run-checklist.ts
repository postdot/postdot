import type { OnboardingChecklist, OnboardingChecklistSteps, ProjectMemberRole } from '@/lib/api'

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

/**
 * The project a checklist step may act in: the project visible in the
 * current context, looked up among the current workspace's projects.
 * Returns null when no project is selected in this workspace, so the
 * caller asks which project instead of falling back to some other
 * workspace's first project.
 */
export function resolveChecklistTargetProjectId(args: {
    readonly workspaceProjectIds: readonly string[]
    readonly selectedProjectId: string | null
}): string | null {
    if (args.selectedProjectId === null) return null
    return args.workspaceProjectIds.includes(args.selectedProjectId) ? args.selectedProjectId : null
}

/**
 * Whether this person may use the guide in the current context: the
 * launcher, its popover actions, and both reopen entries (account menu
 * and command palette) share this one condition. Viewers inside a
 * project get none of them, since every step action writes.
 */
export function canUseFirstRunChecklist(args: {
    readonly projectId: string | null
    readonly projectRole: ProjectMemberRole | null
}): boolean {
    return args.projectId === null || args.projectRole === 'owner' || args.projectRole === 'editor'
}

/** Cache key for one workspace's checklist state. */
export function onboardingChecklistQueryKey(workspaceId: string | null) {
    return ['onboarding-checklist', workspaceId] as const
}

/** The checklist shows only while it can still guide: not dismissed and not complete. */
export function isChecklistVisible(state: OnboardingChecklist): boolean {
    return !state.dismissed && !state.complete
}

/**
 * Whether the sidebar "Connect agent" pill may show. While the checklist is
 * visible its own Connect agent row is the one entry point, so the pill
 * stands down; it returns once the checklist is dismissed or complete. The
 * pill's own permanent dismissal (after an agent connects) always wins.
 * While the checklist state is still loading the pill stays hidden so the
 * two entry points never flash together; when the checklist cannot be
 * loaded the pill shows, since nothing duplicates it then.
 */
export function shouldShowAgentConnectPill(args: {
    readonly pillDismissed: boolean | null
    readonly checklist: OnboardingChecklist | undefined
    readonly checklistUnavailable: boolean
}): boolean {
    if (args.pillDismissed !== false) return false
    if (args.checklistUnavailable) return true
    if (args.checklist === undefined) return false
    return !isChecklistVisible(args.checklist)
}
