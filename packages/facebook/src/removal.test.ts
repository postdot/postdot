import { expect, test } from 'bun:test'

import { deleteFacebookPagePost } from './removal'

const input = { postId: '123_456', accessToken: 'token', signal: new AbortController().signal }

test('deletes the recorded post using the publishing credential', async () => {
    const outcome = await deleteFacebookPagePost({
        ...input,
        fetcher: async (url, init) => {
            expect(String(url)).toBe('https://graph.facebook.com/v26.0/123_456')
            expect(init?.method).toBe('DELETE')
            expect(init?.redirect).toBe('error')
            expect(new Headers(init?.headers).get('authorization')).toBe('Bearer token')
            return Response.json({ success: true })
        },
    })
    expect(outcome).toEqual({ type: 'removed' })
})

test('accepts a post that was already deleted', async () => {
    expect(
        await deleteFacebookPagePost({
            ...input,
            fetcher: async () => new Response(null, { status: 404 }),
        })
    ).toEqual({ type: 'removed', alreadyGone: true })
})

test('requests reconnection after authentication failure', async () => {
    expect(
        await deleteFacebookPagePost({
            ...input,
            fetcher: async () => Response.json({ error: { code: 190 } }, { status: 400 }),
        })
    ).toMatchObject({
        type: 'permanent_failure',
        code: 'authentication_required',
    })
})

test('keeps a timeout ambiguous without leaking request details', async () => {
    expect(
        await deleteFacebookPagePost({
            ...input,
            fetcher: async () => {
                throw new DOMException('sensitive request details', 'TimeoutError')
            },
        })
    ).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
})

test('keeps an inaccessible or missing object ambiguous', async () => {
    expect(
        await deleteFacebookPagePost({
            ...input,
            fetcher: async () =>
                Response.json({ error: { code: 100, error_subcode: 33 } }, { status: 400 }),
        })
    ).toMatchObject({ type: 'ambiguous' })
})

test('reports missing app capability as delete_permission_required', async () => {
    expect(
        await deleteFacebookPagePost({
            ...input,
            fetcher: async () => Response.json({ error: { code: 3 } }, { status: 400 }),
        })
    ).toMatchObject({
        type: 'permanent_failure',
        code: 'delete_permission_required',
    })
})
