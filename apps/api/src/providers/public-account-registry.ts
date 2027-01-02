import { blueskyPublicAccount } from './bluesky/public-account'
import { mastodonPublicAccount } from './mastodon/public-account'
import type { PublicAccountReader } from './public-account-contract'

/** The networks where anybody may read what an account publishes. */
export const providerPublicAccounts: readonly PublicAccountReader[] = [
    mastodonPublicAccount,
    blueskyPublicAccount,
]
