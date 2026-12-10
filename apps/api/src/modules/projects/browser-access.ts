import {
    defaultProjectBrowserAccessLevel,
    projectBrowserRequiredRole,
    type ProjectBrowserAccessLevel,
} from '@postdot/core'
import type { AccessStore, ProjectBrowserAccessStore } from '@postdot/db'

/**
 * The role a project browser request needs (SPEC-022 PR 5).
 *
 * One installation setting decides whether editors or only owners may open a
 * project's browser. Every browser surface asks this gate, so the Studio panel,
 * the stream socket, the HTTP routes, MCP, the CLI and the Assistant's own tools
 * cannot drift apart. Without a settings store the decided default applies, so
 * a minimal test app keeps the editor behaviour it already had.
 */
export interface ProjectBrowserAccessGate {
    level(): Promise<ProjectBrowserAccessLevel>
    requiredRole(): Promise<'editor' | 'owner'>
    canAccess(projectId: string, userId: string): Promise<boolean>
    /**
     * Signing out destroys a shared credential, so it stays owner-only whatever
     * the setting says: the setting can narrow the panel, never widen this.
     */
    canManage(projectId: string, userId: string): Promise<boolean>
}

export function createProjectBrowserAccessGate(input: {
    readonly access: Pick<AccessStore, 'canAccessProject'>
    readonly settings?: Pick<ProjectBrowserAccessStore, 'read'> | undefined
}): ProjectBrowserAccessGate {
    async function level(): Promise<ProjectBrowserAccessLevel> {
        if (input.settings === undefined) return defaultProjectBrowserAccessLevel
        return input.settings.read()
    }

    return {
        level,
        requiredRole: async () => projectBrowserRequiredRole(await level()),
        canAccess: async (projectId, userId) =>
            input.access.canAccessProject(
                projectId,
                userId,
                projectBrowserRequiredRole(await level())
            ),
        canManage: async (projectId, userId) =>
            input.access.canAccessProject(projectId, userId, 'owner'),
    }
}
