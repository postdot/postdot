// The phone app opens these Studio pages in the phone's browser, then waits for its own address.

/** Tells the app that signing in was approved. The code opens nothing without the app's secret. */
export const appSignedInUrl = (code: string) =>
    `postdot://signed-in?${new URLSearchParams({ code }).toString()}`

export const appPasskeyAddedUrl = 'postdot://passkey-added'

/** The base64url form of a SHA-256 digest: what the app sends in place of its secret. */
export const isAppChallenge = (value: unknown): value is string =>
    typeof value === 'string' && /^[A-Za-z0-9_-]{43}$/u.test(value)

export type SignInWay = 'passkey' | 'sso'

export const signInWay = (value: unknown): SignInWay | undefined =>
    value === 'passkey' || value === 'sso' ? value : undefined
