import { describe, expect, it } from 'bun:test'

import type { AccessStore } from '@postdot/db'

import { capabilitiesWithinProjectRoles } from './authorization'

const roles: Record<string, 'viewer' | 'editor' | 'owner'> = {
    'project-viewer': 'viewer',
    'project-editor': 'editor',
    'project-owner': 'owner',
}

const access = {
    canAccessProject: async (
        projectId: string,
        _userId: string,
        minimumRole?: 'viewer' | 'editor' | 'owner'
    ) => {
        const role = roles[projectId]
        if (role === undefined) return false
        if (minimumRole === 'editor') return role === 'editor' || role === 'owner'
        if (minimumRole === 'owner') return role === 'owner'
        return true
    },
} as unknown as AccessStore

const check = (projectIds: string[], capabilities: string[]) =>
    capabilitiesWithinProjectRoles({
        access,
        userId: 'user-1',
        projectIds,
        capabilities,
    })

describe('capabilitiesWithinProjectRoles', () => {
    it('lets a viewer grant reading only', async () => {
        expect(await check(['project-viewer'], ['project:read'])).toBe(true)
        expect(await check(['project-viewer'], ['publication:manage'])).toBe(false)
        expect(await check(['project-viewer'], ['publication:dispatch'])).toBe(false)
    })

    it('lets an editor or owner grant publishing', async () => {
        expect(await check(['project-editor'], ['project:read', 'publication:dispatch'])).toBe(true)
        expect(await check(['project-owner'], ['publication:manage'])).toBe(true)
    })

    it('requires the role on every selected project', async () => {
        expect(await check(['project-editor', 'project-viewer'], ['publication:manage'])).toBe(
            false
        )
        expect(await check(['project-editor', 'project-owner'], ['publication:manage'])).toBe(true)
    })
})
