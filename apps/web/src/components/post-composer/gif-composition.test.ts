import { describe, expect, test } from 'bun:test'

import {
    compositionFromPost,
    compositionSource,
    sourceHasContent,
} from './existing-post-composition'
import {
    readPostRecoveries,
    restorePostRecovery,
    serializePostRecovery,
} from './post-composition-recovery'
import { initialPostComposition } from './use-post-composition'

const gif = {
    provider: 'klipy' as const,
    id: 'gif-1',
    url: 'https://klipy.example/media/abc.gif',
    title: 'A dancing cat',
    previewUrl: 'https://klipy.example/media/abc-preview.gif',
}

const baseSource = { body: { format: 'plain_text' as const, text: 'Look' }, media: [] }

function post(sourceContent: Record<string, unknown>) {
    return {
        id: 'post-1',
        projectId: 'project-1',
        sourceContent,
        state: 'draft',
    } as unknown as Parameters<typeof compositionFromPost>[0]
}

describe('the composer keeps a GIF as a reference, not as text', () => {
    test('a chosen GIF is carried on the source content beside the media', () => {
        const state = initialPostComposition({
            postContent: 'Look',
            sourceGif: gif,
            sourceMedia: [],
        })

        expect(compositionSource(state, baseSource)).toEqual({
            body: { format: 'plain_text', text: 'Look' },
            gif,
            media: [],
        })
    })

    test('removing the GIF removes it from the saved source', () => {
        const state = initialPostComposition({
            postContent: 'Look',
            sourceGif: null,
            sourceMedia: [],
        })

        expect(compositionSource(state, { ...baseSource, gif })).toEqual(baseSource)
    })

    test('a post carrying only a GIF is content worth saving', () => {
        expect(sourceHasContent({ ...baseSource, gif })).toBe(true)
        expect(sourceHasContent({ media: [] })).toBe(false)
    })

    test('an existing post brings its GIF back into the composer', () => {
        const state = compositionFromPost(post({ ...baseSource, gif }), [], 'UTC')

        expect(state.sourceGif).toEqual(gif)
    })

    test('a post with no GIF leaves the composer without one', () => {
        const state = compositionFromPost(post(baseSource), [], 'UTC')

        expect(state.sourceGif).toBeNull()
    })
})

test('crash recovery restores both attaching and removing a GIF on an existing post', () => {
    const plain = compositionFromPost(post(baseSource), [], 'UTC')
    const attached = { ...plain, sourceGif: gif }
    const reopen = (server: typeof plain, edited: typeof plain) => {
        const raw = serializePostRecovery(edited, 'base', [], 'UTC')
        const [copy] = readPostRecoveries({ getItem: () => raw }, 'key', 'UTC')
        return restorePostRecovery(server, copy!)
    }
    expect(reopen(plain, attached).sourceGif).toEqual(gif)
    expect(reopen(attached, plain).sourceGif).toBeNull()
})
