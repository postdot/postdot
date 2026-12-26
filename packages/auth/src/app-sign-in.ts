import { createHash, timingSafeEqual } from 'node:crypto'

import { APIError, type BetterAuthPlugin } from 'better-auth'
import { createAuthEndpoint, sessionMiddleware } from 'better-auth/api'
import { setSessionCookie } from 'better-auth/cookies'
import { generateRandomString } from 'better-auth/crypto'

/** Long enough for the browser to hand over to the app, too short to be worth stealing. */
const codeLifetimeMs = 2 * 60 * 1_000

/** The base64url form of a SHA-256 digest. */
const challengePattern = /^[A-Za-z0-9_-]{43}$/u
/** RFC 7636 section 4.1. */
const verifierPattern = /^[A-Za-z0-9._~-]{43,128}$/u

const codePattern = /^[A-Za-z0-9_-]{1,128}$/u

function field(body: unknown, name: string, pattern: RegExp): string {
    const value = (body as Record<string, unknown> | null | undefined)?.[name]
    if (typeof value === 'string' && pattern.test(value)) return value
    throw new APIError('BAD_REQUEST', { code: 'VALIDATION_ERROR', message: `Invalid ${name}` })
}

const digest = (value: string) => createHash('sha256').update(value).digest('base64url')

const sameDigest = (left: string, right: string) => {
    const [a, b] = [Buffer.from(left), Buffer.from(right)]
    return a.length === b.length && timingSafeEqual(a, b)
}

const identifierOf = (code: string) => `app-sign-in-${digest(code)}`

const refused = () =>
    new APIError('BAD_REQUEST', {
        code: 'APP_SIGN_IN_EXPIRED',
        message: 'This sign-in is no longer valid. Start it again from the app.',
    })

/**
 * Signs the phone app in through the browser, where passkeys and the identity provider work for
 * any address a person installs Postdot on (SPEC-015).
 *
 * The app keeps a secret and opens Studio with its digest. Once the person is signed in there and
 * agrees, the browser gives the app a code. The code opens a session only together with the
 * secret, once, within two minutes: another app that catches it can do nothing with it. The phone
 * gets a session of its own, so signing out of one leaves the other.
 */
export function appSignIn() {
    return {
        id: 'postdot-app-sign-in',
        endpoints: {
            approveAppSignIn: createAuthEndpoint(
                '/app-sign-in/approve',
                {
                    method: 'POST',
                    use: [sessionMiddleware],
                },
                async context => {
                    const { session, user } = context.context.session
                    // An administrator acting as somebody else must not leave with a lasting session.
                    if ((session as { impersonatedBy?: string | null }).impersonatedBy)
                        throw new APIError('FORBIDDEN')
                    const challenge = field(context.body, 'codeChallenge', challengePattern)
                    const code = generateRandomString(43)
                    await context.context.internalAdapter.createVerificationValue({
                        identifier: identifierOf(code),
                        value: `${challenge}:${user.id}`,
                        expiresAt: new Date(Date.now() + codeLifetimeMs),
                    })
                    return context.json({ code })
                }
            ),
            finishAppSignIn: createAuthEndpoint(
                '/app-sign-in/finish',
                {
                    method: 'POST',
                },
                async context => {
                    const { internalAdapter } = context.context
                    const code = field(context.body, 'code', codePattern)
                    const codeVerifier = field(context.body, 'codeVerifier', verifierPattern)
                    // Taken before it is checked: a code is never tried twice.
                    const approved = await internalAdapter.consumeVerificationValue(
                        identifierOf(code)
                    )
                    if (!approved || approved.expiresAt.getTime() <= Date.now()) throw refused()
                    const [challenge = '', ...rest] = approved.value.split(':')
                    if (!sameDigest(digest(codeVerifier), challenge)) throw refused()
                    const user = await internalAdapter.findUserById(rest.join(':'))
                    if (!user) throw refused()
                    const session = await internalAdapter.createSession(user.id)
                    await setSessionCookie(context, { session, user })
                    return context.json({
                        user: { id: user.id, name: user.name, email: user.email },
                    })
                }
            ),
        },
        rateLimit: [{ pathMatcher: path => path === '/app-sign-in/finish', window: 60, max: 10 }],
    } satisfies BetterAuthPlugin
}
