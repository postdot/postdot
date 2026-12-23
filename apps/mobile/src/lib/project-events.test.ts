import { describe, expect, mock, test } from 'bun:test'

mock.module('expo/fetch', () => ({ fetch: globalThis.fetch }))
const { staleKeysAfter } = await import('./project-events')

const update = (type: string) =>
    `id: 4\nevent: project.update\ndata: ${JSON.stringify({ type, cursor: '4' })}`

describe('what an event of the project makes old', () => {
    test('a post changed elsewhere refreshes the lists of posts, not the channels', () => {
        const keys = staleKeysAfter(update('publication.scheduled'))
        expect(keys).toContain('publications')
        expect(keys).toContain('home')
        expect(keys).not.toContain('')
    })

    test('a channel or a lost place in the stream refreshes everything', () => {
        expect(staleKeysAfter(update('channel.renamed'))).toEqual([''])
        expect(staleKeysAfter('event: project.resync-required\ndata: {}')).toEqual([''])
    })

    test('a heartbeat, a draft being typed and an unannounced event refresh nothing', () => {
        expect(staleKeysAfter(': heartbeat')).toBeNull()
        expect(staleKeysAfter('event: project.draft-changed\ndata: {}')).toBeNull()
        expect(staleKeysAfter(update('webhook.delivered'))).toBeNull()
        expect(staleKeysAfter('event: project.update\ndata: {')).toBeNull()
    })
})
