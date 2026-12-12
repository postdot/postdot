import { beforeAll, describe, expect, test } from 'bun:test'

import en from '../../messages/en.json'
import fr from '../../messages/fr.json'
import { loadLocale } from './i18n-store'
import { isUnchangedGroupName, workspaceGroupName } from './workspace-group-name'

// French messages load on demand (ISSUE-193); load them so the result does not depend on test order.
beforeAll(async () => {
    await loadLocale('fr')
})

describe('workspace group display names', () => {
    test.each([
        ['administrators', 'Administrators', fr.access_workspace_group_administrators],
        ['editors', 'Editors', fr.access_workspace_group_editors],
        ['reviewers', 'Reviewers', fr.access_workspace_group_reviewers],
        ['viewers', 'Viewers', fr.access_workspace_group_viewers],
    ])('translates the seeded %s group', (seed, name, translated) => {
        const team = { id: `postdot-workspace-team:workspace:${seed}`, isDefault: true, name }
        expect(workspaceGroupName('workspace', team, 'fr')).toBe(translated)
        expect(workspaceGroupName('workspace', team, 'en')).toBe(name)
    })

    test('preserves custom group names even when they match a seeded name', () => {
        expect(
            workspaceGroupName(
                'workspace',
                {
                    id: 'custom-group',
                    isDefault: false,
                    name: 'Editors',
                },
                'fr'
            )
        ).toBe('Editors')
    })

    test('an unchanged name, raw or in any locale label, is a no-op rename', () => {
        const team = {
            id: 'postdot-workspace-team:workspace:editors',
            isDefault: true,
            name: 'Editors',
        }
        // The stored seed name and every locale's label count as unchanged.
        expect(isUnchangedGroupName('workspace', team, 'Editors')).toBe(true)
        expect(isUnchangedGroupName('workspace', team, fr.access_workspace_group_editors)).toBe(
            true
        )
        expect(isUnchangedGroupName('workspace', team, en.access_workspace_group_editors)).toBe(
            true
        )
        // A real rename is not unchanged, and a custom group only matches its stored name.
        expect(isUnchangedGroupName('workspace', team, 'Proofreaders')).toBe(false)
        const custom = { id: 'team-1', isDefault: false, name: 'Proofreaders' }
        expect(isUnchangedGroupName('workspace', custom, 'Proofreaders')).toBe(true)
        expect(isUnchangedGroupName('workspace', custom, fr.access_workspace_group_editors)).toBe(
            false
        )
    })

    test('preserves names changed on a seeded group', () => {
        expect(
            workspaceGroupName(
                'workspace',
                {
                    id: 'postdot-workspace-team:workspace:editors',
                    isDefault: true,
                    name: 'Reviewers',
                },
                'fr'
            )
        ).toBe('Reviewers')
    })
})
