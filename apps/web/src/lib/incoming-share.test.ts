import { describe, expect, test } from 'bun:test'

import {
    parseShare,
    seedComposer,
    sharedFileProblem,
    sharedWords,
    shareLifetime,
    takeComposerSeed,
    withSharedText,
} from './incoming-share'

const now = Date.UTC(2026, 11, 25, 12)

function kept(form: FormData, headers: Record<string, string> = {}) {
    return new Response(form, { headers: { 'postdot-shared-at': String(now), ...headers } })
}

describe('what another app shares with Studio', () => {
    test('a page keeps its title and its address, each said once', () => {
        expect(sharedWords({ title: 'A morning at sea', url: 'https://example.test/a' })).toBe(
            'A morning at sea\nhttps://example.test/a'
        )
        expect(
            sharedWords({
                title: 'A morning at sea',
                text: 'A morning at sea https://example.test/a',
                url: 'https://example.test/a',
            })
        ).toBe('A morning at sea https://example.test/a')
        expect(sharedWords({ text: ' Only words ' })).toBe('Only words')
        expect(sharedWords({})).toBe('')
    })

    test('words and files come out of the form the browser posted', async () => {
        const form = new FormData()
        form.append('title', 'Sea')
        form.append('url', 'https://example.test/a')
        form.append('files', new File(['picture'], 'sea.png', { type: 'image/png' }))
        form.append('files', new File([], ''))
        const share = await parseShare(kept(form), now + 1000)
        expect(share?.text).toBe('Sea\nhttps://example.test/a')
        expect(share?.files.map(({ name, type }) => [name, type])).toEqual([
            ['sea.png', 'image/png'],
        ])
        expect(share?.missed).toBe(0)
    })

    test('files the device could not keep are counted, even with no words', async () => {
        const share = await parseShare(kept(new FormData(), { 'postdot-files-missed': '2' }), now)
        expect(share).toMatchObject({ text: '', files: [], missed: 2 })
    })

    test('an empty share, and one older than a day, are no share', async () => {
        expect(await parseShare(kept(new FormData()), now)).toBeNull()
        const form = new FormData()
        form.append('text', 'Yesterday')
        expect(await parseShare(kept(form), now + shareLifetime)).not.toBeNull()
        const again = new FormData()
        again.append('text', 'Yesterday')
        expect(await parseShare(kept(again), now + shareLifetime + 1)).toBeNull()
    })

    test('a file the project would refuse is known before it is sent', () => {
        const policy = { allowedContentTypes: ['image/png'], maxFileSize: 10 }
        expect(sharedFileProblem({ type: 'image/PNG', size: 10 }, policy)).toBeNull()
        expect(sharedFileProblem({ type: 'image/png', size: 11 }, policy)).toBe('size')
        expect(sharedFileProblem({ type: 'image/x-raw', size: 1 }, policy)).toBe('type')
        expect(sharedFileProblem({ type: '', size: 1 }, policy)).toBe('type')
        expect(
            sharedFileProblem({ type: 'image/png', size: 1e12 }, { ...policy, maxFileSize: null })
        ).toBeNull()
    })
})

describe('a share in the composer', () => {
    test('it joins what was being written and stays above an untouched signature', () => {
        expect(withSharedText('', 'Shared')).toBe('Shared')
        expect(withSharedText('Being written\n', 'Shared')).toBe('Being written\n\nShared')
        expect(withSharedText('Sent by Ana', 'Shared', 'Sent by Ana')).toBe('Shared\n\nSent by Ana')
        expect(withSharedText('Being written', '')).toBe('Being written')
    })

    test('only the composer of the chosen project takes it, once', () => {
        const seed = { projectId: 'one', sharedAt: now, text: 'Shared', media: [] }
        seedComposer(seed)
        expect(takeComposerSeed('two')).toBeNull()
        expect(takeComposerSeed('one')).toEqual(seed)
        expect(takeComposerSeed('one')).toBeNull()
    })
})
