import type { BlueskyThreadReader } from '@postdot/bluesky'
import type { DailydevCommentsReader } from '@postdot/dailydev'
import type { DatabaseHandle } from '@postdot/db'
import type { DevtoCommentsReader } from '@postdot/devto'
import type { FacebookCommentsReader } from '@postdot/facebook'
import type { InstagramCommentsReader } from '@postdot/instagram'
import type { MastodonThreadReader } from '@postdot/mastodon'

import type { PublisherRuntime } from '../modules/publishers/runtime'
import { createBlueskyCommentsReader } from './bluesky/comments-reader'
import { createDailydevCommentsReader } from './dailydev/comments-reader'
import { createDevtoCommentsReader } from './devto/comments-reader'
import { createFacebookCommentsReader } from './facebook/comments-reader'
import { createInstagramCommentsReader } from './instagram/comments-reader'
import { linkedInCommentsReader } from './linkedin/comments-reader'
import { createMastodonCommentsReader } from './mastodon/comments-reader'
import { xCommentsReader } from './x/comments-reader'

export interface CommentReadContext {
    readonly projectId: string
    readonly publicationId: string
    readonly channelId: string
    readonly subjectId: string
    readonly externalId: string
    readonly externalUrl: string | null
    /** A channel published by hand has no account to read with (ADR-109). */
    readonly executionMode?: 'automatic' | 'manual'
    readonly publisher?: PublisherRuntime
    readonly database?: DatabaseHandle
}

export const providerCommentReaderIds = [
    'bluesky',
    'mastodon',
    'facebook',
    'instagram',
    'dailydev',
    'devto',
    'x',
    'linkedin',
] as const

export function createProviderCommentsReaders(options: {
    reader?: BlueskyThreadReader
    mastodonReader?: MastodonThreadReader
    facebookReader?: FacebookCommentsReader
    instagramReader?: InstagramCommentsReader
    dailydevReader?: DailydevCommentsReader
    devtoReader?: DevtoCommentsReader
}) {
    return [
        createBlueskyCommentsReader(options.reader),
        createMastodonCommentsReader(options.mastodonReader),
        createFacebookCommentsReader(options.facebookReader),
        createInstagramCommentsReader(options.instagramReader),
        createDailydevCommentsReader(options.dailydevReader),
        createDevtoCommentsReader(options.devtoReader),
        xCommentsReader,
        linkedInCommentsReader,
    ] as const
}
