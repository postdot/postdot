import { expect, test } from 'bun:test'

import { createPostdotClient } from '@postdot/client'

import {
    bringPastPosts,
    getPastPosts,
    listPastPosts,
    pastPostsMaximum,
    pastPostsProblem,
    pastPostsRefusal,
    pastPostsRunning,
    removePastPosts,
} from './past-posts'
import { createShowcaseFetcher, showcaseServerUrl } from './showcase'

const projectId = 'showcase-project'

test('past posts are brought to a channel, listed, and taken back', async () => {
    const client = createPostdotClient(showcaseServerUrl, {
        fetcher: createShowcaseFetcher() as Parameters<typeof createPostdotClient>[1] extends
            | { fetcher?: infer F }
            | undefined
            ? NonNullable<F>
            : never,
    })
    expect(await listPastPosts(client, projectId)).toEqual([])
    await bringPastPosts(client, projectId, 'channel', { range: '1_year', copyPictures: false })
    expect(await listPastPosts(client, projectId)).toMatchObject([
        { channelId: 'channel', import: { range: '1_year', copyPictures: false } },
    ])
    expect((await getPastPosts(client, projectId, 'channel')).removes).toBeGreaterThan(0)
    await removePastPosts(client, projectId, 'channel')
    expect(await listPastPosts(client, projectId)).toEqual([])
})

test('a network that bills is given a whole number within its limits', () => {
    expect(pastPostsMaximum(' 200 ')).toBe(200)
    for (const typed of ['', '4', '2.5', 'many', '10001'])
        expect(pastPostsMaximum(typed)).toBeNull()
})

test('every reason has its own words', () => {
    const refused = (
        ['no_reliable_history', 'wider_authorization', 'billed_reads_off', 'not_connected'] as const
    ).map(pastPostsRefusal)
    expect(new Set(refused).size).toBe(4)
    const problems = (
        ['reconnect', 'forbidden', 'missing_permission', 'channel_changed', 'unavailable'] as const
    ).map(pastPostsProblem)
    expect(new Set(problems).size).toBe(5)
    expect(pastPostsRunning({ state: 'queued' })).toBe(true)
    expect(pastPostsRunning({ state: 'stopped' })).toBe(false)
})
