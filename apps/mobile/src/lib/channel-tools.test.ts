import { expect, it } from 'bun:test'

import { setOptions } from './channel-tools'

it('keeps a channel that left the project in the set until somebody takes it off', () => {
    expect(setOptions([{ id: 'a', name: 'Blog' }], ['gone', 'a'])).toEqual([
        { id: 'a', name: 'Blog' },
        { id: 'gone', name: null },
    ])
})
