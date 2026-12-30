import { describe, expect, it } from 'bun:test'

import { deleteDailydevPost } from './removal'

const TOKEN = 'dailydev-delete-token-secret'

describe('daily.dev post deletion', () => {
    it('deletes a recorded post with bearer auth', async () => {
        let called: { url: string; method?: string; auth: string | null } | undefined
        const outcome = await deleteDailydevPost({
            postId: 'post-123',
            accessToken: TOKEN,
            signal: new AbortController().signal,
            fetcher: async (input, init) => {
                called = {
                    url: String(input),
                    method: init?.method,
                    auth: new Headers(init?.headers).get('authorization'),
                }
                return Response.json({ success: true })
            },
        })

        expect(outcome).toEqual({ type: 'removed' })
        expect(called).toEqual({
            url: 'https://api.daily.dev/public/v1/posts/post-123',
            method: 'DELETE',
            auth: `Bearer ${TOKEN}`,
        })
    })

    it('treats 404 as already gone and 429 as retryable', async () => {
        await expect(
            deleteDailydevPost({
                postId: 'post-123',
                accessToken: TOKEN,
                signal: new AbortController().signal,
                fetcher: async () => Response.json({ error: 'not_found' }, { status: 404 }),
            })
        ).resolves.toEqual({ type: 'removed', alreadyGone: true })

        await expect(
            deleteDailydevPost({
                postId: 'post-123',
                accessToken: TOKEN,
                signal: new AbortController().signal,
                fetcher: async () => Response.json({ error: 'rate_limit' }, { status: 429 }),
            })
        ).resolves.toMatchObject({ type: 'retryable_failure', code: 'rate_limited' })
    })

    it('returns ambiguous on a network drop', async () => {
        const outcome = await deleteDailydevPost({
            postId: 'post-123',
            accessToken: TOKEN,
            signal: new AbortController().signal,
            fetcher: async () => {
                throw new Error(`reset ${TOKEN}`)
            },
        })
        expect(outcome).toMatchObject({ type: 'ambiguous', code: 'network_failure' })
        expect(JSON.stringify(outcome)).not.toContain(TOKEN)
    })
})
