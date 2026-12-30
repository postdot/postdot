import { expect, test } from 'bun:test'

import { captureApprovalSnapshot } from './assistant-tools'
import { commentTools } from './comment-tools'
import type { AssistantApi } from './tool-support'

const comment = {
    id: 'at://ana/1',
    publicationId: 'pub1',
    channelName: 'Bluesky',
    authorName: null,
    authorHandle: 'ana.example',
    body: 'Is it open on Sunday?',
    publishedAt: 1_800_000_000_000,
    replied: false,
    canReply: true,
    parentPublicationSnippet: 'New bread',
}

function fixture(change: Partial<typeof comment> = {}) {
    const sent: { requestId: string; parentUri: string; text: string }[] = []
    const api: AssistantApi = {
        now: () => 1_800_000_000_000,
        async call(method, path, body) {
            if (path === '/api/projects')
                return {
                    status: 200,
                    body: { projects: [{ id: 'p1', name: 'Bakery', timeZone: 'UTC' }] },
                }
            if (path.startsWith('/api/projects/p1/inbox?')) {
                // The comment is on the second page.
                const first = path.includes('offset=0')
                return {
                    status: 200,
                    body: {
                        comments: first ? [] : [{ ...comment, ...change }],
                        nextOffset: first ? 100 : null,
                    },
                }
            }
            if (path.endsWith('/publications/pub1/editor'))
                return {
                    status: 200,
                    body: {
                        editor: {
                            post: { title: 'New bread' },
                            draft: { revision: 1 },
                            channel: { id: 'ch1', name: 'Bluesky', profileId: 'bluesky' },
                            publication: { postId: 'post1', state: 'published', updatedAt: 1 },
                        },
                    },
                }
            if (method === 'POST' && path.endsWith('/comments/replies')) {
                sent.push(body as (typeof sent)[number])
                return { status: 200, body: { replies: [] } }
            }
            return { status: 404, body: null }
        },
    }
    return { api, sent }
}

const input = { project: 'p1', publication: 'pub1', comment: comment.id, text: 'Yes, until noon.' }
const reply = commentTools.find(({ name }) => name === 'reply_to_comment')!

test('the card of a reply shows the comment and the whole answer', async () => {
    const { api } = fixture()
    const snapshot = await captureApprovalSnapshot('reply_to_comment', input, api)
    expect(snapshot.targets.map(({ id }) => id)).toEqual(['pub1'])
    expect(snapshot.summaryLines).toEqual([
        'ana.example: Is it open on Sunday?',
        'Yes, until noon.',
    ])
})

test('the same reply called twice reaches the platform as one request', async () => {
    const { api, sent } = fixture()
    const snapshot = await captureApprovalSnapshot('reply_to_comment', input, api)
    await reply.run(input, api, snapshot)
    await reply.run(input, api, snapshot)
    await reply.run({ ...input, text: 'And on Monday.' }, api, snapshot)
    expect(sent[0]).toEqual({
        requestId: expect.stringMatching(/^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-a[0-9a-f]{3}-/),
        parentUri: comment.id,
        text: 'Yes, until noon.',
    })
    expect(sent[1]!.requestId).toBe(sent[0]!.requestId)
    expect(sent[2]!.requestId).not.toBe(sent[0]!.requestId)
})

test('a comment nobody can answer from Postdot never gets a card', async () => {
    const { api } = fixture({ canReply: false })
    await expect(captureApprovalSnapshot('reply_to_comment', input, api)).rejects.toThrow(
        'cannot be answered'
    )
})
