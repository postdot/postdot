import { normalizeServerUrl } from '@postdot/core/server-url'

import { webAddress } from './capture'

/**
 * The connection to one Postdot: how it is approved, kept, renewed and ended (SPEC-031). Only the
 * person chooses the address, and nothing the server answers can change it.
 */
export interface Connection {
    readonly origin: string
    /** Where Studio opens, when it is served from another address. */
    readonly studio: string
    readonly clientId: string
    readonly registrationToken: string
    readonly accessToken: string
    readonly refreshToken: string
    readonly expiresAt: number
}

export type ConnectionProblem =
    | 'pair_invalid'
    | 'pair_https'
    | 'pair_permission'
    | 'pair_not_found'
    | 'pair_elsewhere'
    | 'pair_cancelled'
    | 'pair_failed'
    | 'session_ended'
    | 'offline'

export class ConnectionError extends Error {
    constructor(
        readonly problem: ConnectionProblem,
        /** The address a server gives as its own, for `pair_elsewhere`. */
        readonly address?: string
    ) {
        super(problem)
    }
}

export const connectionKey = 'connection'
/** The last address used, so connecting again does not ask for it. */
export const addressKey = 'address'

/** The tab lent to the Assistant (`lent-tab.ts`). It never outlives the connection. */
export const lentTabKey = 'lent'

/**
 * To read the files the Assistant puts in a page, and to lend it a tab. Everything else is done in
 * Studio, with the session of the person: what this extension holds cannot write nor publish.
 */
const scope = 'project:read browser:lend offline_access'

/** What the person decided about the Assistant (`settings.ts`). */
export const settingsKey = 'settings'
/** Set while the Assistant is stopped, until the person presses Resume. */
export const pausedKey = 'paused'
/** Set while the Assistant works in another browser of the person. */
export const elsewhereKey = 'elsewhere'

/** Reads an address typed by the person. */
export function serverOrigin(typed: string): string {
    const origin = normalizeServerUrl(typed)
    if (origin !== null) return origin
    throw new ConnectionError(/^\s*http:\/\//i.test(typed) ? 'pair_https' : 'pair_invalid')
}

/** The permission for one server. Its port is left out: the browser grants a whole host. */
export function permissionFor(origin: string): chrome.permissions.Permissions {
    const { protocol, hostname } = new URL(origin)
    return { origins: [`${protocol}//${hostname}/*`] }
}

/** Every call to the server: its origin alone, no cookies, no redirect to follow. */
export async function callServer(
    origin: string,
    path: string,
    init: RequestInit = {}
): Promise<Response> {
    try {
        return await fetch(`${origin}${path}`, {
            ...init,
            credentials: 'omit',
            redirect: 'error',
            referrerPolicy: 'no-referrer',
        })
    } catch {
        throw new ConnectionError('offline')
    }
}

async function json(response: Response): Promise<Record<string, unknown>> {
    const body: unknown = await response.json().catch(() => null)
    return typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {}
}

const form = (fields: Record<string, string>): RequestInit => ({
    method: 'POST',
    body: new URLSearchParams(fields),
})

function base64Url(bytes: Uint8Array): string {
    return btoa(String.fromCharCode(...bytes))
        .replaceAll('+', '-')
        .replaceAll('/', '_')
        .replaceAll('=', '')
}

const random = () => base64Url(crypto.getRandomValues(new Uint8Array(32)))

async function challengeOf(verifier: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))
    return base64Url(new Uint8Array(digest))
}

function tokensOf(body: Record<string, unknown>) {
    const { access_token, refresh_token, expires_in } = body
    if (
        typeof access_token !== 'string' ||
        typeof refresh_token !== 'string' ||
        typeof expires_in !== 'number'
    )
        return null
    return {
        accessToken: access_token,
        refreshToken: refresh_token,
        expiresAt: Date.now() + expires_in * 1_000,
    }
}

/** The approval code in the address the browser came back to, when it answers this request. */
export function approvedCode(
    returned: string | undefined,
    expected: { readonly state: string; readonly origin: string }
): string {
    if (returned === undefined) throw new ConnectionError('pair_cancelled')
    const answer = new URL(returned).searchParams
    if (answer.get('state') !== expected.state || answer.get('iss') !== expected.origin)
        throw new ConnectionError('pair_failed')
    if (answer.get('error') === 'access_denied') throw new ConnectionError('pair_cancelled')
    const code = answer.get('code')
    if (code === null) throw new ConnectionError('pair_failed')
    return code
}

/** Whether a Postdot answers there under that very address. */
async function findServer(origin: string): Promise<void> {
    const response = await callServer(origin, '/.well-known/oauth-authorization-server').catch(
        () => null
    )
    const issuer = response?.ok ? (await json(response)).issuer : undefined
    const declared = typeof issuer === 'string' ? normalizeServerUrl(issuer) : null
    if (declared === null) throw new ConnectionError('pair_not_found')
    if (declared !== origin) throw new ConnectionError('pair_elsewhere', declared)
}

/** Connects to the server at `origin`, whose permission the person already gave. */
export async function connect(origin: string): Promise<Connection> {
    await findServer(origin)
    const redirectUri = chrome.identity.getRedirectURL()
    const registered = await callServer(origin, '/oauth/register', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
            client_name: 'Postdot extension',
            redirect_uris: [redirectUri],
            grant_types: ['authorization_code', 'refresh_token'],
            response_types: ['code'],
            token_endpoint_auth_method: 'none',
        }),
    })
    const { client_id: clientId, registration_access_token: registrationToken } =
        await json(registered)
    if (typeof clientId !== 'string' || typeof registrationToken !== 'string')
        throw new ConnectionError('pair_failed')

    try {
        const state = random()
        const verifier = random()
        const query = new URLSearchParams({
            client_id: clientId,
            redirect_uri: redirectUri,
            response_type: 'code',
            scope,
            state,
            code_challenge: await challengeOf(verifier),
            code_challenge_method: 'S256',
            resource: origin,
        })
        const returned = await chrome.identity
            .launchWebAuthFlow({ url: `${origin}/oauth/authorize?${query}`, interactive: true })
            .catch(() => undefined)
        const code = approvedCode(returned, { state, origin })
        const tokens = tokensOf(
            await json(
                await callServer(
                    origin,
                    '/oauth/token',
                    form({
                        grant_type: 'authorization_code',
                        client_id: clientId,
                        redirect_uri: redirectUri,
                        code,
                        code_verifier: verifier,
                        resource: origin,
                    })
                )
            )
        )
        if (tokens === null) throw new ConnectionError('pair_failed')
        const status = await callServer(origin, '/api/instance/status').then(json, () => ({}))
        const connection: Connection = {
            origin,
            studio: new URL(webAddress((status as { studioUrl?: unknown }).studioUrl) || origin)
                .origin,
            clientId,
            registrationToken,
            ...tokens,
        }
        await chrome.storage.local.set({ [connectionKey]: connection, [addressKey]: origin })
        return connection
    } catch (error) {
        // A registration nobody approved is of no use to anyone.
        await forgetRegistration({ origin, clientId, registrationToken })
        throw error
    }
}

async function forgetRegistration(
    registration: Pick<Connection, 'origin' | 'clientId' | 'registrationToken'>
) {
    await callServer(registration.origin, `/oauth/register/${registration.clientId}`, {
        method: 'DELETE',
        headers: { authorization: `Bearer ${registration.registrationToken}` },
    }).catch(() => undefined)
}

export async function savedConnection(): Promise<Connection | null> {
    const stored = await chrome.storage.local.get<Record<string, Connection>>(connectionKey)
    return stored[connectionKey] ?? null
}

/** Ends the connection on both sides. The server may be away: this browser forgets it anyway. */
export async function disconnect(): Promise<void> {
    const connection = await savedConnection()
    if (connection === null) return
    // First: an order may be on its way.
    await chrome.storage.session.remove(lentTabKey)
    await callServer(
        connection.origin,
        '/oauth/revoke',
        form({ token: connection.refreshToken, client_id: connection.clientId })
    ).catch(() => undefined)
    await forgetRegistration(connection)
    await forgetConnection()
    // The browser takes back every site too, the server's own included.
    const { origins = [] } = await chrome.permissions.getAll().catch(() => ({ origins: [] }))
    if (origins.length > 0) await chrome.permissions.remove({ origins }).catch(() => undefined)
}

/** Nothing of a connection outlives it: the tab, what was handed over, the sites allowed. */
async function forgetConnection(): Promise<void> {
    await chrome.storage.local.remove([connectionKey, settingsKey])
    const kept = Object.keys(await chrome.storage.session.get(null))
    if (kept.length > 0) await chrome.storage.session.remove(kept)
}

/**
 * The connection with a token that still lives. A refresh token serves once, and a second use ends
 * the connection, so panels of several windows renew it one at a time.
 */
async function liveConnection(refused?: string): Promise<Connection> {
    return navigator.locks.request('postdot-connection', async () => {
        const connection = await savedConnection()
        if (connection === null) throw new ConnectionError('session_ended')
        const usable =
            connection.expiresAt > Date.now() + 60_000 && connection.accessToken !== refused
        if (usable) return connection
        const response = await callServer(
            connection.origin,
            '/oauth/token',
            form({
                grant_type: 'refresh_token',
                refresh_token: connection.refreshToken,
                client_id: connection.clientId,
            })
        )
        const tokens = response.ok ? tokensOf(await json(response)) : null
        if (tokens === null) {
            // Only a clear refusal ends the connection. A server that is starting does not.
            if (response.status !== 400 && response.status !== 401)
                throw new ConnectionError('offline')
            await forgetConnection()
            throw new ConnectionError('session_ended')
        }
        const renewed = { ...connection, ...tokens }
        await chrome.storage.local.set({ [connectionKey]: renewed })
        return renewed
    })
}

/** A call made as the person. */
export async function callAsPerson(path: string, init: RequestInit = {}): Promise<Response> {
    const attempt = (connection: Connection) =>
        callServer(connection.origin, path, {
            ...init,
            headers: { ...init.headers, authorization: `Bearer ${connection.accessToken}` },
        })
    const connection = await liveConnection()
    const response = await attempt(connection)
    if (response.status !== 401) return response
    return attempt(await liveConnection(connection.accessToken))
}
