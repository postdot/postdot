import { afterEach, describe, expect, it } from 'bun:test'

import { MobileApiError } from './api'
import {
    acceptInvitation,
    acceptRefusal,
    accountExists,
    createAccount,
    createFirstAccount,
    heldLink,
    holdLink,
    invitationIn,
    invitationOfRoute,
    invitedEmailRefusal,
    newAccountRefusal,
    onHeldLink,
    parseJoinLink,
    readInvitedEmail,
    routeOfInvitation,
} from './join'

const SERVER = 'https://postdot.example.com'
const COOKIE = 'postdot.session_token=abc.def'

/** A server that gives one answer, and remembers what it was sent. */
function serverThat(answer: () => Response) {
    const sent: { url: string; headers: Record<string, string>; body: unknown }[] = []
    const fetcher = (async (url: string, init?: RequestInit) => {
        sent.push({
            url,
            headers: { ...(init?.headers as Record<string, string>) },
            body: init?.body ? JSON.parse(String(init.body)) : null,
        })
        return answer()
    }) as unknown as typeof fetch
    return { fetcher, sent }
}
const signedUp = () =>
    Response.json(
        { user: { email: 'ada@example.com' } },
        { headers: { 'set-cookie': `${COOKIE}; Path=/; HttpOnly` } }
    )
const refusal = async (work: Promise<unknown>) =>
    work.then(
        () => null,
        (error: unknown) => error
    )

afterEach(() => holdLink(null))

describe('the links that let somebody in', () => {
    it('reads the invitations Studio and the app write', () => {
        expect(parseJoinLink(` ${SERVER}/invite?token=t%2B1 `)).toEqual({
            serverUrl: SERVER,
            join: { kind: 'installation', token: 't+1' },
        })
        expect(
            parseJoinLink(`${SERVER}/invite?invitationId=i1&organizationId=o1&projectId=p1`)
        ).toEqual({
            serverUrl: SERVER,
            join: { kind: 'workspace', invitationId: 'i1', projectId: 'p1' },
        })
        expect(parseJoinLink('postdot.example.com/invite/?invitationId=i1')).toEqual({
            serverUrl: SERVER,
            join: { kind: 'workspace', invitationId: 'i1', projectId: null },
        })
    })

    it('reads the setup link of an installer, whose token follows the #', () => {
        expect(parseJoinLink(`${SERVER}/setup#token=secret`)).toEqual({
            serverUrl: SERVER,
            join: { kind: 'setup', token: 'secret' },
        })
        // Somebody already signed in has no use for it.
        expect(invitationIn(`${SERVER}/setup#token=secret`)).toBeNull()
    })

    it('refuses what is not one, and a server the app would not talk to', () => {
        for (const text of [
            '',
            SERVER,
            `${SERVER}/invite`,
            `${SERVER}/setup`,
            `${SERVER}/dashboard?token=t`,
            'http://postdot.example.com/invite?token=t',
            'https://postdot.example.com@evil.example/invite?token=t',
            'javascript:alert(1)',
        ])
            expect(parseJoinLink(text)).toBeNull()
    })

    it('says the same thing once handed over by Studio', () => {
        for (const url of [
            `${SERVER}/invite?token=t`,
            `${SERVER}/invite?invitationId=i&projectId=p`,
        ]) {
            const link = invitationIn(url)!
            expect(invitationOfRoute(routeOfInvitation(link).params)).toEqual(link)
        }
        expect(invitationOfRoute({ server: 'http://evil.example', token: 't' })).toBeNull()
        expect(invitationOfRoute({ token: 't' })).toBeNull()
    })

    it('waits for the page where somebody signs in', () => {
        const seen: unknown[] = []
        const stop = onHeldLink(() => seen.push(heldLink()))
        const link = parseJoinLink(`${SERVER}/invite?token=t`)
        holdLink(link)
        holdLink(null)
        stop()
        holdLink(link)
        expect(seen).toEqual([link, null])
    })
})

describe('coming in', () => {
    it('gives the first account the token of the installation, and signs in with it', async () => {
        const { fetcher, sent } = serverThat(signedUp)
        const account = { name: ' Ada ', email: ' ada@example.com ', password: ' long enough ' }
        expect(await createFirstAccount(SERVER, account, ' secret ', fetcher)).toEqual({
            cookie: COOKIE,
            email: 'ada@example.com',
        })
        expect(sent[0]).toMatchObject({
            url: `${SERVER}/api/instance/bootstrap`,
            headers: { 'x-postdot-bootstrap-token': 'secret', origin: SERVER },
            body: { name: 'Ada', email: 'ada@example.com', password: ' long enough ' },
        })
        await createFirstAccount(SERVER, account, '', fetcher)
        expect(sent[1]!.headers).not.toHaveProperty('x-postdot-bootstrap-token')
    })

    it('reads who was invited, makes the account, then takes the invitation as that person', async () => {
        const preview = serverThat(() => Response.json({ targetEmail: 'ada@example.com' }))
        expect(await readInvitedEmail(SERVER, 'a/b', preview.fetcher)).toBe('ada@example.com')
        expect(preview.sent[0]!.url).toBe(`${SERVER}/api/access/invitations/a%2Fb`)

        const { fetcher, sent } = serverThat(signedUp)
        const account = { name: 'Ada', email: 'ada@example.com', password: 'long enough' }
        const { cookie } = await createAccount(SERVER, account, fetcher)
        await acceptInvitation(SERVER, cookie, { kind: 'installation', token: 't' }, fetcher)
        await acceptInvitation(
            SERVER,
            cookie,
            { kind: 'workspace', invitationId: 'i', projectId: null },
            fetcher
        )
        expect(sent.map(({ url, body }) => [url.slice(SERVER.length), body])).toEqual([
            ['/api/auth/sign-up/email', account],
            ['/api/access/invitations/accept', { token: 't' }],
            ['/api/auth/organization/accept-invitation', { invitationId: 'i' }],
        ])
        expect(sent.slice(1).map(({ headers }) => headers.cookie)).toEqual([COOKIE, COOKIE])
    })

    it('says why it did not work', async () => {
        const said = async (status: number, body: object) => {
            const { fetcher } = serverThat(() => Response.json(body, { status }))
            return refusal(
                createAccount(SERVER, { name: 'A', email: 'a@b.c', password: 'x' }, fetcher)
            )
        }
        const exists = await said(422, { code: 'USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL' })
        expect(accountExists(exists)).toBe(true)
        expect(newAccountRefusal(exists)).toBe('auth_already_have_account')
        // Nobody invited this address.
        expect(newAccountRefusal(await said(400, { code: 'FAILED_TO_CREATE_USER' }))).toBe(
            'access_invalid_invitation'
        )
        expect(
            newAccountRefusal(await said(403, { error: { code: 'invalid_bootstrap_token' } }))
        ).toBe('auth_setup_invalid_bootstrap_token')
        expect(newAccountRefusal(await said(409, { error: { code: 'already_claimed' } }))).toBe(
            'auth_setup_unavailable'
        )
        expect(newAccountRefusal(new MobileApiError(0, 'timeout', ''))).toBe('api_request_failed')

        const other = new MobileApiError(403, 'YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION', '')
        expect(acceptRefusal(other)).toBe('access_invalid_invitation')
        // A server that does not answer says nothing about the invitation.
        expect(acceptRefusal(new MobileApiError(503, 'x', ''))).toBe('api_request_failed')
        expect(invitedEmailRefusal(new MobileApiError(404, 'invalid_invitation', ''))).toBe(
            'auth_invitation_invalid_description'
        )
        expect(invitedEmailRefusal(new MobileApiError(0, 'timeout', ''))).toBe('api_request_failed')
    })
})
