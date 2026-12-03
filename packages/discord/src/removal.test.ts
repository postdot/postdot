import { expect, test } from 'bun:test'

import { deleteDiscordMessage } from './removal'

const input = {
    channelId: '12345678901234567',
    messageId: '12345678901234568',
    accessToken: 'token',
    signal: new AbortController().signal,
}

test('deletes the recorded post using the publishing credential', async () => {
    const outcome = await deleteDiscordMessage({
        ...input,
        fetcher: async (url, init) => {
            expect(String(url)).toBe(
                'https://discord.com/api/v10/channels/12345678901234567/messages/12345678901234568'
            )
            expect(init?.method).toBe('DELETE')
            expect(init?.redirect).toBe('error')
            expect(new Headers(init?.headers).get('authorization')).toBe('Bot token')
            return new Response(null, { status: 204 })
        },
    })
    expect(outcome).toEqual({ type: 'removed' })
})

test('accepts a post that was already deleted', async () => {
    expect(
        await deleteDiscordMessage({
            ...input,
            fetcher: async () => Response.json({ code: 10008 }, { status: 404 }),
        })
    ).toEqual({ type: 'removed', alreadyGone: true })
})

test('requests reconnection after authentication failure', async () => {
    expect(
        await deleteDiscordMessage({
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
        await deleteDiscordMessage({
            ...input,
            fetcher: async () => {
                throw new DOMException('sensitive request details', 'TimeoutError')
            },
        })
    ).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
})
