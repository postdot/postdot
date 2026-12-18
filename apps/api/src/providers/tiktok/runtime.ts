import { createSecretCipher } from '@postdot/db'
import type { TikTokFetcher } from '@postdot/tiktok'

import type { ProviderRuntimeContext } from '../runtime-context'
import { createTikTokPublishCheckpointStore } from './publish-checkpoints'

export interface TikTokRuntimeOptions {
    readonly tiktok?: { readonly fetcher?: TikTokFetcher }
}

export function createTikTokRuntime({ database, options, now }: ProviderRuntimeContext) {
    return {
        tiktokFetcher: options.tiktok?.fetcher,
        tiktokPublishCheckpoints: createTikTokPublishCheckpointStore(
            database,
            createSecretCipher({
                domain: 'postdot.tiktok-upload-url',
                keyId: options.publisherEncryptionKeyId,
                key: options.publisherEncryptionKey,
                ...(options.publisherEncryptionReadKeys === undefined
                    ? {}
                    : { readKeys: options.publisherEncryptionReadKeys }),
            }),
            now
        ),
    }
}
