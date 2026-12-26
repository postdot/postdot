import { expect, it } from 'bun:test'

import { appInvitationUrl, hasApp } from './app-hand-off'

const SERVER = 'http://192.168.1.20:3000'

it('hands an invitation to the app with the server it is for', () => {
    const given = (url: string) => Object.fromEntries(new URL(url).searchParams.entries())
    const invited = appInvitationUrl(SERVER, {
        token: undefined,
        invitationId: 'i 1',
        projectId: undefined,
    })
    expect(invited).toStartWith('postdot://invite?')
    expect(given(invited)).toEqual({ server: SERVER, invitationId: 'i 1' })
})

it('offers the app only where it can be installed', () => {
    expect(hasApp('Mozilla/5.0 (Linux; Android 16; Pixel 9) Chrome/140 Mobile')).toBe(true)
    expect(hasApp('Mozilla/5.0 (iPhone; CPU iPhone OS 19_0 like Mac OS X) Safari')).toBe(false)
    expect(hasApp('Mozilla/5.0 (X11; Linux x86_64) Chrome/140')).toBe(false)
})
