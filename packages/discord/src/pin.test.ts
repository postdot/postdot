import { expect, test } from 'bun:test'

import { discordPin } from './pin'

const channel = '123456789012345678'
const message = '123456789012345679'
const guild = '123456789012345680'
const bot = '123456789012345681'
const protocol = discordPin(channel, message, bot, 'token')

test('addresses a single Discord message and maps a forbidden pin clearly', async () => {
    for (const [desired, verb] of [
        [true, 'PUT'],
        [false, 'DELETE'],
    ] as const) {
        const request = protocol.request(desired)
        expect(request).toMatchObject({
            url: `https://discord.com/api/v10/channels/${channel}/messages/pins/${message}`,
            method: verb,
            headers: { authorization: 'Bot token' },
        })
        expect(await request.observe(new Response(null, { status: 204 }))).toBe(desired)
        expect(
            await request.reject?.(
                Response.json({ message: 'Missing Permissions', code: 50013 }, { status: 403 })
            )
        ).toMatchObject({
            code: 'pin_permission_required',
            message: 'Give the Discord bot permission to pin messages in this channel',
        })
        expect(
            await request.reject?.(
                Response.json({ message: 'Missing Access', code: 50001 }, { status: 400 })
            )
        ).toMatchObject({ code: 'pin_permission_required' })
        expect(
            await request.reject?.(
                Response.json(
                    { message: 'Maximum number of pins reached', code: 30003 },
                    { status: 400 }
                )
            )
        ).toMatchObject({ code: 'pin_limit' })
        expect(
            await request.reject?.(Response.json({ code: 10008 }, { status: 404 }))
        ).toBeUndefined()
    }
    expect(
        await protocol.read(async url => {
            expect(url).toBe(`https://discord.com/api/v10/channels/${channel}/messages/${message}`)
            return Response.json({ id: message, pinned: false })
        })
    ).toBe(false)
})

test('checks Discord channel permission overwrites for the bot', async () => {
    const pin = String(1n << 51n)
    for (const denied of [true, false]) {
        const calls: string[] = []
        const eligibility = await protocol.eligibility(async (url, init) => {
            expect(new Headers(init?.headers).get('authorization')).toBe('Bot token')
            const { pathname } = new URL(url)
            calls.push(pathname)
            if (pathname.endsWith(channel))
                return Response.json({
                    guild_id: guild,
                    permission_overwrites: denied
                        ? [{ type: 1, id: bot, allow: '0', deny: pin }]
                        : [],
                })
            if (pathname.endsWith(bot)) return Response.json({ roles: ['role'] })
            return Response.json([
                { id: guild, permissions: String(1n << 10n) },
                { id: 'role', permissions: pin },
            ])
        })
        expect(calls).toEqual([
            `/api/v10/channels/${channel}`,
            `/api/v10/guilds/${guild}/members/${bot}`,
            `/api/v10/guilds/${guild}/roles`,
        ])
        if (denied) expect(eligibility?.code).toBe('pin_permission_required')
        else expect(eligibility).toBeUndefined()
    }
})
