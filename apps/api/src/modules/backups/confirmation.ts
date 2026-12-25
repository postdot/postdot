import type { PostdotAuth } from '@postdot/auth'

import { FixedWindowRateLimiter } from '../rate-limit'

/** How somebody who has no password proves they are at the keyboard: they just signed in. */
const recentSignInMs = 10 * 60_000
const attempts = 5
const attemptWindowMs = 5 * 60_000

export type ConfirmationRefusal =
    | 'wrong_password'
    | 'too_many_attempts'
    /** Signed in without a password, too long ago. */
    | 'sign_in_again'

/**
 * A backup holds every account and message, and a restore replaces them: a session left open
 * on a desk is not enough for either.
 */
export function createIdentityConfirmation(
    auth: Pick<PostdotAuth, 'api'>,
    now: () => number = Date.now
) {
    const limiter = new FixedWindowRateLimiter(attempts, attemptWindowMs)

    async function hasPassword(headers: Headers): Promise<boolean> {
        const accounts = await auth.api.listUserAccounts({ headers })
        return accounts.some(account => account.providerId === 'credential')
    }

    return {
        async method(headers: Headers): Promise<'password' | 'recent_sign_in'> {
            return (await hasPassword(headers)) ? 'password' : 'recent_sign_in'
        },

        async refuse(input: {
            readonly userId: string
            readonly signedInAt: Date
            readonly headers: Headers
            readonly password: string | undefined
        }): Promise<ConfirmationRefusal | null> {
            if (!(await hasPassword(input.headers)))
                return now() - input.signedInAt.getTime() <= recentSignInMs ? null : 'sign_in_again'
            if (!limiter.allow(input.userId, now())) return 'too_many_attempts'
            try {
                await auth.api.verifyPassword({
                    body: { password: input.password ?? '' },
                    headers: input.headers,
                })
                return null
            } catch (error) {
                // Better Auth answers a wrong password with a client error; others are ours.
                if ((error as { readonly statusCode?: unknown }).statusCode === 400)
                    return 'wrong_password'
                throw error
            }
        },
    }
}

export type IdentityConfirmation = ReturnType<typeof createIdentityConfirmation>
