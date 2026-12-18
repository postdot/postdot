import {
    listMastodonCustomEmoji,
    normalizeMastodonInstanceOrigin,
    searchMastodonAccounts,
} from '@postdot/mastodon'

import { resolveComposerAccessToken, type ComposerReads } from '../composer-contract'

function readOrigin(endpointUrl: string | null): string | null {
    if (endpointUrl === null) return null
    try {
        return normalizeMastodonInstanceOrigin(endpointUrl)
    } catch {
        return null
    }
}

/**
 * The composer reads of a server that speaks the Mastodon client API: the custom
 * emoji list the picker offers and the account search a mention completes from.
 * The emoji list is public on most servers, so the token travels only when the
 * credential decrypts; the account search always requires it.
 */
export const mastodonComposerReads: ComposerReads = {
    emoji: {
        origin: readOrigin,
        list: async (target, context, origin) => {
            const accessToken = await resolveComposerAccessToken(target, context)
            const result = await listMastodonCustomEmoji({
                baseUrl: origin,
                ...(accessToken === null ? {} : { accessToken }),
                fetcher: context.fetcher,
            })
            if (result.kind !== 'success') return null
            return result.emojis.map(emoji => ({
                shortcode: emoji.shortcode,
                imageUrl: emoji.imageUrl,
                staticImageUrl: emoji.staticImageUrl,
                category: emoji.category,
            }))
        },
    },
    mentions: {
        search: async (target, context, query) => {
            const origin = readOrigin(target.endpointUrl)
            const accessToken = await resolveComposerAccessToken(target, context)
            if (origin === null || accessToken === null) return { kind: 'not_connected' }
            const result = await searchMastodonAccounts({
                baseUrl: origin,
                accessToken,
                query: query.q,
                ...(query.limit === undefined ? {} : { limit: query.limit }),
                fetcher: context.fetcher,
            })
            if (result.kind !== 'success') return { kind: 'unavailable' }
            return {
                kind: 'success',
                suggestions: result.accounts.map(account => ({
                    id: account.id,
                    handle: account.acct,
                    displayName: account.displayName,
                    avatarUrl: account.avatarUrl,
                })),
            }
        },
    },
}
