import { decodeBase64Url, sha256Hex, signedMessage, verifyEd25519 } from './crypto.ts'
import {
    sendApns,
    sendFcm,
    type ApnsConfig,
    type FcmConfig,
    type FetchFn,
    type PushUrgency,
} from './providers.ts'
import {
    consumeNonce,
    deleteExpiredNonces,
    getInstallation,
    insertInstallation,
    pruneExpiredInstallations,
    replaceInstallationKey,
    touchInstallation,
} from './store.ts'

/**
 * Push relay (ADR-115). Accepts signed installation requests and forwards
 * ciphertext to FCM or APNs. Request logs stay off in wrangler.jsonc:
 * bodies carry device tokens and ciphertext, which must never be kept.
 */

export interface Env {
    readonly DB: D1Database
    readonly INSTALLATION_RATE_LIMIT?: RateLimit
    readonly DEVICE_RATE_LIMIT?: RateLimit
    readonly IP_RATE_LIMIT?: RateLimit
    readonly FCM_PROJECT_ID?: string
    readonly FCM_SERVICE_ACCOUNT_JSON?: string
    readonly APNS_KEY_ID?: string
    readonly APNS_TEAM_ID?: string
    readonly APNS_BUNDLE_ID?: string
    readonly APNS_PRIVATE_KEY_P8?: string
    /** 'production' (default) or 'sandbox' for APNs development builds. */
    readonly APNS_ENVIRONMENT?: string
}

export const maxPushBodyBytes = 8 * 1024
/**
 * One ciphertext cap for adapter and relay, in decoded envelope bytes
 * (GCM tag included). Derived from the tighter provider limit: APNs caps
 * the whole JSON payload at 4096 bytes; the envelope adds base64 expansion
 * (4/3) plus about 145 bytes of keys, IV, separators and APNs wrapper, so
 * 2800 decoded bytes keeps every payload under both provider limits.
 */
export const maxPushCiphertextBytes = 2800
const maxTokenLength = 512
const timestampSkewSeconds = 300
/** Installations unused for 90 days are pruned with nonces and bindings. */
export const installationExpiryMs = 90 * 24 * 60 * 60 * 1000

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return Response.json(body, {
        status,
        headers: { 'cache-control': 'no-store', ...headers },
    })
}

async function readBodyLimited(request: Request): Promise<Uint8Array<ArrayBuffer> | null> {
    const body = request.body
    if (body === null) {
        const bytes = new Uint8Array(await request.arrayBuffer())
        return bytes.byteLength <= maxPushBodyBytes ? bytes : null
    }
    const reader = body.getReader()
    const chunks: Uint8Array[] = []
    let total = 0
    for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        total += value.byteLength
        if (total > maxPushBodyBytes) {
            await reader.cancel()
            return null
        }
        chunks.push(value)
    }
    const joined = new Uint8Array(total)
    let offset = 0
    for (const chunk of chunks) {
        joined.set(chunk, offset)
        offset += chunk.byteLength
    }
    return joined
}

interface SignedHeaders {
    readonly installationId: string
    readonly timestamp: string
    readonly nonce: string
    readonly signature: string
}

function readSignedHeaders(request: Request): SignedHeaders | null {
    const installationId = request.headers.get('x-postdot-installation')?.trim() ?? ''
    const timestamp = request.headers.get('x-postdot-timestamp')?.trim() ?? ''
    const nonce = request.headers.get('x-postdot-nonce')?.trim() ?? ''
    const signature = request.headers.get('x-postdot-signature')?.trim() ?? ''
    if (
        installationId.length === 0 ||
        installationId.length > 128 ||
        !/^\d+$/.test(timestamp) ||
        nonce.length < 16 ||
        nonce.length > 128 ||
        !/^[A-Za-z0-9_-]+$/.test(nonce) ||
        signature.length === 0
    ) {
        return null
    }
    const timestampSeconds = Number(timestamp)
    if (!Number.isSafeInteger(timestampSeconds)) return null
    return { installationId, timestamp, nonce, signature }
}

function timestampInWindow(timestamp: string, nowMs: number): boolean {
    const timestampSeconds = Number(timestamp)
    const nowSeconds = Math.floor(nowMs / 1000)
    return Math.abs(nowSeconds - timestampSeconds) <= timestampSkewSeconds
}

async function verifySignature(
    headers: SignedHeaders,
    publicKey: string,
    bodyBytes: Uint8Array<ArrayBuffer>
): Promise<boolean> {
    const bodyHash = await sha256Hex(bodyBytes)
    return verifyEd25519(
        publicKey,
        signedMessage(headers.timestamp, headers.nonce, bodyHash),
        headers.signature
    )
}

function parseJson(bodyBytes: Uint8Array<ArrayBuffer>): Record<string, unknown> | null {
    try {
        const parsed: unknown = JSON.parse(new TextDecoder().decode(bodyBytes))
        if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return null
        return parsed as Record<string, unknown>
    } catch {
        return null
    }
}

function fcmConfig(env: Env): FcmConfig | null {
    const projectId = env.FCM_PROJECT_ID?.trim() ?? ''
    const serviceAccountJson = env.FCM_SERVICE_ACCOUNT_JSON?.trim() ?? ''
    if (projectId.length === 0 || serviceAccountJson.length === 0) return null
    return { projectId, serviceAccountJson }
}

function apnsConfig(env: Env): ApnsConfig | null {
    const keyId = env.APNS_KEY_ID?.trim() ?? ''
    const teamId = env.APNS_TEAM_ID?.trim() ?? ''
    const bundleId = env.APNS_BUNDLE_ID?.trim() ?? ''
    const privateKeyP8 = env.APNS_PRIVATE_KEY_P8?.trim() ?? ''
    if (
        keyId.length === 0 ||
        teamId.length === 0 ||
        bundleId.length === 0 ||
        privateKeyP8.length === 0
    ) {
        return null
    }
    const environmentRaw = (env.APNS_ENVIRONMENT?.trim().toLowerCase() ?? '') as string
    if (environmentRaw !== '' && environmentRaw !== 'production' && environmentRaw !== 'sandbox') {
        return null
    }
    return {
        keyId,
        teamId,
        bundleId,
        privateKeyP8,
        environment: environmentRaw === 'sandbox' ? 'sandbox' : 'production',
    }
}

async function ipRateLimited(request: Request, env: Env): Promise<boolean> {
    if (env.IP_RATE_LIMIT === undefined) return false
    const ip = request.headers.get('cf-connecting-ip')?.trim() || 'unknown'
    const outcome = await env.IP_RATE_LIMIT.limit({ key: await sha256Hex(ip) })
    return !outcome.success
}

async function handleRegisterInstallation(
    request: Request,
    env: Env,
    bodyBytes: Uint8Array<ArrayBuffer>,
    now: number
): Promise<Response> {
    const headers = readSignedHeaders(request)
    if (headers === null) {
        return json({ error: 'malformed_signature_headers' }, 401)
    }
    if (!timestampInWindow(headers.timestamp, now)) {
        return json({ error: 'stale_timestamp' }, 401)
    }
    const body = parseJson(bodyBytes)
    const publicKey = typeof body?.publicKey === 'string' ? body.publicKey : ''
    if (body === null || body.installationId !== headers.installationId || publicKey.length === 0) {
        return json({ error: 'invalid_request' }, 400)
    }
    let publicKeyBytes: Uint8Array
    try {
        publicKeyBytes = decodeBase64Url(publicKey)
    } catch {
        return json({ error: 'invalid_request' }, 400)
    }
    if (publicKeyBytes.byteLength !== 32) return json({ error: 'invalid_request' }, 400)
    if (await ipRateLimited(request, env)) {
        return json({ error: 'rate_limited' }, 429, { 'retry-after': '60' })
    }
    if (!(await verifySignature(headers, publicKey, bodyBytes))) {
        return json({ error: 'invalid_signature' }, 401)
    }
    const fresh = await consumeNonce(env.DB, headers.installationId, headers.nonce, now)
    if (!fresh) return json({ error: 'replay_detected' }, 401)
    await deleteExpiredNonces(env.DB, now - timestampSkewSeconds * 1000)
    await pruneExpiredInstallations(env.DB, now - installationExpiryMs)
    const existing = await getInstallation(env.DB, headers.installationId)
    if (existing === null) {
        await insertInstallation(env.DB, headers.installationId, publicKey, now)
        await touchInstallation(env.DB, headers.installationId, now)
        return json({ ok: true })
    }
    if (existing.publicKey === publicKey) {
        await touchInstallation(env.DB, headers.installationId, now)
        return json({ ok: true })
    }
    // Key rotation: the new key is already proven by the request signature;
    // the stored (old) key must also sign this exact registration body with
    // the `.rotate` suffix. Without that proof the id keeps its old key.
    const proof = request.headers.get('x-postdot-rotation-proof')?.trim() ?? ''
    const bodyHash = await sha256Hex(bodyBytes)
    const rotationMessage = signedMessage(headers.timestamp, headers.nonce, bodyHash) + '.rotate'
    if (proof.length === 0 || !(await verifyEd25519(existing.publicKey, rotationMessage, proof))) {
        return json({ error: 'installation_conflict' }, 409)
    }
    await replaceInstallationKey(env.DB, headers.installationId, publicKey, now)
    return json({ ok: true })
}

interface PushBody {
    readonly platform: 'android' | 'ios'
    readonly token: string
    readonly ciphertext: string
    readonly urgency: PushUrgency
    readonly collapseId: string | null
}

function parsePushBody(body: Record<string, unknown>): PushBody | null {
    const platform = body.platform
    const token = body.token
    const ciphertext = body.ciphertext
    if (
        (platform !== 'android' && platform !== 'ios') ||
        typeof token !== 'string' ||
        token.trim().length === 0 ||
        token.length > maxTokenLength ||
        typeof ciphertext !== 'string' ||
        ciphertext.length === 0
    ) {
        return null
    }
    // `v1.<ephemeral key>.<iv>.<ciphertext>`, each part in base64url.
    const [version, ...parts] = ciphertext.split('.')
    if (!/^v\d+$/.test(version ?? '') || parts.length !== 3) return null
    let ciphertextBytes: Uint8Array
    try {
        ciphertextBytes = parts.map(decodeBase64Url).at(-1)!
    } catch {
        return null
    }
    if (ciphertextBytes.byteLength === 0) return null
    if (ciphertextBytes.byteLength > maxPushCiphertextBytes) return null
    const urgencyRaw = body.urgency
    let urgency: PushUrgency = 'high'
    if (urgencyRaw !== undefined) {
        if (urgencyRaw !== 'normal' && urgencyRaw !== 'high') return null
        urgency = urgencyRaw
    }
    let collapseId: string | null = null
    if (body.collapseId !== undefined && body.collapseId !== null) {
        if (
            typeof body.collapseId !== 'string' ||
            body.collapseId.length === 0 ||
            body.collapseId.length > 64 ||
            !/^[A-Za-z0-9_:-]+$/.test(body.collapseId)
        ) {
            return null
        }
        collapseId = body.collapseId
    }
    return { platform, token, ciphertext, urgency, collapseId }
}

async function handlePush(
    request: Request,
    env: Env,
    bodyBytes: Uint8Array<ArrayBuffer>,
    now: number,
    fetchFn: FetchFn
): Promise<Response> {
    const headers = readSignedHeaders(request)
    if (headers === null) {
        return json({ error: 'malformed_signature_headers' }, 401)
    }
    if (!timestampInWindow(headers.timestamp, now)) {
        return json({ error: 'stale_timestamp' }, 401)
    }
    const installation = await getInstallation(env.DB, headers.installationId)
    if (installation === null) return json({ error: 'unknown_installation' }, 401)
    if (!(await verifySignature(headers, installation.publicKey, bodyBytes))) {
        return json({ error: 'invalid_signature' }, 401)
    }
    const fresh = await consumeNonce(env.DB, headers.installationId, headers.nonce, now)
    if (!fresh) return json({ error: 'replay_detected' }, 401)
    await deleteExpiredNonces(env.DB, now - timestampSkewSeconds * 1000)
    // Pruning runs only after successful authentication: an unauthenticated
    // caller must never be able to trigger deletions.
    await pruneExpiredInstallations(env.DB, now - installationExpiryMs)
    await touchInstallation(env.DB, headers.installationId, now)

    const body = parseJson(bodyBytes)
    const push = body === null ? null : parsePushBody(body)
    if (push === null) return json({ error: 'invalid_request' }, 400)

    // No token-to-installation binding (removed in review round 2): a
    // binding turns one installation's spam into unrecoverable silence for
    // the real owner when a token changes hands. The per-token rate limit
    // across all installations below is the abuse brake instead.

    if (env.INSTALLATION_RATE_LIMIT !== undefined) {
        const outcome = await env.INSTALLATION_RATE_LIMIT.limit({
            key: headers.installationId,
        })
        if (!outcome.success) return json({ error: 'rate_limited' }, 429, { 'retry-after': '60' })
    }
    if (env.DEVICE_RATE_LIMIT !== undefined) {
        const outcome = await env.DEVICE_RATE_LIMIT.limit({ key: await sha256Hex(push.token) })
        if (!outcome.success) return json({ error: 'rate_limited' }, 429, { 'retry-after': '60' })
    }

    if (push.platform === 'android') {
        const config = fcmConfig(env)
        if (config === null) return json({ error: 'provider_not_configured' }, 503)
        const outcome = await sendFcm(config, push, fetchFn, now)
        if (outcome.status === 'sent') {
            return json({ ok: true, provider: 'fcm', messageId: outcome.messageId })
        }
        if (outcome.status === 'invalid_token') return json({ error: 'invalid_token' }, 410)
        if (outcome.status === 'rejected') return json({ error: 'provider_rejected' }, 502)
        return json({ error: 'provider_unavailable' }, 502)
    }
    const config = apnsConfig(env)
    if (config === null) return json({ error: 'provider_not_configured' }, 503)
    const outcome = await sendApns(config, push, fetchFn, now)
    if (outcome.status === 'sent') {
        return json({ ok: true, provider: 'apns', messageId: outcome.messageId })
    }
    if (outcome.status === 'invalid_token') return json({ error: 'invalid_token' }, 410)
    if (outcome.status === 'rejected') return json({ error: 'provider_rejected' }, 502)
    return json({ error: 'provider_unavailable' }, 502)
}

export async function handleFetch(
    request: Request,
    env: Env,
    fetchFn: FetchFn = fetch,
    now: number = Date.now()
): Promise<Response> {
    const url = new URL(request.url)
    if (request.method === 'GET' && url.pathname === '/health') {
        return json({ ok: true })
    }
    if (request.method !== 'POST') return json({ error: 'not_found' }, 404)
    const isRegister = url.pathname === '/v1/installations'
    const isPush = url.pathname === '/v1/push'
    if (!isRegister && !isPush) return json({ error: 'not_found' }, 404)
    const contentType = (request.headers.get('content-type') ?? '').split(';')[0]?.trim()
    if (contentType !== 'application/json') {
        return json({ error: 'unsupported_media_type' }, 415)
    }
    const declared = Number(request.headers.get('content-length') ?? '0')
    if (declared > maxPushBodyBytes) return json({ error: 'payload_too_large' }, 413)
    const bodyBytes = await readBodyLimited(request)
    if (bodyBytes === null) return json({ error: 'payload_too_large' }, 413)
    return isRegister
        ? handleRegisterInstallation(request, env, bodyBytes, now)
        : handlePush(request, env, bodyBytes, now, fetchFn)
}
