import { expect, test } from 'bun:test'

import type { OAuthClientRecord, OAuthGrantRecord } from '@postdot/db'

import { createStudioFrames, isApprovedExtension, studioFrameCookieName } from './studio-frame'

const chromium = `chrome-extension://${'a'.repeat(32)}`
const firefox = 'moz-extension://2f221690-188c-479a-9cb3-8dc2bb08f37e'
const firefoxReturn = `https://${'3'.repeat(40)}.extensions.allizom.org/`

const request = new Request('https://postdot.example.com/')

function setUp(redirectUri = `https://${'a'.repeat(32)}.chromiumapp.org/`) {
    const state = {
        now: 1_000_000,
        revokedAt: null as number | null,
        person: 'ada' as string | null,
    }
    const frames = createStudioFrames({
        store: {
            getGrant: async id =>
                id === 'grant'
                    ? ({
                          id,
                          clientId: 'c',
                          userId: 'ada',
                          projectIds: ['p'],
                          revokedAt: state.revokedAt,
                      } as unknown as OAuthGrantRecord)
                    : null,
            getClient: async () =>
                ({ redirectUris: [redirectUri] }) as unknown as OAuthClientRecord,
        },
        secret: 'a secret of this server',
        personOf: async () => state.person,
        now: () => state.now,
    })
    const asked = (cookie: string) =>
        frames.originOf(
            new Request('https://postdot.example.com/dashboard', {
                headers: { cookie: `other=1; ${studioFrameCookieName}=${cookie}` },
            })
        )
    return { frames, state, asked }
}

test('knows the extension that was approved from any other', () => {
    const chromiumReturn = `https://${'a'.repeat(32)}.chromiumapp.org/`
    expect(isApprovedExtension(chromium, [chromiumReturn])).toBe(true)
    expect(isApprovedExtension(firefox, [firefoxReturn])).toBe(true)
    // Another extension, a web page, a client that is no extension, an address with more in it.
    for (const [origin, redirect] of [
        [`chrome-extension://${'b'.repeat(32)}`, chromiumReturn],
        [firefox, chromiumReturn],
        ['https://evil.example', firefoxReturn],
        [firefox, 'http://localhost:3334/callback'],
        [`${firefox} https://evil.example`, firefoxReturn],
        [`${firefox}; script-src *`, firefoxReturn],
    ] as const)
        expect(isApprovedExtension(origin, [redirect])).toBe(false)
})

test('a ticket opens Studio in that extension, until it is disconnected', async () => {
    const { frames, state, asked } = setUp()
    const ticket = await frames.ticket('grant', chromium)
    const opened = await frames.open(ticket!, request)
    expect(opened).toMatchObject({ origin: chromium, projectId: 'p' })
    state.now += 60 * 60_000
    expect(await asked(opened!.cookie)).toBe(chromium)
    state.revokedAt = state.now
    expect(await asked(opened!.cookie)).toBeNull()
})

test('refuses what it did not sign, what is too old and what serves another purpose', async () => {
    const { frames, state, asked } = setUp()
    expect(await frames.ticket('grant', 'https://evil.example')).toBeNull()
    expect(await frames.ticket('nobody', chromium)).toBeNull()
    const ticket = (await frames.ticket('grant', chromium))!
    const { cookie } = (await frames.open(ticket, request))!
    expect(await asked(ticket)).toBeNull()
    expect(await frames.open(cookie, request)).toBeNull()
    const [payload, signature] = cookie.split('.')
    const forged = Buffer.from(JSON.stringify(['grant', firefox, state.now + 1e9])).toString(
        'base64url'
    )
    for (const wrong of ['', 'x', payload!, `${forged}.${signature}`, `${cookie}.x`])
        expect(await asked(wrong)).toBeNull()
    state.now += 61_000
    expect(await frames.open(ticket, request)).toBeNull()
})

test('the extension of one person never holds the Studio of another', async () => {
    const { frames, state, asked } = setUp()
    const ticket = (await frames.ticket('grant', chromium))!
    // Nobody yet: they sign in inside the panel.
    state.person = null
    const { cookie } = (await frames.open(ticket, request))!
    expect(await asked(cookie)).toBe(chromium)
    state.person = 'mallory'
    expect(await frames.open(ticket, request)).toBeNull()
    expect(await asked(cookie)).toBeNull()
    state.person = 'ada'
    expect(await asked(cookie)).toBe(chromium)
})
