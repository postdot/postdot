import {
    BLUESKY_THREAD_REVISIONS,
    blueskyGalleryChannelProfile,
    isBlueskyThreadReceipt,
} from '@postdot/bluesky'

import { withThreadExecution } from '../../modules/workflow/providers/thread'
import type { ProviderWorkerContext } from '../worker-context'
import { blueskyApplicationPolicy } from './application-policy'
import { blueskyCommentPolicy } from './comment-policy'
import { blueskyComposerReads } from './composer'
import { blueskyConnectionHealthPolicy } from './connection-health'
import { blueskyPublisherConnectionPolicy } from './connection-policy'
import { quotePolicy } from './quote'
import { createBlueskyProviderAdapter } from './worker'
export const blueskyModule = {
    id: 'bluesky',
    health: blueskyConnectionHealthPolicy,
    thread: { validateReceipt: isBlueskyThreadReceipt },
    connection: blueskyPublisherConnectionPolicy,
    profile: blueskyGalleryChannelProfile,
    quote: quotePolicy,
    application: blueskyApplicationPolicy,
    comments: blueskyCommentPolicy,
    composer: blueskyComposerReads,
} as const
export const createBlueskyAdapters = ({ publisher }: ProviderWorkerContext) => [
    ...BLUESKY_THREAD_REVISIONS.map(revision =>
        withThreadExecution(
            createBlueskyProviderAdapter({
                oauth: publisher.bluesky,
                resolveOAuth: publisher.resolveBlueskyOAuth,
            }),
            revision,
            text =>
                text.length <= 3000 &&
                [...new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(text)]
                    .length <= 300,
            {
                validateReceipt: (receipt, target) =>
                    isBlueskyThreadReceipt(receipt, target.externalAccountId),
            }
        )
    ),
    ...(['post-v1', 'post-v2', 'post-v3'] as const).map(revision =>
        createBlueskyProviderAdapter({
            revision,
            oauth: publisher.bluesky,
            resolveOAuth: publisher.resolveBlueskyOAuth,
        })
    ),
]
