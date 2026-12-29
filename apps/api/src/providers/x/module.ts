import { isXPostTextValid, X_THREAD_REVISIONS, xGalleryChannelProfile } from '@postdot/x'

import { withThreadExecution } from '../../modules/workflow/providers/thread'
import { applicationQuotePostsEnabled } from '../quote-contract'
import type { ProviderWorkerContext } from '../worker-context'
import { xApplicationPolicy } from './application-policy'
import { xCommentPolicy } from './comment-policy'
import { xConnectionHealthPolicy } from './connection-health'
import { xPublisherConnectionPolicy } from './connection-policy'
import { quotePolicy } from './quote'
import { xSetup } from './setup'
import { createXProviderAdapter, xContinuationContent } from './worker'
export const xModule = {
    id: 'x',
    health: xConnectionHealthPolicy,
    comments: xCommentPolicy,
    thread: {
        validateReceipt: (receipt: { externalId: string }) => /^\d+$/.test(receipt.externalId),
    },
    connection: xPublisherConnectionPolicy,
    profile: xGalleryChannelProfile,
    quote: quotePolicy,
    application: xApplicationPolicy,
    setup: xSetup,
} as const
export const createXAdapters = ({ publisher }: ProviderWorkerContext) => {
    const quotePostsEnabled = (providerApplicationId: string | null) =>
        applicationQuotePostsEnabled(publisher.providerApplicationStore, providerApplicationId)
    const adapter = createXProviderAdapter({
        oauth: publisher.x,
        resolveOAuth: publisher.resolveXOAuth,
        quotePostsEnabled,
    })
    return [
        ...X_THREAD_REVISIONS.map(revision =>
            withThreadExecution(adapter, revision, isXPostTextValid, {
                validateReceipt: xModule.thread.validateReceipt,
                continuationContent: xContinuationContent,
            })
        ),
        createXProviderAdapter({
            oauth: publisher.x,
            resolveOAuth: publisher.resolveXOAuth,
        }),
    ]
}
