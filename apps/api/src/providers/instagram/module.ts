import {
    instagramChannelProfile,
    INSTAGRAM_CAROUSEL_EXECUTION_REVISION,
    INSTAGRAM_EXECUTION_REVISION,
    INSTAGRAM_IMAGE_EXECUTION_REVISION,
} from '@postdot/instagram'

import type { ProviderWorkerContext } from '../worker-context'
import { instagramAccessTokenRenewal } from './access-token-renewal'
import { instagramApplicationPolicy } from './application-policy'
import { instagramCommentPolicy } from './comment-policy'
import { instagramConnectionHealthPolicy } from './connection-health'
import { instagramPublisherConnectionPolicy } from './connection-policy'
import { instagramSetup } from './setup'
import { createInstagramProviderAdapter } from './worker'
export const instagramModule = {
    id: 'instagram',
    health: instagramConnectionHealthPolicy,
    connection: instagramPublisherConnectionPolicy,
    profile: instagramChannelProfile,
    application: instagramApplicationPolicy,
    comments: instagramCommentPolicy,
    setup: instagramSetup,
    accessTokenRenewal: instagramAccessTokenRenewal,
} as const
export const createInstagramAdapters = ({
    publisher,
    fetcher: mastodonFetcher,
}: ProviderWorkerContext) =>
    (
        [
            INSTAGRAM_IMAGE_EXECUTION_REVISION,
            INSTAGRAM_CAROUSEL_EXECUTION_REVISION,
            INSTAGRAM_EXECUTION_REVISION,
        ] as const
    ).map(revision =>
        createInstagramProviderAdapter({
            revision,
            fetcher: mastodonFetcher,
            resolveOAuth: async applicationId =>
                (await publisher.resolveInstagramApplication(applicationId))?.oauth,
        })
    )
