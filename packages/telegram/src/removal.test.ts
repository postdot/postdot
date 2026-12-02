import { expect, test } from 'bun:test'

import { deleteTelegramMessage } from './removal'

const input = {
    chatId: '-100456',
    messageId: 7,
    accessToken: '123:test_token',
    signal: new AbortController().signal,
}

test('deletes the recorded post using the publishing credential', async () => {
    const outcome = await deleteTelegramMessage({
        ...input,
        fetcher: async (url, init) => {
            expect(String(url)).toBe('https://api.telegram.org/bot123:test_token/deleteMessage')
            expect(init?.method).toBe('POST')
            expect(init?.redirect).toBe('error')
            expect(init?.body).toBe(JSON.stringify({ chat_id: '-100456', message_id: 7 }))
            return Response.json({ ok: true, result: true })
        },
    })
    expect(outcome).toEqual({ type: 'removed' })
})

test('accepts a post that was already deleted', async () => {
    expect(
        await deleteTelegramMessage({
            ...input,
            fetcher: async () =>
                Response.json(
                    {
                        ok: false,
                        error_code: 400,
                        description: 'Bad Request: message to delete not found',
                    },
                    { status: 400 }
                ),
        })
    ).toEqual({ type: 'removed', alreadyGone: true })
})

test('maps a Telegram 48-hour expiry error to removal_window_expired', async () => {
    expect(
        await deleteTelegramMessage({
            ...input,
            fetcher: async () =>
                Response.json(
                    {
                        ok: false,
                        error_code: 400,
                        description: "Bad Request: message can't be deleted for everyone",
                    },
                    { status: 400 }
                ),
        })
    ).toMatchObject({
        type: 'permanent_failure',
        code: 'removal_window_expired',
    })
})

test('requests reconnection after authentication failure', async () => {
    expect(
        await deleteTelegramMessage({
            ...input,
            fetcher: async () => Response.json({ ok: false, error_code: 401 }, { status: 401 }),
        })
    ).toMatchObject({
        type: 'permanent_failure',
        code: 'authentication_required',
    })
})

test('keeps a timeout ambiguous without leaking request details', async () => {
    expect(
        await deleteTelegramMessage({
            ...input,
            fetcher: async () => {
                throw new DOMException('sensitive request details', 'TimeoutError')
            },
        })
    ).toMatchObject({ type: 'ambiguous', code: 'provider_timeout' })
})
