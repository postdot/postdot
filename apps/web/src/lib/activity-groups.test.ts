import { describe, expect, test } from 'bun:test'

import type { ProjectActivityEntry } from '@/lib/api'

import { groupActivity, mergeActivityLines } from './activity-groups'

const noon = Date.UTC(2026, 11, 23, 12)
function entry(id: string, minutesAgo: number, over: Partial<ProjectActivityEntry> = {}) {
    return {
        id,
        actorId: 'ada',
        postId: 'post-1',
        createdAt: noon - minutesAgo * 60_000,
        ...over,
    } as ProjectActivityEntry
}

describe('project activity', () => {
    test('one sitting on one post is one group', () => {
        const [today] = groupActivity(
            [
                entry('a', 0),
                entry('b', 5),
                entry('c', 6, { postId: 'post-2' }),
                entry('d', 7, { actorId: 'bo' }),
                entry('e', 8, { actorId: 'bo' }),
                entry('f', 90, { actorId: 'bo' }),
            ],
            'UTC'
        )
        expect(today!.groups.map(group => group.entries.map(item => item.id).join(''))).toEqual([
            'ab',
            'c',
            'de',
            'f',
        ])
    })

    test('events about no post stay apart, and days follow the project zone', () => {
        const none = { postId: null }
        const entries = [entry('a', 0, none), entry('b', 1, none), entry('c', 13 * 60)]
        expect(groupActivity(entries, 'UTC').map(day => day.groups.length)).toEqual([2, 1])
        expect(groupActivity(entries, 'America/Los_Angeles').map(day => day.day)).toEqual([
            '2026-12-23',
            '2026-12-22',
        ])
    })

    test('the same step on several channels is one line', () => {
        expect(
            mergeActivityLines([
                { text: 'Created', details: [], channel: 'LinkedIn' },
                { text: 'Created', details: [], channel: 'Mastodon' },
                { text: 'Created', details: ['by hand'], channel: 'Bluesky' },
                { text: 'Post created', details: [], channel: null },
            ])
        ).toEqual([
            { text: 'Created', details: [], channels: ['LinkedIn', 'Mastodon'] },
            { text: 'Created', details: ['by hand'], channels: ['Bluesky'] },
            { text: 'Post created', details: [], channels: [] },
        ])
    })
})
