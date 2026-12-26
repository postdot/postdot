import { describe, expect, it } from 'bun:test'

import {
    groupSearchResults,
    publicationForPost,
    searchQueryReady,
    searchResultProjectId,
    summarizeGroupState,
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

describe('searchResultProjectId', () => {
    it('reads a project result as its own project', () => {
        expect(searchResultProjectId(result('project', { id: 'project-9' }))).toBe('project-9')
        expect(searchResultProjectId(result('post'))).toBe('project-1')
    })
})

describe('groupSearchResults', () => {
    const index = new Map([
        [
            'pub-1',
            {
                postId: 'post-1',
                state: 'scheduled',
                channelName: 'Field Notes on Mastodon',
                channelProfileId: 'mastodon',
            },
        ],
        [
            'pub-2',
            {
                postId: 'post-1',
                state: 'failed',
                channelName: 'Field Notes Dispatch',
                channelProfileId: 'telegram',
            },
        ],
        [
            'pub-3',
            {
                postId: 'post-2',
                state: 'draft',
                channelName: 'Field Notes on Bluesky',
                channelProfileId: 'bluesky',
            },
        ],
    ])

    it('merges a post with its publications into one row', () => {
        const grouped = groupSearchResults(
            [
                result('post', { id: 'post-1', title: 'Launch', description: 'Excerpt' }),
                result('publication', {
                    id: 'pub-1',
                    title: 'Launch',
                    description: 'Field Notes on Mastodon',
                }),
                result('publication', {
                    id: 'pub-2',
                    title: 'Launch',
                    description: 'Field Notes Dispatch',
                }),
            ],
            index
        )
        expect(grouped.posts).toHaveLength(1)
        expect(grouped.posts[0]?.postId).toBe('post-1')
        expect(grouped.posts[0]?.excerpt).toBe('Excerpt')
        expect(grouped.posts[0]?.channels.map(channel => channel.publicationId)).toEqual([
            'pub-1',
            'pub-2',
        ])
        expect(grouped.posts[0]?.state).toBe('failed')
    })

    it('keeps a publication with no index entry as its own group and other kinds apart', () => {
        const grouped = groupSearchResults(
            [
                result('publication', { id: 'pub-9', title: 'Solo', description: 'Some channel' }),
                result('channel', { id: 'chan-1' }),
                result('media', { id: 'media-1' }),
                result('project', { id: 'project-9' }),
                result('publication', {
                    id: 'pub-3',
                    title: 'Second',
                    description: 'Field Notes on Bluesky',
                }),
            ],
            index
        )
        expect(grouped.posts.map(group => group.postId)).toEqual([null, 'post-2'])
        expect(grouped.posts[0]?.channels[0]?.channelName).toBe('Some channel')
        expect(grouped.channels.map(entry => entry.id)).toEqual(['chan-1'])
        expect(grouped.media.map(entry => entry.id)).toEqual(['media-1'])
        expect(grouped.projects.map(entry => entry.id)).toEqual(['project-9'])
    })

    it('enriches a group created by a publication row when the post row arrives', () => {
        const grouped = groupSearchResults(
            [
                result('publication', {
                    id: 'pub-1',
                    title: 'Launch',
                    description: 'Field Notes on Mastodon',
                }),
                result('post', { id: 'post-1', title: 'Launch', description: 'Late excerpt' }),
            ],
            index
        )
        expect(grouped.posts).toHaveLength(1)
        expect(grouped.posts[0]?.excerpt).toBe('Late excerpt')
        // Both channels of the post, though only one was found.
        expect(grouped.posts[0]?.channels).toHaveLength(2)
    })
})

describe('a post found by its text', () => {
    it('shows every channel it goes to, but not the cancelled ones', () => {
        const at = (postId: string, state: string) => ({
            postId,
            state,
            channelName: 'X',
            channelProfileId: 'x',
        })
        const grouped = groupSearchResults(
            [result('post', { id: 'post-1' })],
            new Map([
                ['pub-1', at('post-1', 'scheduled')],
                ['pub-2', at('post-1', 'cancelled')],
                ['pub-3', at('post-2', 'draft')],
            ])
        )
        expect(grouped.posts[0]?.channels.map(({ publicationId }) => publicationId)).toEqual([
            'pub-1',
        ])
        expect(grouped.posts[0]?.state).toBe('scheduled')
    })
})

describe('summarizeGroupState', () => {
    it('speaks failure first, then ambiguity, then the first channel', () => {
        expect(summarizeGroupState(['scheduled', 'failed'])).toBe('failed')
        expect(summarizeGroupState(['scheduled', 'ambiguous'])).toBe('ambiguous')
        expect(summarizeGroupState(['draft', 'scheduled'])).toBe('draft')
        expect(summarizeGroupState([])).toBeNull()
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
