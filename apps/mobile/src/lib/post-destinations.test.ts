import { describe, expect, it } from 'bun:test'

import { createMobileClient } from './api'
import { automaticChannels } from './delivery'
import { addDestinations, scheduleDrafts } from './post-destinations'

interface Call {
    readonly method: string
    readonly path: string
    readonly body: unknown
}

/** A server that answers from a table, and remembers what it was asked. */
function server(answer: (call: Call) => { readonly status: number; readonly body: unknown }) {
    const calls: Call[] = []
    const client = createMobileClient(
        'https://postdot.test',
        { kind: 'apiKey', token: 'key' },
        async (input, init) => {
            const call = {
                method: init?.method ?? 'GET',
                path: new URL(String(input)).pathname.replace('/api/projects/p/', ''),
                body: typeof init?.body === 'string' ? JSON.parse(init.body) : undefined,
            }
            calls.push(call)
            const { status, body } = answer(call)
            return new Response(JSON.stringify(body), {
                status,
                headers: { 'content-type': 'application/json' },
            })
        }
    )
    return { client, calls }
}

const editor = (revision: number) => ({
    editor: {
        draft: { revision, content: { text: 'Hello' } },
        publication: { updatedAt: 9 },
        profileVersion: null,
    },
})
const conflict = {
    error: {
        code: 'cadence_conflict',
        message: 'Daily maximum reached',
        confirmation: 'agreed',
        warnings: [],
    },
}
const drafts = ['a', 'b', 'c'].map(id => ({ id, channelId: `on-${id}`, planned: false }))

describe('scheduling drafts', () => {
    it('stops where a cadence objects and goes on once agreed', async () => {
        const { client, calls } = server(({ method, path, body }) => {
            if (method === 'GET') return { status: 200, body: editor(7) }
            const agreed = (body as { cadenceConfirmation?: string }).cadenceConfirmation
            return path.includes('/b/') && agreed === undefined
                ? { status: 409, body: conflict }
                : { status: 200, body: editor(8) }
        })
        const delivery = (id: string) => (id === 'on-a' ? 'automatic' : 'manual')
        const stopped = await scheduleDrafts(client, 'p', drafts, 42, delivery)
        expect(stopped?.left.map(({ id }) => id)).toEqual(['b', 'c'])
        expect(await scheduleDrafts(client, 'p', stopped!.left, 42, delivery, 'agreed')).toBeNull()

        const promoted = calls.filter(({ method }) => method === 'POST')
        expect(promoted.map(({ path }) => path.split('/')[1])).toEqual(['a', 'b', 'b', 'c'])
        expect(promoted[0]!.body).toEqual({
            expectedRevision: 7,
            scheduledAt: 42,
            deliveryMode: 'automatic',
            expectedPublicationUpdatedAt: 9,
        })
        // An agreement covers the draft that asked for it, never the next one.
        expect(promoted[3]!.body).toEqual({
            expectedRevision: 7,
            scheduledAt: 42,
            deliveryMode: 'manual',
            expectedPublicationUpdatedAt: 9,
        })
    })
})

it('adds a post to more channels, each published its own way', async () => {
    const post = { id: 'post', title: null, sourceRevision: 3, sourceContent: { media: [] } }
    const { client, calls } = server(({ method }) =>
        method === 'GET'
            ? { status: 200, body: editor(1) }
            : {
                  status: 201,
                  body: {
                      post: { ...post, sourceRevision: 4 },
                      publications: [
                          { id: 'new', channelId: 'x', state: 'draft', scheduledAt: null },
                      ],
                  },
              }
    )
    const added = await addDestinations(client, 'p', post, ['x'], () => 'automatic')
    expect(calls[0]!.body).toEqual({
        expectedSourceRevision: 3,
        publications: [{ channelId: 'x', deliveryMode: 'automatic' }],
    })
    expect(added.post.sourceRevision).toBe(4)
    expect(added.publications).toMatchObject([
        { id: 'new', channelId: 'x', draftRevision: 1, content: { text: 'Hello' } },
    ])
})

it('publishes by itself only where a connection works', () => {
    const channels = [
        { id: 'connected', executionMode: 'automatic' as const },
        { id: 'expired', executionMode: 'automatic' as const },
        { id: 'by-hand', executionMode: 'manual' as const },
    ]
    const connections = [
        { channelId: 'connected', state: 'active' as const },
        { channelId: 'expired', state: 'revoked' as const },
        { channelId: 'by-hand', state: 'active' as const },
    ]
    expect([...automaticChannels(channels, connections as never)]).toEqual(['connected'])
})
