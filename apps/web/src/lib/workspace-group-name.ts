import type { WorkspaceTeam } from '@/lib/api'
import * as m from '@/paraglide/messages.js'
import type { Locale } from '@/paraglide/runtime.js'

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
 * Whether a rename submission merely repeats the localized seed label the
 * edit field was seeded with. Saving that would store one locale's word as
 * the custom name and stop the seed translating everywhere else, so the
 * rename is a no-op instead (settings-22).
 */
export function isUnchangedSeedName(
    workspaceId: string,
    team: Pick<WorkspaceTeam, 'id' | 'isDefault' | 'name'>,
    submitted: string,
    locale?: Locale
): boolean {
    return team.name !== submitted && workspaceGroupName(workspaceId, team, locale) === submitted
}
