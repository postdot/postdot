import { normalizeServerUrl } from '@postdot/core/server-url'

import { fetchWithTimeout, finishBrowserSignIn, REQUEST_TIMEOUT_MS } from './api'
import type { EmailSignInResult } from './api'

/**
 * Passkeys and single sign-on, through the browser of the phone (SPEC-015).
 *
 * A passkey belongs to the address of the installation. Android and iOS let an app use one only
 * when that address vouches for the app, and iOS wants the addresses listed when the app is built.
 * Nobody can list the servers people install Postdot on, so the browser does it: Studio signs the
 * person in, then gives the app a code that only the secret kept here can use.
 */

export type BrowserWay = 'passkey' | 'sso'

/** What a server offers besides a password. */
export interface SignInWays {
    /** Where its Studio opens. Null for a server older than this way of signing in. */
    readonly studioUrl: string | null
    readonly passkeys: boolean
    /** The name of its identity provider, when it has one. */
    readonly provider: string | null
    /** Nobody has an account yet: whether making the first one takes the token of the installation. */
    readonly firstAccount: 'open' | 'token' | null
}

export const passwordOnly: SignInWays = {
    studioUrl: null,
    passkeys: false,
    provider: null,
    firstAccount: null,
}

/** Browsers offer passkeys on a secure page, or on the machine itself. */
function allowsPasskeys(studioUrl: string): boolean {
    const { protocol, hostname } = new URL(studioUrl)
    return protocol === 'https:' || hostname === 'localhost'
}

export function signInWaysOf(status: unknown): SignInWays {
    const { studioUrl, singleSignOn, firstRun, bootstrapMode } = (status ?? {}) as {
        readonly firstRun?: unknown
        readonly bootstrapMode?: unknown
        readonly studioUrl?: unknown
        readonly singleSignOn?: { readonly label?: unknown } | null
    }
    const studio = typeof studioUrl === 'string' ? normalizeServerUrl(studioUrl) : null
    const firstAccount =
        firstRun !== true ? null : bootstrapMode === 'token_required' ? 'token' : 'open'
    if (studio === null) return { ...passwordOnly, firstAccount }
    const label = singleSignOn?.label
    return {
        studioUrl: studio,
        passkeys: allowsPasskeys(studio),
        provider: typeof label === 'string' && label !== '' ? label : null,
        firstAccount,
    }
}

/** A server that does not answer leaves the password, whose own errors say what is wrong. */
export async function readSignInWays(
    serverUrl: string,
    fetcher: typeof fetch = fetch
): Promise<SignInWays> {
    try {
        const response = await fetchWithTimeout(
            fetcher,
            `${serverUrl}/api/instance/status`,
            { method: 'GET', credentials: 'omit', redirect: 'error' },
            REQUEST_TIMEOUT_MS
        )
        return response.ok ? signInWaysOf(await response.json()) : passwordOnly
    } catch {
        return passwordOnly
    }
}

const SIGNED_IN = 'postdot://signed-in'
const PASSKEY_ADDED = 'postdot://passkey-added'

/** Addresses the browser comes back with. The page that waits reads them; they open no screen. */
export const isBrowserReturn = (url: string): boolean =>
    [SIGNED_IN, PASSKEY_ADDED].some(address => url === address || url.startsWith(`${address}?`))

/** What the phone does for the hand-off. */
export interface PhoneBrowser {
    /** Opens a page and gives the address it came back with, or null when it was closed. */
    readonly open: (url: string, returnUrl: string) => Promise<string | null>
    /** 32 random bytes, in base64url. */
    readonly secret: () => string
    /** SHA-256, in base64url. */
    readonly digest: (text: string) => Promise<string>
}

/** Null when the person closed the browser before the end. */
export async function signInWithBrowser(
    serverUrl: string,
    studioUrl: string,
    way: BrowserWay,
    browser: PhoneBrowser,
    fetcher: typeof fetch = fetch
): Promise<EmailSignInResult | null> {
    const verifier = browser.secret()
    const search = new URLSearchParams({ challenge: await browser.digest(verifier), with: way })
    const answer = await browser.open(`${studioUrl}/app-sign-in?${search.toString()}`, SIGNED_IN)
    const code = /[?&]code=([A-Za-z0-9_-]+)/u.exec(answer ?? '')?.[1]
    return code === undefined ? null : finishBrowserSignIn(serverUrl, code, verifier, fetcher)
}

/** True when the browser says that a passkey was added. */
export async function addPasskeyWithBrowser(
    studioUrl: string,
    name: string,
    browser: Pick<PhoneBrowser, 'open'>
): Promise<boolean> {
    const search = name === '' ? '' : `?${new URLSearchParams({ name }).toString()}`
    return (await browser.open(`${studioUrl}/app-passkey${search}`, PASSKEY_ADDED)) !== null
}
