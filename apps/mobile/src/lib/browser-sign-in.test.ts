import { describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import { redirectSystemPath } from '../app/+native-intent'
import { askPasswordReset, resetProblem } from './account'
import { MobileApiError } from './api'
import {
    addPasskeyWithBrowser,
    passwordOnly,
    readSignInWays,
    signInWaysOf,
    signInWithBrowser,
    type PhoneBrowser,
} from './browser-sign-in'

const SERVER = 'https://postdot.example.com'
const SECRET = 's'.repeat(43)

/** A browser that comes back with one address, and remembers what it opened. */
function browserThat(answer: string | null) {
    const opened: string[] = []
    const browser: PhoneBrowser = {
        open: async (url, returnUrl) => {
            opened.push(url)
            expect(answer === null || answer.startsWith(returnUrl)).toBe(true)
            return answer
        },
        secret: () => SECRET,
        digest: async text => createHash('sha256').update(text).digest('base64url'),
    }
    return { browser, opened }
}

/** A server that gives one answer, and remembers what it was sent. */
function serverThat(answer: () => Response) {
    const sent: { url: string; body: unknown }[] = []
    const fetcher = (async (input: string, init?: RequestInit) => {
        sent.push({ url: input, body: init?.body ? JSON.parse(String(init.body)) : null })
        return answer()
    }) as unknown as typeof fetch
    return { fetcher, sent }
}

describe('what a server offers besides a password', () => {
    it('reads the identity provider and where passkeys work', () => {
        expect(
            signInWaysOf({ studioUrl: SERVER, singleSignOn: { providerId: 'x', label: 'Acme' } })
        ).toEqual({ studioUrl: SERVER, passkeys: true, provider: 'Acme', firstAccount: null })
        // No browser offers a passkey on a page without encryption.
        expect(
            signInWaysOf({ studioUrl: 'http://192.168.1.20:3000', singleSignOn: null })
        ).toMatchObject({ passkeys: false, provider: null })
    })

    it('knows that nobody has an account yet, and whether the first takes a token', () => {
        const first = (status: object) => signInWaysOf(status).firstAccount
        expect(first({ studioUrl: SERVER, firstRun: true, bootstrapMode: 'token_required' })).toBe(
            'token'
        )
        expect(first({ studioUrl: SERVER, firstRun: true, bootstrapMode: 'open' })).toBe('open')
        // An older server does not say where its Studio is.
        expect(first({ firstRun: true, bootstrapMode: 'token_required' })).toBe('token')
        // Test servers go on accepting accounts after the first.
        expect(first({ studioUrl: SERVER, firstRun: false, bootstrapMode: 'open' })).toBeNull()
    })

    it('leaves the password alone for an older server, or one that does not answer', async () => {
        expect(signInWaysOf({ singleSignOn: { label: 'Acme' } })).toEqual(passwordOnly)
        const down = (async () => {
            throw new TypeError('Network request failed')
        }) as unknown as typeof fetch
        expect(await readSignInWays(SERVER, down)).toEqual(passwordOnly)
    })
})

describe('signing in through the browser', () => {
    it('sends the digest of its secret, then trades the code and the secret for a session', async () => {
        const { browser, opened } = browserThat('postdot://signed-in?code=abc_1-2')
        const { fetcher, sent } = serverThat(() =>
            Response.json(
                { user: { email: 'me@example.com' } },
                { headers: { 'set-cookie': '__Secure-better-auth.session_token=t.s; Path=/' } }
            )
        )
        expect(await signInWithBrowser(SERVER, SERVER, 'passkey', browser, fetcher)).toEqual({
            cookie: '__Secure-better-auth.session_token=t.s',
            email: 'me@example.com',
        })
        const page = new URL(opened[0]!)
        expect(page.pathname).toBe('/app-sign-in')
        expect(page.searchParams.get('with')).toBe('passkey')
        expect(page.searchParams.get('challenge')).toBe(
            createHash('sha256').update(SECRET).digest('base64url')
        )
        expect(opened[0]).not.toContain(SECRET)
        expect(sent).toEqual([
            {
                url: `${SERVER}/api/auth/app-sign-in/finish`,
                body: { code: 'abc_1-2', codeVerifier: SECRET },
            },
        ])
    })

    it('does nothing when the browser is closed', async () => {
        const { fetcher, sent } = serverThat(() => Response.json({}))
        const { browser } = browserThat(null)
        expect(await signInWithBrowser(SERVER, SERVER, 'sso', browser, fetcher)).toBeNull()
        expect(sent).toEqual([])
    })

    it('says why a code is refused', async () => {
        const { browser } = browserThat('postdot://signed-in?code=old')
        const { fetcher } = serverThat(() =>
            Response.json({ code: 'APP_SIGN_IN_EXPIRED', message: 'Expired' }, { status: 400 })
        )
        const refused = signInWithBrowser(SERVER, SERVER, 'sso', browser, fetcher)
        await expect(refused).rejects.toMatchObject({ code: 'APP_SIGN_IN_EXPIRED' })
    })

    it('adds a passkey under the name of the phone', async () => {
        const done = browserThat('postdot://passkey-added')
        expect(await addPasskeyWithBrowser(SERVER, 'Pixel 9', done.browser)).toBe(true)
        expect(new URL(done.opened[0]!).searchParams.get('name')).toBe('Pixel 9')
        expect(await addPasskeyWithBrowser(SERVER, '', browserThat(null).browser)).toBe(false)
    })
})

describe('the address the browser comes back with', () => {
    it('opens no screen, and every other link still does', () => {
        const answer = 'postdot://signed-in?code=abc'
        expect(redirectSystemPath({ path: answer, initial: false })).toBeNull()
        expect(redirectSystemPath({ path: answer, initial: true })).toBe('/')
        const post = 'postdot:///dashboard/projects/p/posts/q'
        expect(redirectSystemPath({ path: post, initial: false })).toBe(post)
        const lookalike = 'postdot://signed-in-tips'
        expect(redirectSystemPath({ path: lookalike, initial: false })).toBe(lookalike)
    })
})

describe('a forgotten password', () => {
    it('asks for a link that opens Studio', async () => {
        const { fetcher, sent } = serverThat(() => Response.json({ status: true }))
        await askPasswordReset(SERVER, SERVER, 'me@example.com', fetcher)
        expect(sent).toEqual([
            {
                url: `${SERVER}/api/auth/request-password-reset`,
                body: { email: 'me@example.com', redirectTo: `${SERVER}/reset-password` },
            },
        ])
    })

    it('says when the server sends no email', () => {
        expect(resetProblem(new MobileApiError(400, 'RESET_PASSWORD_DISABLED', ''))).toBe(
            'auth_password_reset_unavailable'
        )
        expect(resetProblem(new Error('offline'))).toBe('api_action_unfinished')
    })
})
