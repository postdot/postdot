import { signEs256Jwt, signRs256Jwt } from './crypto.ts'

/**
 * FCM (HTTP v1) and APNs forwarding. The provider HTTP calls are the only
 * network egress in this Worker, and tests mock them at the `fetch`
 * boundary. Device tokens and ciphertext appear only in these requests;
 * they are never logged or stored.
 */

export type FetchFn = (input: string | URL, init?: RequestInit) => Promise<Response>
export type PushUrgency = 'normal' | 'high'

export type ProviderOutcome =
    | { readonly status: 'sent'; readonly messageId: string | null }
    | { readonly status: 'invalid_token' }
    | { readonly status: 'unavailable' }
    | { readonly status: 'rejected' }

export interface FcmConfig {
    readonly projectId: string
    readonly serviceAccountJson: string
}

export interface ApnsConfig {
    readonly keyId: string
    readonly teamId: string
    readonly bundleId: string
    readonly privateKeyP8: string
    /** 'production' uses api.push.apple.com; 'sandbox' uses the sandbox host. */
    readonly environment: 'production' | 'sandbox'
}

/** APNs stores an undeliverable notification for at most 28 days. */
export const apnsExpirationSeconds = 28 * 24 * 60 * 60

const providerTimeoutMs = 10_000
const fcmTokenUrl = 'https://oauth2.googleapis.com/token'
// FCM maximum TTL is 28 days; use it so a high-priority data message is not
// dropped early while the device dozes.
const fcmTtl = '2419200s'

interface ServiceAccount {
    readonly clientEmail: string
    readonly privateKey: string
    readonly tokenUri: string
}

function parseServiceAccount(json: string): ServiceAccount {
    const parsed = JSON.parse(json) as {
        readonly client_email?: unknown
        readonly private_key?: unknown
        readonly token_uri?: unknown
    }
    if (
        typeof parsed.client_email !== 'string' ||
        typeof parsed.private_key !== 'string' ||
        parsed.client_email.length === 0 ||
        parsed.private_key.length === 0
    ) {
        throw new Error('invalid FCM service account')
    }
    return {
        clientEmail: parsed.client_email,
        privateKey: parsed.private_key,
        tokenUri:
            typeof parsed.token_uri === 'string' && parsed.token_uri.length > 0
                ? parsed.token_uri
                : fcmTokenUrl,
    }
}

let cachedFcmToken: {
    readonly cacheKey: string
    readonly token: string
    readonly expiresAt: number
} | null = null

async function mintFcmAccessToken(
    config: FcmConfig,
    fetchFn: FetchFn,
    now: number
): Promise<string> {
    const account = parseServiceAccount(config.serviceAccountJson)
    const cacheKey = `${config.projectId}:${account.clientEmail}`
    if (cachedFcmToken?.cacheKey === cacheKey && cachedFcmToken.expiresAt > now + 60_000) {
        return cachedFcmToken.token
    }
    const nowSeconds = Math.floor(now / 1000)
    const assertion = await signRs256Jwt(
        { alg: 'RS256', typ: 'JWT' },
        {
            iss: account.clientEmail,
            scope: 'https://www.googleapis.com/auth/firebase.messaging',
            aud: account.tokenUri,
            iat: nowSeconds,
            exp: nowSeconds + 3600,
        },
        account.privateKey
    )
    const response = await fetchFn(account.tokenUri, {
        method: 'POST',
        headers: { 'content-type': 'application/x-www-form-urlencoded' },
        body: new URLSearchParams({
            grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
            assertion,
        }).toString(),
        signal: AbortSignal.timeout(providerTimeoutMs),
    })
    if (!response.ok) throw new Error('FCM token exchange failed')
    const parsed = (await response.json()) as {
        readonly access_token?: unknown
        readonly expires_in?: unknown
    }
    if (typeof parsed.access_token !== 'string' || parsed.access_token.length === 0) {
        throw new Error('FCM token exchange returned no token')
    }
    const expiresIn =
        typeof parsed.expires_in === 'number' && parsed.expires_in > 0 ? parsed.expires_in : 3600
    cachedFcmToken = {
        cacheKey,
        token: parsed.access_token,
        expiresAt: now + expiresIn * 1000,
    }
    return parsed.access_token
}

export async function sendFcm(
    config: FcmConfig,
    input: {
        readonly token: string
        readonly ciphertext: string
        readonly urgency: PushUrgency
        readonly collapseId: string | null
    },
    fetchFn: FetchFn,
    now: number
): Promise<ProviderOutcome> {
    let accessToken: string
    try {
        accessToken = await mintFcmAccessToken(config, fetchFn, now)
    } catch {
        return { status: 'unavailable' }
    }
    let response: Response
    try {
        response = await fetchFn(
            `https://fcm.googleapis.com/v1/projects/${encodeURIComponent(config.projectId)}/messages:send`,
            {
                method: 'POST',
                headers: {
                    authorization: `Bearer ${accessToken}`,
                    'content-type': 'application/json',
                },
                body: JSON.stringify({
                    message: {
                        token: input.token,
                        data: { ciphertext: input.ciphertext, v: '1' },
                        android: {
                            priority: input.urgency === 'high' ? 'HIGH' : 'NORMAL',
                            ttl: fcmTtl,
                            ...(input.collapseId === null
                                ? {}
                                : { collapse_key: input.collapseId }),
                        },
                    },
                }),
                signal: AbortSignal.timeout(providerTimeoutMs),
            }
        )
    } catch {
        return { status: 'unavailable' }
    }
    if (response.ok) {
        let messageId: string | null = null
        try {
            const parsed = (await response.json()) as { readonly name?: unknown }
            if (typeof parsed.name === 'string') messageId = parsed.name
        } catch {
            // Status alone is the receipt when FCM omits the body.
        }
        return { status: 'sent', messageId }
    }
    if (response.status === 429 || response.status >= 500) return { status: 'unavailable' }
    // Only an explicit dead-token verdict may delete a device server-side:
    // 404, an UNREGISTERED status/reason, or FCM's invalid-registration-token
    // detail. Every other 400 (bad payload, bad collapse key, ...) is a
    // rejection that must never delete the device row.
    if (response.status === 404) return { status: 'invalid_token' }
    let detail = ''
    try {
        detail = await response.text()
    } catch {
        detail = ''
    }
    const lowered = detail.toLowerCase()
    if (
        detail.includes('UNREGISTERED') ||
        lowered.includes('invalid registration token') ||
        lowered.includes('registration token is not registered') ||
        lowered.includes('requested entity was not found')
    ) {
        return { status: 'invalid_token' }
    }
    return { status: 'rejected' }
}

let cachedApnsJwt: {
    readonly cacheKey: string
    readonly token: string
    readonly mintedAt: number
} | null = null

async function mintApnsJwt(config: ApnsConfig, now: number): Promise<string> {
    const cacheKey = `${config.teamId}:${config.keyId}`
    // Apple accepts tokens for up to an hour; refresh well before that.
    if (cachedApnsJwt?.cacheKey === cacheKey && now - cachedApnsJwt.mintedAt < 45 * 60_000) {
        return cachedApnsJwt.token
    }
    const token = await signEs256Jwt(
        { alg: 'ES256', kid: config.keyId, typ: 'JWT' },
        { iss: config.teamId, iat: Math.floor(now / 1000) },
        config.privateKeyP8
    )
    cachedApnsJwt = { cacheKey, token, mintedAt: now }
    return token
}

export async function sendApns(
    config: ApnsConfig,
    input: {
        readonly token: string
        readonly ciphertext: string
        readonly urgency: PushUrgency
        readonly collapseId: string | null
    },
    fetchFn: FetchFn,
    now: number
): Promise<ProviderOutcome> {
    let jwt: string
    try {
        jwt = await mintApnsJwt(config, now)
    } catch {
        return { status: 'unavailable' }
    }
    let response: Response
    const host =
        config.environment === 'sandbox' ? 'api.sandbox.push.apple.com' : 'api.push.apple.com'
    try {
        response = await fetchFn(`https://${host}/3/device/${encodeURIComponent(input.token)}`, {
            method: 'POST',
            headers: {
                authorization: `Bearer ${jwt}`,
                'apns-topic': config.bundleId,
                'apns-priority': input.urgency === 'high' ? '10' : '5',
                'apns-push-type': 'alert',
                // Without an expiration APNs drops the notification quickly;
                // 28 days matches the FCM TTL so an idle phone still gets it.
                'apns-expiration': String(Math.floor(now / 1000) + apnsExpirationSeconds),
                ...(input.collapseId === null ? {} : { 'apns-collapse-id': input.collapseId }),
            },
            // The alert text is an empty placeholder. The notification
            // service extension replaces it with the decrypted alert
            // before anything is shown (ADR-115).
            body: JSON.stringify({
                aps: { 'mutable-content': 1, alert: { title: '', body: '' } },
                ciphertext: input.ciphertext,
                v: 1,
            }),
            signal: AbortSignal.timeout(providerTimeoutMs),
        })
    } catch {
        return { status: 'unavailable' }
    }
    if (response.ok) {
        return { status: 'sent', messageId: response.headers.get('apns-id') }
    }
    if (response.status === 410) return { status: 'invalid_token' }
    if (response.status === 429 || response.status >= 500) return { status: 'unavailable' }
    let reason = ''
    try {
        const parsed = (await response.json()) as { readonly reason?: unknown }
        if (typeof parsed.reason === 'string') reason = parsed.reason
    } catch {
        reason = ''
    }
    if (reason === 'BadDeviceToken' || reason === 'Unregistered') {
        return { status: 'invalid_token' }
    }
    return { status: 'rejected' }
}
