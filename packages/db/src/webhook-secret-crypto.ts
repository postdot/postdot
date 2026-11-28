import {
    createSecretCipher,
    encryptedSecretEnvelopeVersion,
    type EncryptedSecretEnvelope,
    type SecretCipher,
} from './encrypted-secret-crypto'

export const webhookSecretEnvelopeVersion = encryptedSecretEnvelopeVersion

export type EncryptedWebhookSecret = EncryptedSecretEnvelope
export type WebhookSecretCipher = SecretCipher

export interface CreateWebhookSecretCipherOptions {
    readonly keyId: string
    readonly key: Uint8Array
}

export function createWebhookSecretCipher(
    options: CreateWebhookSecretCipherOptions
): WebhookSecretCipher {
    return createSecretCipher({
        domain: 'postdot.webhook-subscription-secret',
        keyId: options.keyId,
        key: options.key,
    })
}
