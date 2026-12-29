import { expect, test } from 'bun:test'

import { mergeInboxPages } from './inbox'

test('overlapping inbox pages show one copy per publication with the latest reply state', () => {
    const first = { publicationId: 'post-a', id: '2', replied: false }
    const last = { publicationId: 'post-a', id: '1', replied: false }
    const updated = { ...last, replied: true }
    const other = { ...last, publicationId: 'post-b' }

    expect(mergeInboxPages([{ comments: [first, last] }, { comments: [updated, other] }])).toEqual([
        first,
        updated,
        other,
    ])
})
