import { beforeAll, describe, expect, test } from 'bun:test'

import fr from '../../messages/fr.json'
import { loadLocale } from './i18n-store'
import { workspaceGroupName } from './workspace-group-name'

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
