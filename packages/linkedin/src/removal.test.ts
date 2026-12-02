import { expect, test } from 'bun:test'

import { deleteLinkedInPost } from './removal'

const input = {
    postUrn: 'urn:li:ugcPost:123',
    accessToken: 'token',
    signal: new AbortController().signal,
}

test('deletes the recorded post using the publishing credential', async () => {
    const outcome = await deleteLinkedInPost({
        ...input,
        fetcher: async (url, init) => {
            expect(String(url)).toBe('https://api.linkedin.com/rest/posts/urn%3Ali%3AugcPost%3A123')
            expect(init?.method).toBe('DELETE')
            expect(init?.redirect).toBe('error')
            expect(new Headers(init?.headers).get('authorization')).toBe('Bearer token')
            return new Response(null, { status: 204 })
        },
    })
    expect(outcome).toEqual({ type: 'removed' })
})

test('accepts a post that was already deleted', async () => {
    expect(
        await deleteLinkedInPost({
            ...input,
            fetcher: async () => new Response(null, { status: 204 }),
        })
    ).toEqual({ type: 'removed' })
    expect(
        await deleteLinkedInPost({
            ...input,
            fetcher: async () => new Response(null, { status: 404 }),
        })
    ).toEqual({ type: 'removed', alreadyGone: true })
})

test('requests reconnection after authentication failure', async () => {
    expect(
        await deleteLinkedInPost({
            ...input,
            fetcher: async () => new Response(null, { status: 401 }),
        })
    ).toMatchObject({
        type: 'permanent_failure',
        code: 'authentication_required',
    })
})

test('keeps a timeout ambiguous without leaking request details', async () => {
    expect(
        await deleteLinkedInPost({
            ...input,
            fetcher: async () => {
                throw new DOMException('sensitive request details', 'TimeoutError')
            },
        })
    ).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
})
