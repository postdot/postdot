import { describe, expect, test } from 'bun:test'

import { assessPostDeletion, type PostDeletionChannel } from './post-deletion-dialog'

function channel(id: string, state: PostDeletionChannel['publication']['state']) {
    return {
        publication: { id, state, externalUrl: null },
        channel: { id: `channel-${id}`, name: id, profileId: '', imageUrl: null },
    } satisfies PostDeletionChannel
}

describe('post deletion assessment', () => {
    test('names what the deletion cancels, forgets and waits for', () => {
        const result = assessPostDeletion([
            channel('draft', 'draft'),
            channel('scheduled', 'scheduled'),
            channel('ready', 'ready'),
            channel('published', 'published'),
            channel('sending', 'publishing'),
            channel('ambiguous', 'ambiguous'),
            channel('cancelled', 'cancelled'),
            channel('failed', 'failed'),
        ])
        expect(result.scheduled.map(item => item.publication.id)).toEqual(['scheduled', 'ready'])
        expect(result.published.map(item => item.publication.id)).toEqual(['published'])
        expect(result.sending.map(item => item.publication.id)).toEqual(['sending'])
        expect(result.needsAnswer.map(item => item.publication.id)).toEqual(['ambiguous'])
    })
})
