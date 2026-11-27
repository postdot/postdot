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
