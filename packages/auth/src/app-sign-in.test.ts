import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { createHash } from 'node:crypto'

import { createAccessStore } from '@postdot/db'
import { closeTestDatabase, openTestDatabase } from '@postdot/db/testing'

import { createAuth } from './index'

const baseURL = 'http://localhost:3000'
const verifier = 'v'.repeat(43)
const codeChallenge = createHash('sha256').update(verifier).digest('base64url')

let auth: ReturnType<typeof createAuth>
let database: Awaited<ReturnType<typeof openTestDatabase>>['database']
let browser: string

const cookieOf = (response: Response) =>
    response.headers
        .getSetCookie()
        .map(entry => entry.split(';', 1)[0]!)
        .find(pair => pair.includes('.session_token=')) ?? ''

const post = (path: string, body: unknown, cookie?: string) =>
    auth.handler(
        new Request(`${baseURL}/api/auth/${path}`, {
            method: 'POST',
            headers: {
                'content-type': 'application/json',
                origin: baseURL,
                ...(cookie === undefined ? {} : { cookie }),
            },
            body: JSON.stringify(body),
        })
    )

const sessionOf = async (cookie: string) =>
    (await (
        await auth.handler(new Request(`${baseURL}/api/auth/get-session`, { headers: { cookie } }))
    ).json()) as { user: { email: string } } | null

const approve = async () => {
    const response = await post('app-sign-in/approve', { codeChallenge }, browser)
    expect(response.status).toBe(200)
    return ((await response.json()) as { code: string }).code
}

beforeEach(async () => {
    ;({ database } = await openTestDatabase())
    auth = createAuth(database, {
        baseURL,
        secret: 'postdot-test-secret-with-at-least-32-characters',
        access: createAccessStore(database),
    })
    browser = cookieOf(
        await post('sign-up/email', {
            email: 'phone@postdot.local',
            name: 'Phone owner',
            password: 'correct-horse-battery-staple',
        })
    )
})

afterEach(() => closeTestDatabase(database))

describe('signing the app in through the browser', () => {
    it('gives the phone a session of its own', async () => {
        const answer = await post('app-sign-in/finish', {
            code: await approve(),
            codeVerifier: verifier,
        })
        expect(answer.status).toBe(200)
        expect(await answer.json()).toMatchObject({ user: { email: 'phone@postdot.local' } })
        const phone = cookieOf(answer)
        expect(phone).not.toBe('')
        expect(phone).not.toBe(browser)

        // Signing out of the browser leaves the phone signed in.
        expect((await post('sign-out', {}, browser)).status).toBe(200)
        expect(await sessionOf(browser)).toBeNull()
        expect((await sessionOf(phone))?.user.email).toBe('phone@postdot.local')
    })

    it('opens nothing twice', async () => {
        const code = await approve()
        expect((await post('app-sign-in/finish', { code, codeVerifier: verifier })).status).toBe(
            200
        )
        const again = await post('app-sign-in/finish', { code, codeVerifier: verifier })
        expect(again.status).toBe(400)
        expect(cookieOf(again)).toBe('')
    })

    it('refuses a code without the secret of the app that asked, and burns it', async () => {
        const code = await approve()
        const thief = await post('app-sign-in/finish', { code, codeVerifier: 'x'.repeat(43) })
        expect(thief.status).toBe(400)
        expect(cookieOf(thief)).toBe('')
        const late = await post('app-sign-in/finish', { code, codeVerifier: verifier })
        expect(late.status).toBe(400)
        expect(await late.json()).toMatchObject({ code: 'APP_SIGN_IN_EXPIRED' })
    })

    it('refuses a code after its two minutes', async () => {
        const code = await approve()
        await database.sql
            .statement<void, [at: number]>('update verification set expires_at = ?1')
            .run(Date.now() - 1)
        expect((await post('app-sign-in/finish', { code, codeVerifier: verifier })).status).toBe(
            400
        )
    })

    it('needs a signed-in person, and a digest that is one', async () => {
        expect((await post('app-sign-in/approve', { codeChallenge })).status).toBe(401)
        expect(
            (await post('app-sign-in/approve', { codeChallenge: 'short' }, browser)).status
        ).toBe(400)
    })
})
