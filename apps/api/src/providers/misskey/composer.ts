import { listMisskeyCustomEmoji, normalizeMisskeySiteUrl } from '@postdot/misskey'

import type { ComposerReads } from '../composer-contract'

/**
 * The composer reads of a Misskey server and its compatible forks. The emoji
 * list endpoint is public, so no credential travels with the read; the server
 * has no account search this surface offers yet.
 */
export const misskeyComposerReads: ComposerReads = {
    emoji: {
        origin: endpointUrl => {
            if (endpointUrl === null) return null
            try {
                return normalizeMisskeySiteUrl(endpointUrl)
            } catch {
                return null
            }
        },
        list: async (_target, context, origin) => {
            const result = await listMisskeyCustomEmoji({
                siteUrl: origin,
                fetcher: context.fetcher,
            })
            if (result.kind !== 'success') return null
            return result.emojis.map(emoji => ({
                shortcode: emoji.name,
                imageUrl: emoji.imageUrl,
                staticImageUrl: emoji.imageUrl,
                category: emoji.category,
            }))
        },
    },
}
