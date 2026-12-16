import type { InstallationPushIdentity } from '@postdot/db'

import { decodeBase64Url, encryptPushNotification, encodeBase64Url } from '../push-crypto'
import type { PersonalChannelAdapter, PersonalChannelHttp } from './adapter'

/**
 * Mobile app channel (ADR-115). Encrypts each alert to every registered
 * device key and hands ciphertext to the push relay, which forwards it to
 * FCM/APNs. The relay and this adapter never need the plaintext beyond the
 * shared sender that built the message. A device the relay reports as
 * invalid is deleted server-side; one accepted device makes the delivery
 * published.
 */

export const mobileChannelId = 'mobile'

export function createMobileChannelAdapter(input: {
    readonly relayUrl: string
    readonly getIdentity: () => Promise<InstallationPushIdentity>
}): PersonalChannelAdapter {
    const relayBase = input.relayUrl.replace(/\/+$/, '')
    const relayOrigin = new URL(relayBase).origin
    let registeredKey: string | null = null

    async function signHeaders(
        identity: InstallationPushIdentity,
        body: string
    ): Promise<Record<string, string>> {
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
            'x-postdot-installation': identity.installationId,
            'x-postdot-timestamp': timestamp,
            'x-postdot-nonce': nonce,
            'x-postdot-signature': encodeBase64Url(new Uint8Array(signature)),
        }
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

    return {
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

            let sent = 0
            let retryable = 0
            let firstExternalId: string | undefined
            for (const device of devices) {
                let ciphertext: string
                try {
                    ciphertext = await encryptPushNotification(device.publicKey, {
                        title: message.title,
                        body: message.body,
                        url: message.url,
                        severity: message.severity,
                        kind: message.kind ?? 'unknown',
                    })
                } catch {
                    continue
                }
                const body = JSON.stringify({
                    platform: device.platform,
                    token: device.deviceToken,
                    ciphertext,
                    urgency: message.severity === 'success' ? 'normal' : 'high',
                })
                const result = await http.postJson({
                    url: `${relayBase}/v1/push`,
                    origin: relayOrigin,
                    headers: await signHeaders(identity, body),
                    body,
                })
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
                // 400/401/403/409 from the relay will not succeed on retry.
                // A device that already accepted makes this a publish.
                if (sent > 0) {
                    return firstExternalId === undefined
                        ? { type: 'published' }
                        : { type: 'published', externalId: firstExternalId }
                }
                return {
                    type: 'permanent_failure',
                    effectOccurred: false,
                    errorMessage:
                        result.message ??
                        `The push relay refused the alert with status ${result.status}`,
                }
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
                errorMessage: 'No registered mobile device could receive the alert',
            }
        },
    }
}
