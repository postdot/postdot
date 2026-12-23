import type { MobileCredentials } from './api'
import { credentialFingerprint } from './compose-draft'
import { normalizeServerUrl } from './server-url'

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
