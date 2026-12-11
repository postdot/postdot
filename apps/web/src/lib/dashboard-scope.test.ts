import { describe, expect, test } from 'bun:test'

import { resolveDashboardRootProjectId, resolveDashboardScope } from './dashboard-scope'

const projects = [
    { id: 'a', workspaceId: 'one' },
    { id: 'b', workspaceId: 'two' },
]
const workspaces = [
    { id: 'one', isDefault: true },
    { id: 'two', isDefault: false },
]

describe('dashboard scope restoration', () => {
    test('restores the selected project and workspace from an optional-context link', () => {
        expect(
            resolveDashboardScope({
                projects,
                workspaces,
                remembered: { workspaceId: 'two', projectId: 'b' },
            })
        ).toEqual({ workspaceId: 'two', projectId: 'b' })
    })
    test('an explicit project overrides a remembered workspace', () => {
        expect(
            resolveDashboardScope({
                projects,
                workspaces,
                projectId: 'a',
                remembered: { workspaceId: 'two', projectId: 'b' },
            })
        ).toEqual({ workspaceId: 'one', projectId: 'a' })
    })
    test('an explicit directory or different workspace does not resurrect a project', () => {
        const remembered = { workspaceId: 'two', projectId: 'b' }
        expect(
            resolveDashboardScope({ projects, workspaces, remembered, projectId: 'none' })
        ).toEqual({ workspaceId: 'two', projectId: null })
        expect(
            resolveDashboardScope({ projects, workspaces, remembered, workspaceId: 'one' })
        ).toEqual({ workspaceId: 'one', projectId: null })
    })
    test('a bare landing restores the last selected project in a fresh tab', () => {
        const remembered = { workspaceId: 'one', projectId: 'a' }
        const scope = resolveDashboardScope({ projects, workspaces, remembered })
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: true,
                remembered,
                resolvedProjectId: scope.projectId,
                workspaceProjectId: 'a',
                workspaceProjectCount: 3,
            })
        ).toBe('a')
    })
    test('an explicit project wins over the remembered one at the root', () => {
        const remembered = { workspaceId: 'two', projectId: 'b' }
        const scope = resolveDashboardScope({
            projects,
            workspaces,
            remembered,
            projectId: 'a',
        })
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: true,
                searchProjectId: 'a',
                remembered,
                resolvedProjectId: scope.projectId,
                workspaceProjectId: 'a',
                workspaceProjectCount: 3,
            })
        ).toBe('a')
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: true,
                searchProjectId: 'none',
                remembered,
                resolvedProjectId: null,
                workspaceProjectId: 'b',
                workspaceProjectCount: 3,
            })
        ).toBeNull()
    })
    test('the picker shows only when no valid last project remains', () => {
        // Never selected one.
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: true,
                resolvedProjectId: null,
                workspaceProjectId: 'a',
                workspaceProjectCount: 3,
            })
        ).toBeNull()
        // The remembered project was deleted or archived, so resolution drops it.
        const scope = resolveDashboardScope({
            projects,
            workspaces,
            remembered: { workspaceId: 'one', projectId: 'deleted' },
        })
        expect(scope.projectId).toBeNull()
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: true,
                remembered: { workspaceId: 'one', projectId: 'deleted' },
                resolvedProjectId: scope.projectId,
                workspaceProjectId: 'a',
                workspaceProjectCount: 3,
            })
        ).toBeNull()
    })
    test('a single-project workspace still lands on its only project', () => {
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: true,
                resolvedProjectId: null,
                workspaceProjectId: 'a',
                workspaceProjectCount: 1,
            })
        ).toBe('a')
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: false,
                remembered: { workspaceId: 'one', projectId: 'a' },
                resolvedProjectId: 'a',
                workspaceProjectId: 'a',
                workspaceProjectCount: 3,
            })
        ).toBeNull()
    })
    test('removed or inaccessible identities fall back to a current workspace', () => {
        expect(
            resolveDashboardScope({
                projects,
                workspaces,
                remembered: { workspaceId: 'removed', projectId: 'old' },
            })
        ).toEqual({ workspaceId: 'one', projectId: null })
        expect(
            resolveDashboardScope({
                projects: [],
                workspaces: [],
                remembered: { workspaceId: 'two', projectId: 'b' },
            })
        ).toEqual({ workspaceId: null, projectId: null })
    })
})
