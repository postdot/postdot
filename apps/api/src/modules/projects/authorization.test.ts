import { describe, expect, it } from 'bun:test'

import type { AccessStore } from '@postdot/db'

import {
    canAccessProjectRole,
    canReadProject,
    capabilitiesWithinProjectRoles,
} from './authorization'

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

describe('scoped API keys', () => {
    it('a key limited to other projects cannot read even with a live grant', async () => {
        const read = (apiKeyProjectIds: readonly string[] | null | undefined) =>
            canReadProject({
                access,
                projectId: 'project-editor',
                userId: 'user-1',
                apiKeyProjectIds,
            })
        expect(await read(['project-owner'])).toBe(false)
        expect(await read(['project-editor'])).toBe(true)
        expect(await read(null)).toBe(true)
        expect(await read(undefined)).toBe(true)
    })

    it('a scoped-out key cannot pass the editor check a collect route requires', async () => {
        expect(
            await canAccessProjectRole({
                access,
                apiKeyProjectIds: ['project-owner'],
                minimumRole: 'editor',
                projectId: 'project-editor',
                userId: 'user-1',
            })
        ).toBe(false)
    })
})
