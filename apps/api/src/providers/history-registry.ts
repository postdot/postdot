import type { PastPostsUnsupported } from '@postdot/core'

import { blueskyHistory } from './bluesky/history'
import { devtoHistory } from './devto/history'
import { facebookHistory } from './facebook/history'
import { ghostHistory } from './ghost/history'
import { hashnodeHistory } from './hashnode/history'
import type { HistoryReader } from './history-contract'
import { instagramHistory } from './instagram/history'
import { lemmyHistory } from './lemmy/history'
import { mastodonHistory } from './mastodon/history'
import { misskeyHistory } from './misskey/history'
import { pixelfedHistory } from './pixelfed/history'
import { redditHistory } from './reddit/history'
import { threadsHistory } from './threads/history'
import { wordpressHistory } from './wordpress/history'
import { xHistory } from './x/history'
import { youtubeHistory } from './youtube/history'

/** The networks that let an account read its own posts through the connection it already has. */
export const providerHistoryReaders: readonly HistoryReader[] = [
    mastodonHistory,
    blueskyHistory,
    misskeyHistory,
    pixelfedHistory,
    devtoHistory,
    ghostHistory,
    wordpressHistory,
    hashnodeHistory,
    threadsHistory,
    instagramHistory,
    facebookHistory,
    youtubeHistory,
    redditHistory,
    lemmyHistory,
    xHistory,
]

/** The others, and why there is no button. A network that is not named gives no reliable list. */
const withoutHistory: Readonly<Record<string, PastPostsUnsupported>> = {
    // Their applications ask to publish, and their lists need a permission of their own.
    linkedin: 'wider_authorization',
    tiktok: 'wider_authorization',
}

export function historyReader(
    network: string | null,
    readers: readonly HistoryReader[] = providerHistoryReaders
): HistoryReader | PastPostsUnsupported {
    if (network === null) return 'no_reliable_history'
    return (
        readers.find(reader => reader.id === network) ??
        withoutHistory[network] ??
        'no_reliable_history'
    )
}
