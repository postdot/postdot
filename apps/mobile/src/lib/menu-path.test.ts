import { describe, expect, it } from 'bun:test'

import { submenuAt } from './menu-path'

const groups = [
    [{ id: 'rename', label: 'Rename' }],
    [
        {
            id: 'scope',
            label: 'Scope',
            items: [
                { id: 'channel', label: 'Channel', items: [{ id: 'blog', label: 'Blog' }] },
                { id: 'private', label: 'Private' },
            ],
        },
    ],
]

describe('a menu in a menu', () => {
    it('opens as deep as the menu goes', () => {
        expect(submenuAt(groups, [])).toBeUndefined()
        expect(submenuAt(groups, ['scope'])?.label).toBe('Scope')
        expect(submenuAt(groups, ['scope', 'channel'])?.label).toBe('Channel')
    })

    it('stays at the last submenu still there', () => {
        expect(submenuAt(groups, ['scope', 'gone'])?.label).toBe('Scope')
        expect(submenuAt(groups, ['gone', 'channel'])).toBeUndefined()
        expect(submenuAt(groups, ['rename'])).toBeUndefined()
    })
})
