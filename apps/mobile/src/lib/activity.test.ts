import { expect, it } from 'bun:test'
import { join } from 'node:path'

import { activityName, groupActivity, type ActivityEntry } from './activity'

const recorded =
    /'((?:project_tag|channel|publisher|campaign|post_comment|idea|publication_first_comment|publication_reply)\.[a-z_]+)'/gu

it('names what the server records about tags, channels, comments and accounts', async () => {
    const root = join(import.meta.dir, '../../../../packages/db/src')
    const unnamed = new Set<string>()
    for await (const file of new Bun.Glob('**/*.ts').scan(root)) {
        if (/\.test\.|testing/u.test(file)) continue
        const source = await Bun.file(join(root, file)).text()
        for (const [, action] of source.matchAll(recorded))
            if (
                action !== 'channel.name' &&
                activityName(action!) === 'publication_activity_updated'
            )
                unnamed.add(action!)
    }
    expect([...unnamed]).toEqual([])
})

const entry = (id: string, change: Partial<ActivityEntry> = {}): ActivityEntry => ({
    id,
    actorId: 'ana',
    actorName: 'Ana',
    action: 'publication.created',
    postId: 'post',
    postTitle: 'Harbour',
    publicationId: `publication-${id}`,
    channelName: 'Mastodon',
    metadata: {},
    createdAt: 10_000_000,
    ...change,
})

it('tells one sitting on a post once, with its channels', () => {
    const groups = groupActivity(
        [
            entry('3', { channelName: 'LinkedIn', createdAt: 10_002_000 }),
            entry('2', { createdAt: 10_001_000 }),
            entry('1', { action: 'post.created', channelName: null, publicationId: null }),
            entry('0', { actorId: 'sam', actorName: 'Sam', createdAt: 9_999_000 }),
        ],
        () => 'today'
    )
    expect(groups.map(({ actorName }) => actorName)).toEqual(['Ana', 'Sam'])
    expect(groups[0]!.steps).toEqual([
        { name: 'activity_post_created', channels: [] },
        { name: 'publication_activity_created', channels: ['Mastodon', 'LinkedIn'] },
    ])
})
