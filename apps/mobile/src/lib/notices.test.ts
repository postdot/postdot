import { expect, it } from 'bun:test'

import type { Notification } from '@postdot/client'
import {
    CLIENT_APPROVED_NOTIFICATION_TITLE,
    CLIENT_CHANGES_NOTIFICATION_TITLE,
} from '@postdot/core'

import { appendNoticesPage, groupNotices, noticeDestination, noticeWord } from './notices'

const notice = (id: string, channel: string, change: Partial<Notification> = {}) =>
    ({
        id,
        kind: 'publication_published',
        title: 'Publication delivered',
        createdAt: 1_000_000,
        readAt: null,
        context: { postId: 'post', channel: { id: channel, name: channel } },
        ...change,
    }) as unknown as Notification

it('says once that a post went out on several channels', () => {
    const groups = groupNotices([
        notice('a', 'Mastodon', { readAt: 5 }),
        notice('b', 'LinkedIn'),
        notice('c', 'Bluesky', { kind: 'publication_failed', title: 'Publication failed' }),
        notice('d', 'Mastodon', { createdAt: 1 }),
    ])
    expect(groups.map(({ channels }) => channels)).toEqual([
        ['Mastodon', 'LinkedIn'],
        ['Bluesky'],
        ['Mastodon'],
    ])
    expect(groups[0]!.unread).toBe(true)
})

it('tells a decision of a client and a late confirmation from the rest', () => {
    const word = (title: string, kind: string) => noticeWord({ kind, title } as never)
    expect(word(CLIENT_APPROVED_NOTIFICATION_TITLE, 'client_review_decided')).toBe(
        'notification_client_approved_title'
    )
    expect(word(CLIENT_CHANGES_NOTIFICATION_TITLE, 'client_review_decided')).toBe(
        'notification_client_changes_title'
    )
    expect(word('Publication reconciled as delivered', 'publication_published')).toBe(
        'notification_reconciled_delivered_title'
    )
    expect(word('Something new', 'not_known_yet')).toBeNull()
})

it('appends an older page without showing a notice twice', () => {
    const merged = appendNoticesPage(
        [notice('a', 'Mastodon'), notice('b', 'Mastodon')],
        [notice('b', 'Mastodon'), notice('c', 'Mastodon')]
    )
    expect(merged.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
})

it('routes publication, channel, connection and webhook notices to their screens', () => {
    expect(
        noticeDestination({
            kind: 'post_comment_mention',
            projectId: 'proj-1',
            subject: { type: 'publication', id: 'pub-1' },
        })
    ).toEqual({ kind: 'publication', projectId: 'proj-1', publicationId: 'pub-1' })

    expect(
        noticeDestination({
            kind: 'connection_needs_attention',
            projectId: 'proj-1',
            subject: { type: 'channel', id: 'ch-1' },
        })
    ).toEqual({ kind: 'channel', projectId: 'proj-1', channelId: 'ch-1' })

    expect(
        noticeDestination({
            kind: 'connection_needs_attention',
            projectId: 'proj-1',
        })
    ).toEqual({ kind: 'channel', projectId: 'proj-1', channelId: null })

    expect(
        noticeDestination({
            kind: 'webhook_paused',
            projectId: 'proj-1',
            subject: { type: 'webhook_subscription', id: 'wh-1' },
        })
    ).toEqual({ kind: 'webhook', projectId: 'proj-1', webhookId: 'wh-1' })

    expect(
        noticeDestination({
            kind: 'connection_needs_attention',
            projectId: null,
            subject: { type: 'channel', id: 'ch-1' },
        })
    ).toBeNull()
})
