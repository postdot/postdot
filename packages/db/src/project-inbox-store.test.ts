import { describe, expect, test } from 'bun:test'

import { parseSnapshotComments } from './project-inbox-store'

function snapshot(comments: unknown) {
    return JSON.stringify({ fetchedAt: 1_800_000_000_000, rootUri: 'root', comments })
}

describe('stored comment snapshots', () => {
    test('keeps every readable comment with its author, time and reply flag', () => {
        expect(
            parseSnapshotComments(
                snapshot([
                    {
                        id: 'at://did:plc:ada/app.bsky.feed.post/one',
                        parentUri: 'at://did:plc:root/app.bsky.feed.post/root',
                        depth: 0,
                        canReply: true,
                        availability: 'available',
                        authorDid: 'did:plc:ada',
                        authorHandle: 'ada.test',
                        text: 'Loving this release',
                        createdAt: 1_800_000_001_000,
                        externalUrl: null,
                    },
                ])
            )
        ).toEqual([
            {
                id: 'at://did:plc:ada/app.bsky.feed.post/one',
                parentUri: 'at://did:plc:root/app.bsky.feed.post/root',
                depth: 0,
                canReply: true,
                availability: 'available',
                authorHandle: 'ada.test',
                text: 'Loving this release',
                createdAt: 1_800_000_001_000,
                externalUrl: null,
            },
        ])
    })

    test('skips one malformed comment instead of failing the whole snapshot', () => {
        const parsed = parseSnapshotComments(
            snapshot([
                null,
                'not a comment',
                { id: '', availability: 'available', text: 'No URI' },
                { id: 'blocked', availability: 'blocked', text: 'Gone' },
                { id: 'negative', availability: 'available', text: 'Bad time', createdAt: -1 },
                {
                    id: 'at://did:plc:ada/app.bsky.feed.post/one',
                    availability: 'available',
                    text: 'Readable',
                    createdAt: 1_800_000_001_000,
                    depth: 'two',
                },
            ])
        )
        // Structural damage and unreadable comments are dropped; a comment with a
        // broken timestamp keeps its text and loses only the date.
        expect(parsed.map(comment => comment.id)).toEqual([
            'negative',
            'at://did:plc:ada/app.bsky.feed.post/one',
        ])
        expect(parsed[0]).toMatchObject({ createdAt: null, text: 'Bad time' })
        // A depth that is not a timestamp falls back to a root-level comment.
        expect(parsed[1]).toMatchObject({ createdAt: 1_800_000_001_000, depth: 0 })
    })

    test('yields no comments for text that is not a snapshot', () => {
        expect(parseSnapshotComments('{')).toEqual([])
        expect(parseSnapshotComments('null')).toEqual([])
        expect(parseSnapshotComments('{"comments":"none"}')).toEqual([])
        expect(parseSnapshotComments(snapshot('none'))).toEqual([])
    })
})
