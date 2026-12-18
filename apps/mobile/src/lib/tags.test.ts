import { describe, expect, it } from 'bun:test'

import type { ProjectTag } from '@postdot/client'

import { changeSharedPublicationTags, sharedPublicationTags, tagNamesFor } from './tags'

const catalog: readonly ProjectTag[] = [
    { id: 'tag-1', name: 'Newsletter', archivedAt: null },
    { id: 'tag-2', name: 'Announcement', archivedAt: null },
    { id: 'tag-3', name: 'Old', archivedAt: 1000 },
]

describe('tagNamesFor', () => {
    it('names ids in catalog order and skips unknown ids', () => {
        expect(tagNamesFor(['tag-2', 'missing', 'tag-1'], catalog)).toEqual([
            'Newsletter',
            'Announcement',
        ])
        expect(tagNamesFor([], catalog)).toEqual([])
    })
})

describe('sharedPublicationTags', () => {
    it('intersects the per-publication lists', () => {
        expect(sharedPublicationTags([['a', 'b'], ['b', 'c'], ['b']])).toEqual(['b'])
        expect(sharedPublicationTags([])).toEqual([])
    })
})

describe('changeSharedPublicationTags', () => {
    it('applies the shared change and keeps channel-owned tags', () => {
        expect(changeSharedPublicationTags(['a', 'own'], ['a'], ['b'])).toEqual(['own', 'b'])
        expect(changeSharedPublicationTags(['a'], ['a'], ['a', 'b'])).toEqual(['a', 'b'])
        expect(changeSharedPublicationTags(['a'], ['a'], [])).toEqual([])
    })
})
