import { createSecretCipher } from '@postdot/db'
import type { OAuthFetcher } from '@postdot/oauth'

import type { ProviderRuntimeContext } from '../runtime-context'
import { createYouTubeUploadCheckpointStore } from './upload-checkpoints'

export interface YouTubeRuntimeOptions {
    readonly youtube?: { readonly fetcher?: OAuthFetcher }
}

export function createYouTubeRuntime({
    database,
    options,
    providerApplicationStore,
    now,
}: ProviderRuntimeContext) {
    const youtubeCallbackUri = new URL('/api/oauth/youtube/callback', options.apiOrigin).toString()

    async function resolveYouTubeApplication(applicationId?: string | null) {
        if (applicationId === null) return undefined
        const application = await providerApplicationStore.resolveProviderApplication(
            'youtube',
            applicationId
        )
        if (!application?.clientId || !application.clientSecret) return undefined

        return {
            applicationId: application.id,
            clientId: application.clientId,
            clientSecret: application.clientSecret,
            callbackUri: youtubeCallbackUri,
            fetcher: options.youtube?.fetcher,
        }
    }

    return {
        youtubeCallbackUri,
        youtubeUploadCheckpoints: createYouTubeUploadCheckpointStore(
            database,
            createSecretCipher({
                domain: 'postdot.youtube-upload-session',
                keyId: options.publisherEncryptionKeyId,
                key: options.publisherEncryptionKey,
                ...(options.publisherEncryptionReadKeys === undefined
                    ? {}
                    : { readKeys: options.publisherEncryptionReadKeys }),
            }),
            now
        ),
        resolveYouTubeApplication,
        persistYouTubeConnection: <T>(operation: () => Promise<T>) =>
            database.sql.transaction(operation, 'immediate'),
    }
}
