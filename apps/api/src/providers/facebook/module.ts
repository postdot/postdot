import {
    facebookChannelProfile,
    FACEBOOK_IMAGE_EXECUTION_REVISION,
    FACEBOOK_EXECUTION_REVISION,
} from '@postdot/facebook'

import type { ProviderWorkerContext } from '../worker-context'
import { facebookApplicationPolicy } from './application-policy'
import { facebookCommentPolicy } from './comment-policy'
import { facebookConnectionHealthPolicy } from './connection-health'
import { facebookPublisherConnectionPolicy } from './connection-policy'
import { facebookSetup } from './setup'
import { createFacebookProviderAdapter } from './worker'
export const facebookModule = {
    id: 'facebook',
    health: facebookConnectionHealthPolicy,
    connection: facebookPublisherConnectionPolicy,
    profile: facebookChannelProfile,
    application: facebookApplicationPolicy,
    comments: facebookCommentPolicy,
    setup: facebookSetup,
} as const
export const createFacebookAdapters = (_context: ProviderWorkerContext) =>
    ([FACEBOOK_IMAGE_EXECUTION_REVISION, FACEBOOK_EXECUTION_REVISION] as const).map(revision =>
        createFacebookProviderAdapter({ revision })
    )
