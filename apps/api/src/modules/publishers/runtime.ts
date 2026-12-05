import {
    createAuthorizationAttemptStore,
    createPublisherCredentialCipher,
    createPublisherCredentialStore,
    createPublisherStore,
    createProviderApplicationStore,
    createSecretCipher,
    createWebhookSecretCipher,
    type DatabaseHandle,
} from '@postdot/db'
import { validateReturnPath } from '@postdot/oauth'

import {
    providerApplicationPolicies,
    publisherConnectionPolicies,
    createProviderRuntime,
    configuredDeploymentApplications,
    type ProviderRuntimeOptions,
} from '../../providers/registry'
export interface PublisherRuntimeBaseOptions {
    readonly apiOrigin: string
    readonly webOrigin: string
    readonly publisherEncryptionKey: Uint8Array
    readonly publisherEncryptionKeyId: string
    readonly publisherEncryptionReadKeys?: ReadonlyMap<string, Uint8Array>
    readonly now?: () => number
    readonly createId?: () => string
}
export type PublisherRuntimeOptions = PublisherRuntimeBaseOptions & ProviderRuntimeOptions
export function createPublisherRuntime(database: DatabaseHandle, options: PublisherRuntimeOptions) {
    const now = options.now ?? Date.now
    const createId = options.createId ?? (() => crypto.randomUUID())
    const keys = {
        keyId: options.publisherEncryptionKeyId,
        key: options.publisherEncryptionKey,
        ...(options.publisherEncryptionReadKeys === undefined
            ? {}
            : { readKeys: options.publisherEncryptionReadKeys }),
    }
    const cipher = createPublisherCredentialCipher(keys)
    const applicationCipher = createSecretCipher({
        domain: 'postdot.provider-application',
        ...keys,
    })
    const webhookSecretCipher = createWebhookSecretCipher(keys)
    const providerApplicationStore = createProviderApplicationStore(database, {
        policies: providerApplicationPolicies,
        cipher: applicationCipher,
        now,
        createId,
    })
    const credentialStore = createPublisherCredentialStore(database, { cipher, now, createId })
    const publisherStore = createPublisherStore(database, {
        credentialRevoker: credentialStore,
        connectionPolicies: publisherConnectionPolicies,
        now,
        createId,
    })
    const authorizationAttemptStore = createAuthorizationAttemptStore(database, {
        cipher,
        validateReturnPath: path => validateReturnPath(path, ['/dashboard']),
        now,
        createId,
    })
    const deploymentApplicationProviders = configuredDeploymentApplications(options)
    const listConfiguredApplicationProviders = async (): Promise<readonly string[]> => {
        const stored = await providerApplicationStore.listProviderApplicationConfigurations()
        const providers = new Set<string>(deploymentApplicationProviders)
        for (const configuration of stored) {
            if (configuration.state === 'active') providers.add(configuration.providerId)
        }
        return Array.from(providers).sort()
    }
    return {
        apiOrigin: options.apiOrigin,
        webOrigin: options.webOrigin,
        now,
        publisherStore,
        credentialStore,
        authorizationAttemptStore,
        providerApplicationStore,
        webhookSecretCipher,
        listConfiguredApplicationProviders,
        ...createProviderRuntime({ database, options, providerApplicationStore, now }),
    }
}
export type PublisherRuntime = ReturnType<typeof createPublisherRuntime>
