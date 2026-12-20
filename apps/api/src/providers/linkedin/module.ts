import type { ProviderWorkerContext } from '../worker-context'
import { linkedinApplicationPolicy } from './application-policy'
import { linkedInCommentPolicy } from './comment-policy'
import { linkedInConnectionHealthPolicy } from './connection-health'
import { linkedInPublisherConnectionPolicy } from './connection-policy'
import { quotePolicy, quoteProfile, quoteRevision } from './quote'
import { linkedinSetup } from './setup'
import { createLinkedInProviderAdapter } from './worker'
export const linkedinModule = {
    id: 'linkedin',
    health: linkedInConnectionHealthPolicy,
    replies: linkedInCommentPolicy,
    connection: linkedInPublisherConnectionPolicy,
    profile: quoteProfile,
    quote: quotePolicy,
    application: linkedinApplicationPolicy,
    setup: linkedinSetup,
} as const
export const createLinkedinAdapters = ({ publisher }: ProviderWorkerContext) => [
    createLinkedInProviderAdapter({
        revision: quoteRevision,
        oauth: publisher.linkedin,
        resolveOAuth: publisher.resolveLinkedInOAuth,
    }),
    createLinkedInProviderAdapter({
        revision: 'member-post-v2',
        oauth: publisher.linkedin,
        resolveOAuth: publisher.resolveLinkedInOAuth,
    }),
    createLinkedInProviderAdapter({
        revision: 'member-post-v3',
        oauth: publisher.linkedin,
        resolveOAuth: publisher.resolveLinkedInOAuth,
    }),
    createLinkedInProviderAdapter({
        oauth: publisher.linkedin,
        resolveOAuth: publisher.resolveLinkedInOAuth,
    }),
]
