import { normalizeServerUrl } from '@postdot/core/server-url'

import {
    fetchWithTimeout,
    isUnanswered,
    MobileApiError,
    parseApiError,
    postAuth,
    postToServer,
    REQUEST_TIMEOUT_MS,
    signedIn,
    type EmailSignInResult,
} from './api'
import { refusalWord } from './refusals'
import { studioKey, type StudioMessageKey } from './studio-messages'

/**
 * Coming in by a link: an invitation, or the first account of a new installation.
 *
 * The links open Studio, at an address nobody knows when the app is built, so no phone gives them
 * to the app by itself. Studio's page hands an invitation over (`postdot://invite`), and any of
 * these links can be pasted where the app asks for a server.
 */

export type Invitation =
    | { readonly kind: 'installation'; readonly token: string }
    /** Of a workspace, or of one of its projects. */
    | {
          readonly kind: 'workspace'
          readonly invitationId: string
          readonly projectId: string | null
      }

/** What a link brings besides its server. */
export type Join = Invitation | { readonly kind: 'setup'; readonly token: string }

export interface JoinLink<What extends Join = Join> {
    readonly serverUrl: string
    readonly join: What
}

const word = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' && value.length <= 512 ? value.trim() : null

function invitationOf(given: Readonly<Record<string, unknown>>): Invitation | null {
    const invitationId = word(given.invitationId)
    if (invitationId !== null)
        return { kind: 'workspace', invitationId, projectId: word(given.projectId) }
    const token = word(given.token)
    return token === null ? null : { kind: 'installation', token }
}

/** The link somebody typed or pasted, or null when it is not one of these. */
export function parseJoinLink(text: string): JoinLink | null {
    const trimmed = text.trim()
    let url: URL
    try {
        url = new URL(/^https?:\/\//iu.test(trimmed) ? trimmed : `https://${trimmed}`)
    } catch {
        return null
    }
    if (url.username !== '' || url.password !== '') return null
    const serverUrl = normalizeServerUrl(url.origin)
    if (serverUrl === null) return null
    const path = url.pathname.replace(/\/+$/u, '')
    if (path === '/invite') {
        const join = invitationOf(Object.fromEntries(url.searchParams.entries()))
        return join === null ? null : { serverUrl, join }
    }
    if (path !== '/setup') return null
    const token = word(new URLSearchParams(url.hash.slice(1)).get('token'))
    return token === null ? null : { serverUrl, join: { kind: 'setup', token } }
}

export function invitationIn(text: string): JoinLink<Invitation> | null {
    const link = parseJoinLink(text)
    return link === null || link.join.kind === 'setup'
        ? null
        : { serverUrl: link.serverUrl, join: link.join }
}

/** The invitation Studio handed over, from the address that opened the app. */
export function invitationOfRoute(
    given: Readonly<Record<string, unknown>>
): JoinLink<Invitation> | null {
    const server = word(given.server)
    const serverUrl = server === null ? null : normalizeServerUrl(server)
    const join = invitationOf(given)
    return serverUrl === null || join === null ? null : { serverUrl, join }
}

export const routeOfInvitation = ({ serverUrl, join }: JoinLink<Invitation>) =>
    ({
        pathname: '/invite',
        params: {
            server: serverUrl,
            ...(join.kind === 'installation'
                ? { token: join.token }
                : {
                      invitationId: join.invitationId,
                      ...(join.projectId === null ? {} : { projectId: join.projectId }),
                  }),
        },
    }) as const

let held: JoinLink | null = null
const listeners = new Set<() => void>()

/** Keeps a link for the page where somebody signs in. In memory alone: it lets a person in. */
export function holdLink(link: JoinLink | null): void {
    held = link
    for (const listener of listeners) listener()
}
export const heldLink = (): JoinLink | null => held
export function onHeldLink(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

const refused = {
    invitation: studioKey('access_invalid_invitation'),
    gone: studioKey('auth_invitation_invalid_description'),
    exists: studioKey('auth_already_have_account'),
    claimed: studioKey('auth_setup_unavailable'),
    token: studioKey('auth_setup_invalid_bootstrap_token'),
}

/** The address an invitation to the installation was sent to. */
export async function readInvitedEmail(
    serverUrl: string,
    token: string,
    fetcher: typeof fetch = fetch
): Promise<string> {
    const response = await fetchWithTimeout(
        fetcher,
        `${serverUrl}/api/access/invitations/${encodeURIComponent(token)}`,
        { method: 'GET', credentials: 'omit', redirect: 'error' },
        REQUEST_TIMEOUT_MS
    )
    const body = (await response.json().catch(() => null)) as { targetEmail?: unknown } | null
    if (!response.ok) throw parseApiError(response.status, body)
    if (typeof body?.targetEmail !== 'string') throw new MobileApiError(200, 'empty_response', '')
    return body.targetEmail
}

export const invitedEmailRefusal = (error: unknown): StudioMessageKey =>
    error instanceof MobileApiError && error.status === 404 ? refused.gone : refusalWord(error)

export interface NewAccount {
    readonly name: string
    readonly email: string
    readonly password: string
}

const trimmed = ({ name, email, password }: NewAccount) => ({
    name: name.trim(),
    email: email.trim(),
    password,
})

/** The server opens an account only to an address that was invited. */
export async function createAccount(
    serverUrl: string,
    account: NewAccount,
    fetcher: typeof fetch = fetch
): Promise<EmailSignInResult> {
    const body = trimmed(account)
    return signedIn(await postAuth(serverUrl, 'sign-up/email', body, null, fetcher), body.email)
}

/** The account that takes charge of a new installation. */
export async function createFirstAccount(
    serverUrl: string,
    account: NewAccount,
    /** Printed when the installation started, for one that asks for it. */
    token: string,
    fetcher: typeof fetch = fetch
): Promise<EmailSignInResult> {
    const body = trimmed(account)
    const headers: Record<string, string> =
        token.trim() === '' ? {} : { 'x-postdot-bootstrap-token': token.trim() }
    return signedIn(
        await postToServer(serverUrl, '/api/instance/bootstrap', body, headers, fetcher),
        body.email
    )
}

export const accountExists = (error: unknown): boolean =>
    error instanceof MobileApiError && error.code.startsWith('USER_ALREADY_EXISTS')

/** Why no account was made, for somebody invited or for the first person. */
export function newAccountRefusal(error: unknown): StudioMessageKey {
    if (!(error instanceof MobileApiError) || isUnanswered(error)) return refusalWord(error)
    if (accountExists(error)) return refused.exists
    if (error.code === 'invalid_bootstrap_token') return refused.token
    if (error.code === 'already_claimed') return refused.claimed
    // The server says no more than this to an address that nobody invited.
    if (error.code === 'FAILED_TO_CREATE_USER') return refused.invitation
    return refusalWord(error)
}

/** Only a session accepts one: an API key acts for somebody who is already in. */
export async function acceptInvitation(
    serverUrl: string,
    cookie: string,
    invitation: Invitation,
    fetcher: typeof fetch = fetch
): Promise<void> {
    if (invitation.kind === 'installation') {
        const { token } = invitation
        await postToServer(
            serverUrl,
            '/api/access/invitations/accept',
            { token },
            { cookie },
            fetcher
        )
        return
    }
    const { invitationId } = invitation
    await postAuth(serverUrl, 'organization/accept-invitation', { invitationId }, cookie, fetcher)
}

/** Of another address, already used, too old: the server tells these apart in English only. */
const refusedInvitations = new Set([
    'invalid_invitation',
    'INVITATION_NOT_FOUND',
    'YOU_ARE_NOT_THE_RECIPIENT_OF_THE_INVITATION',
])

export const acceptRefusal = (error: unknown): StudioMessageKey =>
    error instanceof MobileApiError && refusedInvitations.has(error.code)
        ? refused.invitation
        : refusalWord(error)
