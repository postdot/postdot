import { expect, test } from 'bun:test'

import { telegramPin } from './pin'

const chat = '-100123456'
const protocol = telegramPin(chat, 42, 123, 'test-token')

test('pins without notifications, unpins one message and normalizes Telegram rights errors', async () => {
    const pin = protocol.request(true)
    expect(pin).toMatchObject({
        url: 'https://api.telegram.org/bottest-token/pinChatMessage',
        method: 'POST',
        body: { chat_id: chat, message_id: 42, disable_notification: true },
    })
    const unpin = protocol.request(false)
    expect(unpin).toMatchObject({
        url: 'https://api.telegram.org/bottest-token/unpinChatMessage',
        method: 'POST',
        body: { chat_id: chat, message_id: 42 },
    })
    expect(await unpin.observe(Response.json({ ok: true, result: true }))).toBe(false)
    expect(
        await pin.reject?.(
            Response.json(
                {
                    ok: false,
                    error_code: 400,
                    description: 'Bad Request: not enough rights to pin a message',
                },
                { status: 400 }
            )
        )
    ).toMatchObject({ state: 'failed', code: 'pin_permission_required' })
    expect(
        await protocol.eligibility(async (url, init) => {
            expect(url).toEndWith('/getChatMember')
            expect(JSON.parse(String(init?.body))).toEqual({ chat_id: chat, user_id: 123 })
            return Response.json({
                ok: true,
                result: { status: 'administrator', can_pin_messages: false },
            })
        })
    ).toMatchObject({ code: 'pin_permission_required' })
})

test('reconciles Telegram pins only when getChat can establish their state', async () => {
    const state = (pinnedMessage?: number) =>
        protocol.read(async url => {
            expect(url).toEndWith('/getChat')
            return Response.json({
                ok: true,
                result: {
                    id: Number(chat),
                    pinned_message:
                        pinnedMessage === undefined ? undefined : { message_id: pinnedMessage },
                },
            })
        })
    expect(await state()).toBe(false)
    expect(await state(42)).toBe(true)
    expect(await state(43)).toBeUndefined()
})
