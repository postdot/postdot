import {
    createSecretCipher,
    encryptedSecretEnvelopeVersion,
    type EncryptedSecretEnvelope,
    type SecretKeyOptions,
    type SecretCipher,
} from './encrypted-secret-crypto'

export const webhookSecretEnvelopeVersion = encryptedSecretEnvelopeVersion

export type EncryptedWebhookSecret = EncryptedSecretEnvelope
export type WebhookSecretCipher = SecretCipher

export type CreateWebhookSecretCipherOptions = SecretKeyOptions

export function createWebhookSecretCipher(
    options: CreateWebhookSecretCipherOptions
): WebhookSecretCipher {
    return createSecretCipher({
        domain: 'postdot.webhook-subscription-secret',
        ...options,
    })
}
