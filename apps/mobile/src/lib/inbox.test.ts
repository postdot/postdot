import { describe, expect, it } from 'bun:test'

import type { ProjectInboxComment } from './api'
import {
    appendInboxPage,
    canReplyToComment,
    inboxAuthorLabel,
    inboxCommentKey,
    replyRequestId,
    type InboxStatusFilter,
} from './inbox'

function comment(overrides: Partial<ProjectInboxComment> = {}): ProjectInboxComment {
    return {
        id: 'at://did:plc:x/post/1',
        publicationId: 'pub-1',
        channelId: 'chan-1',
        channelName: 'Field Notes',
        provider: 'bluesky',
        authorName: null,
        authorHandle: 'reader.test',
        body: 'Lovely piece',
        publishedAt: 1_700_000_000_000,
        replied: false,
        replyCount: 0,
        parentPublicationSnippet: 'Our morning walk',
        canReply: true,
        ...overrides,
    }
}

describe('inbox shaping', () => {
    it('keys a comment by publication and comment id together', () => {
        expect(inboxCommentKey(comment())).toBe('pub-1:at://did:plc:x/post/1')
        // The same platform id on another publication is another comment.
        expect(inboxCommentKey(comment({ publicationId: 'pub-2' }))).not.toBe(
            inboxCommentKey(comment())
        )
    })

    it('labels the author by display name, then handle, then nothing', () => {
        expect(inboxAuthorLabel(comment({ authorName: 'Raima' }))).toBe('Raima')
        expect(inboxAuthorLabel(comment())).toBe('reader.test')
        expect(inboxAuthorLabel(comment({ authorHandle: null }))).toBeNull()
    })

    it('only offers a reply where the server says replies are supported', () => {
        expect(canReplyToComment(comment())).toBe(true)
        expect(canReplyToComment(comment({ canReply: false }))).toBe(false)
    })

    it('appends a page without repeating a comment already on screen', () => {
        const first = comment()
        const second = comment({ id: 'at://did:plc:x/post/2' })
        const merged = appendInboxPage([first], [comment(), second, comment({ id: first.id })])
        expect(merged.map(entry => entry.id)).toEqual([first.id, second.id])
    })

    it('mints version 4 request ids from the supplied bytes', () => {
        const id = replyRequestId(() => 0xab)
        expect(id).toMatch(/^[0-9a-f-]{36}$/)
        expect(id).toContain('-4')
        expect(replyRequestId(() => 0)).not.toBe(replyRequestId(() => 0xff))
    })

    it('keeps the two inbox filters Studio offers', () => {
        const filters: readonly InboxStatusFilter[] = ['all', 'unreplied']
        expect(filters).toContain('all')
        expect(filters).toContain('unreplied')
    })
})
