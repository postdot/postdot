import type { WorkspaceTeam } from '@/lib/api'
import * as m from '@/paraglide/messages.js'
import { locales, type Locale } from '@/paraglide/runtime.js'

const seededNames = [
    ['Administrators', m.access_workspace_group_administrators],
    ['Editors', m.access_workspace_group_editors],
    ['Reviewers', m.access_workspace_group_reviewers],
    ['Viewers', m.access_workspace_group_viewers],
] as const

export function workspaceGroupName(
    workspaceId: string,
    team: Pick<WorkspaceTeam, 'id' | 'isDefault' | 'name'>,
    locale?: Locale
) {
    if (!team.isDefault) return team.name

    const seed = seededNames.find(
        ([name]) => team.id === `postdot-workspace-team:${workspaceId}:${name.toLowerCase()}`
    )
    // Seeded groups can be renamed. Translate only the original name for that seed.
    return seed && team.name === seed[0] ? seed[1]({}, { locale }) : team.name
}

/**
 * Whether a rename submission leaves the name unchanged, in every locale
 * consistently: the stored name itself, or any locale's label for a seeded
 * group (the edit field seeds the localized label). Saving the localized
 * label would store one locale's word as the custom name and stop the seed
 * translating everywhere else, so an unchanged submission is a no-op
 * instead of a rename (settings-22).
 */
export function isUnchangedGroupName(
    workspaceId: string,
    team: Pick<WorkspaceTeam, 'id' | 'isDefault' | 'name'>,
    submitted: string
): boolean {
    if (submitted === team.name) return true
    return locales.some(locale => workspaceGroupName(workspaceId, team, locale) === submitted)
}
