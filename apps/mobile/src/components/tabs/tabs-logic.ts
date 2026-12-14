import type { Project } from '@postdot/client'

/** Host part of a server address, for pills and rows that never wrap. */
export function serverHostLabel(serverUrl: string): string {
    return serverUrl.replace(/^https?:\/\//, '').replace(/\/$/, '')
}

export function currentProject(
    projects: readonly Project[],
    projectId: string | null
): Project | null {
    if (projectId === null) return null
    return projects.find(project => project.id === projectId) ?? null
}

/** Pending approvals badge text; undefined hides the badge. */
export function approvalBadgeText(count: number): string | undefined {
    if (count <= 0) return undefined
    return count > 99 ? '99+' : String(count)
}
