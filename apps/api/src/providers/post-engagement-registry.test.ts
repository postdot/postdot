import { expect, test } from 'bun:test'

import { providerPostEngagement } from './post-engagement-registry'

test('declares reactions for five providers and reposts for five providers', () => {
    const ids = [
        'bluesky',
        'discord',
        'linkedin',
        'mastodon',
        'telegram',
        'x',
        'facebook',
        'instagram',
        'devto',
        'custom_http',
        'manual',
    ]
    const supported = (action: 'like' | 'repost') =>
        ids.filter(id => providerPostEngagement(action, id)?.supportsRemoteEngagement)
    expect(supported('like')).toEqual(['bluesky', 'discord', 'linkedin', 'mastodon', 'telegram'])
    expect(supported('repost')).toEqual(['bluesky', 'discord', 'mastodon', 'telegram', 'x'])
    expect(providerPostEngagement('repost', 'discord')?.canUndo).toBe(false)
    expect(providerPostEngagement('like', 'x')).toBeUndefined()
    expect(providerPostEngagement('repost', 'x')?.metered).toBe(true)
})
