// cspell:ignore chromiumapp allizom
import { createHmac, timingSafeEqual } from 'node:crypto'

import type { OAuthStore } from '@postdot/db'

import { readCookieValue } from '../oauth/crypto'

/**
 * Who may show Studio in a frame: the panel of a browser extension the person connected, and nobody
 * else (SPEC-031, "Studio in the panel"). The extension names its own address with its token, gets a
 * ticket for one opening, and the browser then keeps a signed cookie that says which address may
 * hold the page. The browser enforces it: `frame-ancestors` names that one extension.
 */

export const studioFrameCookieName = 'postdot-studio-frame'

/** Between asking for a ticket and opening it. */
const ticketMs = 60_000
/** Each page also checks that the extension is still connected. */
const cookieMs = 30 * 24 * 60 * 60_000

const chromiumOrigin = /^chrome-extension:\/\/([a-p]{32})$/
/** Firefox gives each installation an address of its own, drawn at random. */
const firefoxOrigin = /^moz-extension:\/\/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/

/**
 * Whether the extension at `origin` is the one the person approved: only the browser can send an
 * answer to these return addresses, and in Chromium the address holds the name of the extension.
 */
export function isApprovedExtension(origin: string, redirectUris: readonly string[]): boolean {
    const hosts = redirectUris.map(uri => (URL.canParse(uri) ? new URL(uri).host : ''))
    const id = chromiumOrigin.exec(origin)?.[1]
    if (id !== undefined) return hosts.includes(`${id}.chromiumapp.org`)
    return (
        firefoxOrigin.test(origin) &&
        hosts.some(host => /^[0-9a-f]{40}\.extensions\.allizom\.org$/.test(host))
    )
}

type Purpose = 'ticket' | 'cookie'

export interface StudioFramesOptions {
    readonly store: Pick<OAuthStore, 'getGrant' | 'getClient'>
    readonly secret: string
    readonly now?: () => number
}

export function createStudioFrames({ store, secret, now = Date.now }: StudioFramesOptions) {
    const signatureOf = (purpose: Purpose, payload: string) =>
        createHmac('sha256', secret).update(`studio-frame:${purpose}:${payload}`).digest()

    function sign(purpose: Purpose, grantId: string, origin: string, lifetime: number): string {
        const payload = Buffer.from(JSON.stringify([grantId, origin, now() + lifetime])).toString(
            'base64url'
        )
        return `${payload}.${signatureOf(purpose, payload).toString('base64url')}`
    }

    /** What was signed, while the connection it was signed for lives. */
    async function read(purpose: Purpose, signed: string | null) {
        const [payload, signature, ...rest] = signed?.split('.') ?? []
        if (payload === undefined || signature === undefined || rest.length > 0) return null
        const given = Buffer.from(signature, 'base64url')
        const expected = signatureOf(purpose, payload)
        if (given.length !== expected.length || !timingSafeEqual(given, expected)) return null
        const [grantId, origin, expiresAt] = JSON.parse(
            Buffer.from(payload, 'base64url').toString()
        ) as [string, string, number]
        if (expiresAt <= now()) return null
        const grant = await store.getGrant(grantId)
        return grant === null || grant.revokedAt !== null
            ? null
            : { grantId, origin, projectId: grant.projectIds[0] }
    }

    return {
        /** A ticket for the extension that holds this connection, or null when it is not one. */
        async ticket(connectionId: string, origin: string): Promise<string | null> {
            const grant = await store.getGrant(connectionId)
            if (grant === null || grant.revokedAt !== null) return null
            const client = await store.getClient(grant.clientId)
            if (client === null || !isApprovedExtension(origin, client.redirectUris)) return null
            return sign('ticket', connectionId, origin, ticketMs)
        },

        /** Trades a ticket for the value of the cookie. */
        async open(ticket: string) {
            const opened = await read('ticket', ticket)
            return opened === null
                ? null
                : {
                      origin: opened.origin,
                      /** A project the extension was approved for, to start on. */
                      projectId: opened.projectId,
                      cookie: sign('cookie', opened.grantId, opened.origin, cookieMs),
                      maxAge: cookieMs / 1_000,
                  }
        },

        /** The extension that may hold the page this request asks for. */
        async originOf(request: Request): Promise<string | null> {
            const cookie = readCookieValue(request.headers.get('cookie'), studioFrameCookieName)
            return cookie === null ? null : ((await read('cookie', cookie))?.origin ?? null)
        },
    }
}

export type StudioFrames = ReturnType<typeof createStudioFrames>
