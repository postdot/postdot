import { normalizeServerUrl } from '@postdot/core/server-url'

import type { MobileCredentials } from './api'
import { credentialFingerprint } from './compose-draft'

export interface Connection {
    readonly serverUrl: string
    readonly credentials: MobileCredentials
    readonly userLabel: string
}

/** Names an account on a server without holding its secret. */
export function accountOf({ serverUrl, userLabel, credentials }: Connection): string {
    // Every API key signs in under the same label; an email already names its account.
    return credentials.kind === 'cookie'
        ? `${serverUrl} ${userLabel}`
        : `${serverUrl} ${credentialFingerprint(credentials.token)}`
}

/**
 * The connection kept on the device. An address stored before the https rule
 * is refused now, and named so that Connect can explain it.
 */
export function readConnection(raw: string | null): {
    readonly connection: Connection | null
    readonly refusedUrl: string | null
} {
    const nothing = { connection: null, refusedUrl: null }
    if (raw === null) return nothing
    let stored: Partial<Connection> | null
    try {
        stored = JSON.parse(raw) as Partial<Connection> | null
    } catch {
        return nothing
    }
    const { serverUrl, credentials, userLabel } = stored ?? {}
    if (typeof serverUrl !== 'string' || typeof userLabel !== 'string') return nothing
    const secret = credentials?.kind === 'cookie' ? credentials.cookie : credentials?.token
    if (credentials === undefined || typeof secret !== 'string') return nothing
    const normalized = normalizeServerUrl(serverUrl)
    return normalized === null
        ? { connection: null, refusedUrl: serverUrl }
        : { connection: { serverUrl: normalized, credentials, userLabel }, refusedUrl: null }
}

/**
 * Where connecting starts. With a server already known it is the sign-in itself, with a way to
 * change the server; an address the app no longer accepts comes back to be corrected.
 */
export function connectStart(knownServerUrl: string | null): {
    readonly step: 'server' | 'auth'
    readonly serverUrl: string | null
    readonly input: string
} {
    const serverUrl = knownServerUrl === null ? null : normalizeServerUrl(knownServerUrl)
    return {
        step: serverUrl === null ? 'server' : 'auth',
        serverUrl,
        input: serverUrl ?? knownServerUrl ?? '',
    }
}
