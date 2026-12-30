import type { InstallationPushIdentity } from '@postdot/db'

import {
    decodeBase64Url,
    encryptPushNotification,
    encodeBase64Url,
    maxPushCiphertextBytes,
    truncateByBytes,
    type PushNotificationPlaintext,
} from '../push-crypto'
import type { PersonalChannelAdapter, PersonalChannelHttp, PushDeviceTarget } from './adapter'

/**
 * Mobile app channel (ADR-115). Encrypts each alert to every registered
 * device key and hands ciphertext to the push relay, which forwards it to
 * FCM/APNs. The relay and this adapter never need the plaintext beyond the
 * shared sender that built the message. A device the relay reports as
 * invalid is deleted server-side; one accepted device makes the delivery
 * published.
 */

export const mobileChannelId = 'mobile'

const maxTitleBytes = 240
const maxBodyBytes = 900

/**
 * Stable per-event collapse id (`kind:publicationId`) so FCM/APNs replace
 * a still-pending copy of the same alert instead of stacking duplicates,
 * while different events never collapse into each other.
 */
export function mobileCollapseId(message: {
    readonly kind?: string
    readonly url: string
    readonly eventId?: string
}): string {
    const kind = (message.kind ?? 'unknown').replaceAll(/[^A-Za-z0-9_-]/g, '-')
    let pathname = message.url
    try {
        pathname = new URL(message.url).pathname
    } catch {
        // Keep the raw value; the pattern below simply will not match.
    }
    const publication = /\/publications\/([^/]+)/.exec(pathname)
    const subject =
        publication !== null ? decodeURIComponent(publication[1]!) : (message.eventId ?? 'test')
    const sanitized = subject.replaceAll(/[^A-Za-z0-9_-]/g, '-')
    return `${kind}:${sanitized}`.slice(0, 64)
}

export type RotateInstallationIdentityFn = (
    registerWithRelay: (input: {
        readonly identity: InstallationPushIdentity
        readonly signRotationProof: (message: string) => Promise<string>
    }) => Promise<boolean>
) => Promise<InstallationPushIdentity>

export interface MobileChannelAdapter extends PersonalChannelAdapter {
    /**
     * Rotates the installation signing key at the relay: the candidate key
     * registers with a proof signed by the old key, and the store persists
     * the candidate only after the relay accepts. Returns false when no
     * rotation function is configured or the relay refuses.
     */
    rotateInstallation(http: PersonalChannelHttp): Promise<boolean>
}

export function createMobileChannelAdapter(input: {
    readonly relayUrl: string
    readonly getIdentity: () => Promise<InstallationPushIdentity>
    readonly rotateInstallationIdentity?: RotateInstallationIdentityFn
}): MobileChannelAdapter {
    const relayBase = input.relayUrl.replace(/\/+$/, '')
    const relayOrigin = new URL(relayBase).origin
    let registeredKey: string | null = null

    async function signRequest(
        identity: InstallationPushIdentity,
        body: string
    ): Promise<{
        readonly headers: Record<string, string>
        readonly timestamp: string
        readonly nonce: string
        readonly bodyHash: string
    }> {
        const timestamp = String(Math.floor(Date.now() / 1000))
        const nonce = crypto.randomUUID()
        const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(body))
        const bodyHash = [...new Uint8Array(hash)]
            .map(byte => byte.toString(16).padStart(2, '0'))
            .join('')
        const privateKey = await crypto.subtle.importKey(
            'pkcs8',
            decodeBase64Url(identity.privateKey),
            { name: 'Ed25519' },
            false,
            ['sign']
        )
        const signature = await crypto.subtle.sign(
            'Ed25519',
            privateKey,
            new TextEncoder().encode(`${timestamp}.${nonce}.${bodyHash}`)
        )
        return {
            headers: {
                'x-postdot-installation': identity.installationId,
                'x-postdot-timestamp': timestamp,
                'x-postdot-nonce': nonce,
                'x-postdot-signature': encodeBase64Url(new Uint8Array(signature)),
            },
            timestamp,
            nonce,
            bodyHash,
        }
    }

    async function signHeaders(
        identity: InstallationPushIdentity,
        body: string
    ): Promise<Record<string, string>> {
        return (await signRequest(identity, body)).headers
    }

    async function ensureRegistered(
        identity: InstallationPushIdentity,
        http: PersonalChannelHttp
    ): Promise<'registered' | 'unavailable' | 'conflict'> {
        const cacheKey = `${identity.installationId}:${identity.publicKey}`
        if (registeredKey === cacheKey) return 'registered'
        const body = JSON.stringify({
            installationId: identity.installationId,
            publicKey: identity.publicKey,
        })
        const result = await http.postJson({
            url: `${relayBase}/v1/installations`,
            origin: relayOrigin,
            headers: await signHeaders(identity, body),
            body,
        })
        if (result.status !== null && result.status >= 200 && result.status <= 299) {
            registeredKey = cacheKey
            return 'registered'
        }
        if (result.status === 409 || result.status === 401) return 'conflict'
        return 'unavailable'
    }

    const adapter: PersonalChannelAdapter = {
        id: mobileChannelId,
        secretRequired: false,
        testHint:
            'Check that a device is registered in the mobile app and that the relay URL is reachable.',
        validateConfiguration() {
            return {}
        },
        secretScope() {
            return ''
        },
        async send({ message, http, resolvePushDevices, invalidatePushDevice, touchPushDevice }) {
            if (resolvePushDevices === undefined) {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'Mobile push devices are not available on this installation',
                }
            }
            const devices = await resolvePushDevices()
            if (devices.length === 0) {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'No mobile device is registered for this account',
                }
            }
            const identity = await input.getIdentity()
            const registration = await ensureRegistered(identity, http)
            if (registration === 'conflict') {
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage: 'The push relay holds a different key for this installation',
                }
            }
            if (registration === 'unavailable') {
                return {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    errorMessage: 'The push relay could not be reached',
                }
            }

            const collapseId = mobileCollapseId(message)
            const plaintext: PushNotificationPlaintext = {
                title: truncateByBytes(message.title, maxTitleBytes),
                body: truncateByBytes(message.body, maxBodyBytes),
                url: message.url,
                severity: message.severity,
                kind: message.kind ?? 'unknown',
                ...(message.face === undefined ? {} : { face: message.face }),
            }
            // Encryption that fits the one decoded-byte cap, shrinking the
            // body if an unusually long URL still overflows a bucket, so
            // size alone never silently skips a device.
            const encryptForDevice = async (publicKey: string): Promise<string | null> => {
                let bodyBytes = maxBodyBytes
                for (let attempt = 0; attempt < 6; attempt++) {
                    const candidate: PushNotificationPlaintext = {
                        ...plaintext,
                        body: truncateByBytes(message.body, bodyBytes),
                    }
                    try {
                        const envelope = await encryptPushNotification(publicKey, candidate)
                        const ciphertextPart = envelope.split('.')[3] ?? ''
                        if (decodeBase64Url(ciphertextPart).byteLength <= maxPushCiphertextBytes) {
                            return envelope
                        }
                    } catch {
                        // Fall through to a smaller body below.
                    }
                    bodyBytes = Math.floor(bodyBytes / 2)
                }
                return null
            }
            const pushToDevice = async (
                device: PushDeviceTarget,
                ciphertext: string
            ): Promise<{
                readonly status: number | null
                readonly body: string
                readonly message: string | null
            }> => {
                const body = JSON.stringify({
                    platform: device.platform,
                    token: device.deviceToken,
                    ciphertext,
                    urgency: message.severity === 'success' ? 'normal' : 'high',
                    collapseId,
                })
                return http.postJson({
                    url: `${relayBase}/v1/push`,
                    origin: relayOrigin,
                    headers: await signHeaders(identity, body),
                    body,
                })
            }

            let sent = 0
            let retryable = 0
            let permanentDetail: string | null = null
            let firstExternalId: string | undefined
            for (const device of devices) {
                const ciphertext = await encryptForDevice(device.publicKey)
                if (ciphertext === null) {
                    continue
                }
                let result = await pushToDevice(device, ciphertext)
                if (result.status === 401) {
                    // The relay no longer knows this installation (pruned
                    // after 90 idle days, or its state was reset). Forget
                    // the memoized registration, register again and retry
                    // this device once. A 409 here keeps the conflict
                    // outcome below instead of looping.
                    registeredKey = null
                    const again = await ensureRegistered(identity, http)
                    if (again === 'registered') {
                        result = await pushToDevice(device, ciphertext)
                    } else if (again === 'conflict') {
                        permanentDetail ??=
                            'The push relay holds a different key for this installation'
                        continue
                    } else {
                        retryable += 1
                        continue
                    }
                }
                if (result.status !== null && result.status >= 200 && result.status <= 299) {
                    sent += 1
                    await touchPushDevice?.(device.deviceId)
                    if (firstExternalId === undefined) {
                        try {
                            const parsed = JSON.parse(result.body) as {
                                readonly messageId?: unknown
                            }
                            if (typeof parsed.messageId === 'string') {
                                firstExternalId = parsed.messageId
                            }
                        } catch {
                            // The status alone is the receipt.
                        }
                    }
                    continue
                }
                if (result.status === 410) {
                    await invalidatePushDevice?.(device.deviceId)
                    continue
                }
                if (result.status === 429 || result.status === null || result.status >= 500) {
                    retryable += 1
                    continue
                }
                // One bad device must never stop delivery to the rest: a
                // permanent refusal (400/401/403/409) is recorded for this
                // device and the loop moves on.
                permanentDetail ??=
                    result.message ??
                    `The push relay refused the alert with status ${result.status}`
            }
            if (sent > 0) {
                return firstExternalId === undefined
                    ? { type: 'published' }
                    : { type: 'published', externalId: firstExternalId }
            }
            if (retryable > 0) {
                return {
                    type: 'retryable_failure',
                    effectOccurred: false,
                    errorMessage: 'The push relay is unavailable',
                }
            }
            return {
                type: 'permanent_failure',
                effectOccurred: false,
                errorMessage:
                    permanentDetail ?? 'No registered mobile device could receive the alert',
            }
        },
    }

    return {
        ...adapter,
        async rotateInstallation(http: PersonalChannelHttp): Promise<boolean> {
            if (input.rotateInstallationIdentity === undefined) return false
            let accepted = false
            await input.rotateInstallationIdentity(
                async ({ identity: candidate, signRotationProof }) => {
                    const body = JSON.stringify({
                        installationId: candidate.installationId,
                        publicKey: candidate.publicKey,
                    })
                    const signed = await signRequest(candidate, body)
                    const proof = await signRotationProof(
                        `${signed.timestamp}.${signed.nonce}.${signed.bodyHash}.rotate`
                    )
                    const result = await http.postJson({
                        url: `${relayBase}/v1/installations`,
                        origin: relayOrigin,
                        headers: { ...signed.headers, 'x-postdot-rotation-proof': proof },
                        body,
                    })
                    accepted =
                        result.status !== null && result.status >= 200 && result.status <= 299
                    if (accepted) {
                        registeredKey = `${candidate.installationId}:${candidate.publicKey}`
                    }
                    return accepted
                }
            )
            return accepted
        },
    }
}
