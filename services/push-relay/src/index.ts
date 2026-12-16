import { decodeBase64Url, sha256Hex, signedMessage, verifyEd25519 } from './crypto.ts'
import {
    sendApns,
    sendFcm,
    type ApnsConfig,
    type FcmConfig,
    type FetchFn,
    type PushUrgency,
} from './providers.ts'
import { consumeNonce, deleteExpiredNonces, getInstallation, insertInstallation } from './store.ts'

/**
 * Push relay (ADR-115). Accepts signed installation requests and forwards
 * ciphertext to FCM or APNs. Request logs stay off in wrangler.jsonc:
 * bodies carry device tokens and ciphertext, which must never be kept.
 */

export interface Env {
    readonly DB: D1Database
    readonly INSTALLATION_RATE_LIMIT?: RateLimit
    readonly DEVICE_RATE_LIMIT?: RateLimit
    readonly FCM_PROJECT_ID?: string
    readonly FCM_SERVICE_ACCOUNT_JSON?: string
    readonly APNS_KEY_ID?: string
    readonly APNS_TEAM_ID?: string
    readonly APNS_BUNDLE_ID?: string
    readonly APNS_PRIVATE_KEY_P8?: string
}

export const maxPushBodyBytes = 8 * 1024
const maxCiphertextBytes = 6 * 1024
const maxTokenLength = 512
const timestampSkewSeconds = 300

function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
    return Response.json(body, {
        status,
        headers: { 'cache-control': 'no-store', ...headers },
    })
}

async function readBodyLimited(request: Request): Promise<Uint8Array | null> {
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
    bodyBytes: Uint8Array
): Promise<boolean> {
    const bodyHash = await sha256Hex(bodyBytes)
    return verifyEd25519(
        publicKey,
        signedMessage(headers.timestamp, headers.nonce, bodyHash),
        headers.signature
    )
}

function parseJson(bodyBytes: Uint8Array): Record<string, unknown> | null {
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
    return { keyId, teamId, bundleId, privateKeyP8 }
}

async function handleRegisterInstallation(
    request: Request,
    env: Env,
    bodyBytes: Uint8Array,
    now: number
): Promise<Response> {
    const headers = readSignedHeaders(request)
    if (headers === null || !timestampInWindow(headers.timestamp, now)) {
        return json({ error: 'unauthorized' }, 401)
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
    if (!(await verifySignature(headers, publicKey, bodyBytes))) {
        return json({ error: 'unauthorized' }, 401)
    }
    const fresh = await consumeNonce(env.DB, headers.installationId, headers.nonce, now)
    if (!fresh) return json({ error: 'unauthorized' }, 401)
    const inserted = await insertInstallation(env.DB, headers.installationId, publicKey, now)
    if (!inserted) {
        const existing = await getInstallation(env.DB, headers.installationId)
        if (existing === null || existing.publicKey !== publicKey) {
            return json({ error: 'installation_conflict' }, 409)
        }
    }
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
    let ciphertextBytes: Uint8Array
    try {
        ciphertextBytes = decodeBase64Url(ciphertext)
    } catch {
        return null
    }
    if (ciphertextBytes.byteLength > maxCiphertextBytes) return null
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
            !/^[A-Za-z0-9_-]+$/.test(body.collapseId)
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
    bodyBytes: Uint8Array,
    now: number,
    fetchFn: FetchFn
): Promise<Response> {
    const headers = readSignedHeaders(request)
    if (headers === null || !timestampInWindow(headers.timestamp, now)) {
        return json({ error: 'unauthorized' }, 401)
    }
    const installation = await getInstallation(env.DB, headers.installationId)
    if (installation === null) return json({ error: 'unauthorized' }, 401)
    if (!(await verifySignature(headers, installation.publicKey, bodyBytes))) {
        return json({ error: 'unauthorized' }, 401)
    }
    const fresh = await consumeNonce(env.DB, headers.installationId, headers.nonce, now)
    if (!fresh) return json({ error: 'unauthorized' }, 401)
    await deleteExpiredNonces(env.DB, now - timestampSkewSeconds * 1000)

    const body = parseJson(bodyBytes)
    const push = body === null ? null : parsePushBody(body)
    if (push === null) return json({ error: 'invalid_request' }, 400)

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

export default {
    fetch(request: Request, env: Env): Promise<Response> {
        return handleFetch(request, env)
    },
}
