import { expect, test } from 'bun:test'

import { telegramReaction, telegramRepost } from './engagement'

test('sets a reaction and retains the forwarded message identifier for undo', async () => {
    expect(telegramReaction('-10010', 20, 'fixture').request(false)).toMatchObject({
        url: expect.stringContaining('/setMessageReaction'),
        body: { reaction: [] },
    })
    const forward = telegramRepost('-10010', 20, 'fixture', null).request(true)
    if (typeof forward === 'boolean') throw new Error('Expected request')
    expect(forward).toMatchObject({
        url: expect.stringContaining('/forwardMessage'),
        body: { chat_id: '-10010', from_chat_id: '-10010', message_id: 20 },
    })
    expect(await forward.observe(Response.json({ ok: true, result: { message_id: 30 } }))).toBe(
        true
    )
    expect(forward.reference?.()).toBe('30')
    expect(telegramRepost('-10010', 20, 'fixture', '30').request(false)).toMatchObject({
        url: expect.stringContaining('/deleteMessage'),
        body: { chat_id: '-10010', message_id: 30 },
    })
})
