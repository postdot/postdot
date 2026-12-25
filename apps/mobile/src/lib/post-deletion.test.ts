import { expect, test } from 'bun:test'

import { postDeletionDetail } from './post-actions-api'

const say = (key: string, params?: object) => (params ? `${key} ${JSON.stringify(params)}` : key)

test('the question names every channel the deletion stops, and no other', () => {
    const detail = postDeletionDetail(
        [
            { state: 'scheduled', channelName: 'Bluesky' },
            { state: 'planned', channelName: 'LinkedIn' },
            { state: 'published', channelName: 'Mastodon' },
            { state: 'draft', channelName: 'X' },
        ],
        1,
        say
    )
    expect(detail).toBe(
        'post_delete_description_default\n\npost_delete_scheduled_label {"count":2}\nBluesky\nLinkedIn\n\npost_delete_published_stays'
    )
    expect(postDeletionDetail([{ state: 'draft', channelName: 'X' }], 0, say)).toBe(
        'post_delete_description_default'
    )
})
