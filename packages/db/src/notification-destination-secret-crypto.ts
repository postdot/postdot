import {
    createSecretCipher,
    encryptedSecretEnvelopeVersion,
    type EncryptedSecretEnvelope,
    type SecretKeyOptions,
    type SecretCipher,
} from './encrypted-secret-crypto'

export const notificationDestinationSecretEnvelopeVersion = encryptedSecretEnvelopeVersion

export type EncryptedNotificationDestinationSecret = EncryptedSecretEnvelope
export type NotificationDestinationSecretCipher = SecretCipher

export type CreateNotificationDestinationSecretCipherOptions = SecretKeyOptions

export function createNotificationDestinationSecretCipher(
    options: CreateNotificationDestinationSecretCipherOptions
): NotificationDestinationSecretCipher {
    return createSecretCipher({
        domain: 'postdot.notification-destination-secret',
        ...options,
    })
}
