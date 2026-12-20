export interface InstagramProviderSession {
    readonly issuedAt: number
    readonly appScopedId: string
    readonly accountType: 'BUSINESS' | 'MEDIA_CREATOR'
    readonly graphOrigin?: string
    readonly nonExpiring?: boolean
}

/**
 * Reads the encrypted issuance metadata written by the connection flow. A corrupt
 * session never yields a guessed issuance time. Shared by the publication worker
 * and the connection health job, which renew the same token under the same rules.
 */
export function parseInstagramProviderSession(
    value: string | null
): InstagramProviderSession | null {
    if (value === null) return null
    let parsed: unknown
    try {
        parsed = JSON.parse(value)
    } catch {
        return null
    }
    if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
    const session = parsed as Record<string, unknown>
    if (session.version !== 1) return null
    const issuedAt = session.issuedAt
    if (typeof issuedAt !== 'number' || !Number.isSafeInteger(issuedAt) || issuedAt < 0) return null
    const appScopedId = session.appScopedId
    if (typeof appScopedId !== 'string' || !/^[1-9]\d{0,63}$/.test(appScopedId)) return null
    const accountType = session.accountType
    if (accountType !== 'BUSINESS' && accountType !== 'MEDIA_CREATOR') return null
    const graphOrigin =
        session.graphOrigin === 'https://graph.facebook.com' ? session.graphOrigin : undefined
    return {
        issuedAt,
        appScopedId,
        accountType,
        ...(graphOrigin ? { graphOrigin } : {}),
        ...(session.nonExpiring === true ? { nonExpiring: true } : {}),
    }
}
