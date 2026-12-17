import { describe, expect, test } from 'bun:test'

import {
    resolveDashboardRootProjectId,
    resolveDashboardScope,
    resolveDashboardScopeToRemember,
    resolveStaleRememberedScope,
} from './dashboard-scope'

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
    test('an explicit workspace-only link shows the home instead of the remembered project', () => {
        const remembered = { workspaceId: 'one', projectId: 'a' }
        const scope = resolveDashboardScope({
            projects,
            workspaces,
            remembered,
            workspaceId: 'one',
        })
        expect(scope.projectId).toBe('a')
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: true,
                searchWorkspaceId: 'one',
                remembered,
                resolvedProjectId: scope.projectId,
                workspaceProjectId: 'a',
                workspaceProjectCount: 3,
            })
        ).toBeNull()
        // The single-project shortcut still applies to such a link.
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: true,
                searchWorkspaceId: 'one',
                remembered,
                resolvedProjectId: scope.projectId,
                workspaceProjectId: 'a',
                workspaceProjectCount: 1,
            })
        ).toBe('a')
    })
    test('only an explicit selection is remembered, never a plain home visit', () => {
        expect(
            resolveDashboardScopeToRemember({
                scope: { workspaceId: 'one', projectId: 'a' },
                explicitNoProject: false,
            })
        ).toEqual({ workspaceId: 'one', projectId: 'a' })
        // Switching workspace on a settings page lands on `projectId=none`:
        // that explicit choice replaces the stale remembered project.
        expect(
            resolveDashboardScopeToRemember({
                scope: { workspaceId: 'two', projectId: null },
                explicitNoProject: true,
            })
        ).toEqual({ workspaceId: 'two', projectId: null })
        // A home or picker visit without the explicit choice keeps the
        // last selected project for the next bare landing.
        expect(
            resolveDashboardScopeToRemember({
                scope: { workspaceId: 'one', projectId: null },
                explicitNoProject: false,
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
    test('a stale remembered project is overwritten with the resolved scope', () => {
        // Deleted or archived: absent from the visible project list.
        expect(
            resolveStaleRememberedScope({
                remembered: { workspaceId: 'one', projectId: 'deleted' },
                projects,
                scope: { workspaceId: 'one', projectId: null },
            })
        ).toEqual({ workspaceId: 'one', projectId: null })
        // The resolved workspace wins even when it is not the remembered one.
        expect(
            resolveStaleRememberedScope({
                remembered: { workspaceId: 'removed', projectId: 'old' },
                projects,
                scope: { workspaceId: 'two', projectId: null },
            })
        ).toEqual({ workspaceId: 'two', projectId: null })
    })
    test('a remembered project that still exists is never cleared', () => {
        expect(
            resolveStaleRememberedScope({
                remembered: { workspaceId: 'one', projectId: 'a' },
                projects,
                scope: { workspaceId: 'one', projectId: 'a' },
            })
        ).toBeNull()
        // Visiting another workspace keeps the remembered project.
        expect(
            resolveStaleRememberedScope({
                remembered: { workspaceId: 'one', projectId: 'a' },
                projects,
                scope: { workspaceId: 'two', projectId: null },
            })
        ).toBeNull()
        expect(
            resolveStaleRememberedScope({
                remembered: { workspaceId: 'one', projectId: null },
                projects,
                scope: { workspaceId: 'one', projectId: null },
            })
        ).toBeNull()
        expect(
            resolveStaleRememberedScope({
                projects,
                scope: { workspaceId: 'one', projectId: null },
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
    test('an empty default workspace does not hide the projects of another workspace', () => {
        // The sign-in landing used to open the empty personal default and show a first-run
        // guide to someone who already had a project in another workspace.
        const scope = resolveDashboardScope({
            projects: [{ id: 'b', workspaceId: 'two' }],
            workspaces,
        })
        expect(scope).toEqual({ workspaceId: 'two', projectId: null })
        expect(
            resolveDashboardRootProjectId({
                isDashboardIndex: true,
                resolvedProjectId: scope.projectId,
                workspaceProjectId: 'b',
                workspaceProjectCount: 1,
            })
        ).toBe('b')
    })

    test('a default workspace that holds a project keeps the landing', () => {
        expect(
            resolveDashboardScope({
                projects: [
                    { id: 'a', workspaceId: 'one' },
                    { id: 'b', workspaceId: 'two' },
                ],
                workspaces,
            })
        ).toEqual({ workspaceId: 'one', projectId: null })
    })

    test('a brand-new account keeps the default workspace and its first-run guide', () => {
        expect(resolveDashboardScope({ projects: [], workspaces })).toEqual({
            workspaceId: 'one',
            projectId: null,
        })
    })
})
