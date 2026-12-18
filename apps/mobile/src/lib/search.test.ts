import { describe, expect, it } from 'bun:test'

import {
    publicationForPost,
    searchKindLabelKey,
    searchQueryReady,
    searchResultProjectId,
    type SearchResultItem,
} from './search'

function result(
    kind: SearchResultItem['kind'],
    overrides: Partial<SearchResultItem> = {}
): SearchResultItem {
    return {
        kind,
        id: `${kind}-1`,
        projectId: 'project-1',
        projectName: 'Field notes',
        title: 'Launch',
        description: '',
        ...overrides,
    }
}

describe('searchQueryReady', () => {
    it('waits for two trimmed characters like the server', () => {
        expect(searchQueryReady('a')).toBe(false)
        expect(searchQueryReady('  a ')).toBe(false)
        expect(searchQueryReady('ab')).toBe(true)
        expect(searchQueryReady(' launch ')).toBe(true)
    })
})

describe('searchKindLabelKey', () => {
    it('names every kind with an existing catalog label', () => {
        expect(searchKindLabelKey(result('post'))).toBe('search_kind_post')
        expect(searchKindLabelKey(result('channel'))).toBe('search_kind_channel')
        expect(searchKindLabelKey(result('project'))).toBe('project_label')
        expect(searchKindLabelKey(result('media'))).toBe('media_label')
        expect(searchKindLabelKey(result('publication'))).toBe('inbox_publication')
    })
})

describe('searchResultProjectId', () => {
    it('reads a project result as its own project', () => {
        expect(searchResultProjectId(result('project', { id: 'project-9' }))).toBe('project-9')
        expect(searchResultProjectId(result('post'))).toBe('project-1')
    })
})

describe('publicationForPost', () => {
    it('finds the first publication carrying the post', () => {
        const publications = [
            { id: 'pub-1', postId: 'post-1' },
            { id: 'pub-2', postId: 'post-2' },
            { id: 'pub-3', postId: 'post-2' },
        ]
        expect(publicationForPost(publications, 'post-2')).toBe('pub-2')
        expect(publicationForPost(publications, 'post-9')).toBeNull()
    })
})
