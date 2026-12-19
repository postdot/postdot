import { isXPostTextValid } from '@postdot/x'

import { withThreadExecution } from '../../modules/workflow/providers/thread'
import { applicationQuotePostsEnabled } from '../quote-contract'
import type { ProviderWorkerContext } from '../worker-context'
import { xApplicationPolicy } from './application-policy'
import { xCommentPolicy } from './comment-policy'
import { xConnectionHealthPolicy } from './connection-health'
import { xPublisherConnectionPolicy } from './connection-policy'
import { quotePolicy, quoteProfile, quoteRevision } from './quote'
import { xSetup } from './setup'
import { createXProviderAdapter } from './worker'
export const xModule = {
    id: 'x',
    health: xConnectionHealthPolicy,
    comments: xCommentPolicy,
    thread: {
        validateReceipt: (receipt: { externalId: string }) => /^\d+$/.test(receipt.externalId),
    },
    connection: xPublisherConnectionPolicy,
    profile: quoteProfile,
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
        withThreadExecution(adapter, quoteRevision, isXPostTextValid, {
            validateReceipt: xModule.thread.validateReceipt,
        }),
        withThreadExecution(adapter, 'post-v2', isXPostTextValid, {
            validateReceipt: xModule.thread.validateReceipt,
        }),
        createXProviderAdapter({
            oauth: publisher.x,
            resolveOAuth: publisher.resolveXOAuth,
        }),
    ]
}
