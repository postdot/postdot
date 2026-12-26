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

/** The app cannot know the address of this server, so the page says it with the invitation. */
export function appInvitationUrl(
    server: string,
    invitation: Readonly<Record<'token' | 'invitationId' | 'projectId', string | undefined>>
): string {
    const search = new URLSearchParams({ server })
    for (const [name, value] of Object.entries(invitation))
        if (value !== undefined) search.set(name, value)
    return `postdot://invite?${search.toString()}`
}

/** Where the app can be installed today. Elsewhere its address opens an error. */
export const hasApp = (userAgent: string): boolean => userAgent.includes('Android')
