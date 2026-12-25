import { describe, expect, it } from 'bun:test'

import { shortValue, submenuAt } from './menu-path'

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

it('leaves room for the label beside a long value', () => {
    expect(shortValue('2 projects')).toBe('2 projects')
    expect(shortValue('Field Notes on Bluesky')).toBe('Field Notes on…')
})
