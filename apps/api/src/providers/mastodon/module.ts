import {
    readMastodonStatusOptions,
    MASTODON_IMAGE_EXECUTION_CONTRACT_REVISION,
    MASTODON_VIDEO_EXECUTION_CONTRACT_REVISION,
} from '@postdot/mastodon'

import { withThreadExecution } from '../../modules/workflow/providers/thread'
import type { ProviderWorkerContext } from '../worker-context'
import { mastodonCommentPolicy } from './comment-policy'
import { mastodonComposerReads } from './composer'
import { mastodonPublisherConnectionPolicy } from './connection-policy'
import { quotePolicy, quoteProfile, quoteRevision } from './quote'
import { createMastodonProviderAdapter } from './worker'

/**
 * A thread publishes as public, unlisted or followers-only. An absent visibility is the
 * channel's default, the same one a single status publishes with, so it never blocks a
 * thread that was written without choosing one.
 */
const threadVisibilityRefusal = (content: Readonly<Record<string, unknown>>) => {
    const { visibility } = content
    if (visibility === undefined) return null
    return typeof visibility === 'string' && ['public', 'unlisted', 'private'].includes(visibility)
        ? null
        : 'Choose public, unlisted or followers-only visibility for the thread'
}

export const mastodonModule = {
    id: 'mastodon',
    thread: {
        validateReceipt: (receipt: { externalId: string }) => /^\d+$/.test(receipt.externalId),
    },
    connection: mastodonPublisherConnectionPolicy,
    profile: quoteProfile,
    quote: quotePolicy,
    comments: mastodonCommentPolicy,
    composer: mastodonComposerReads,
} as const
export const createMastodonAdapters = ({ fetcher: mastodonFetcher }: ProviderWorkerContext) => [
    withThreadExecution(
        createMastodonProviderAdapter({ fetcher: mastodonFetcher }),
        quoteRevision,
        text => text.length <= 500,
        {
            validateContent: threadVisibilityRefusal,
            validateReceipt: mastodonModule.thread.validateReceipt,
            // Only the first message quotes; every message keeps who may quote it.
            continuationContent: content => ({
                text: content.text,
                media: [],
                ...readMastodonStatusOptions(content),
                ...(content.quoteApprovalPolicy === undefined
                    ? {}
                    : { quoteApprovalPolicy: content.quoteApprovalPolicy }),
            }),
        }
    ),
    withThreadExecution(
        createMastodonProviderAdapter({ fetcher: mastodonFetcher }),
        'status-v4',
        text => text.length <= 500,
        {
            validateContent: threadVisibilityRefusal,
            validateReceipt: mastodonModule.thread.validateReceipt,
            continuationContent: content => ({
                text: content.text,
                media: [],
                ...readMastodonStatusOptions(content),
            }),
        }
    ),
    createMastodonProviderAdapter({
        revision: MASTODON_IMAGE_EXECUTION_CONTRACT_REVISION,
        fetcher: mastodonFetcher,
    }),
    createMastodonProviderAdapter({
        revision: MASTODON_VIDEO_EXECUTION_CONTRACT_REVISION,
        fetcher: mastodonFetcher,
    }),
    createMastodonProviderAdapter({
        fetcher: mastodonFetcher,
    }),
]
