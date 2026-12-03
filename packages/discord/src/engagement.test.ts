import { expect, test } from 'bun:test'

import { discordEngagement } from './engagement'

test('checks channel type before crossposting and reads the bot reaction', async () => {
    const reaction = discordEngagement('10', '20', 'fixture', 'like')
    expect(
        await reaction.read(async () =>
            Response.json({
                id: '20',
                reactions: [{ emoji: { name: '👍' }, me: true }],
            })
        )
    ).toBe(true)
    expect(reaction.request(false)).toMatchObject({
        method: 'DELETE',
        url: expect.stringContaining('/reactions/%F0%9F%91%8D/@me'),
    })
    const crosspost = discordEngagement('10', '20', 'fixture', 'repost')
    expect(await crosspost.eligibility(async () => Response.json({ type: 0 }))).toMatchObject({
        code: 'announcement_required',
    })
    expect(await crosspost.read(async () => Response.json({ id: '20', flags: 0 }))).toBe(false)
    expect(crosspost.request(true)).toMatchObject({
        method: 'POST',
        url: expect.stringContaining('/messages/20/crosspost'),
    })
})
