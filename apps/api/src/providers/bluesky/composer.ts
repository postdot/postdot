import { searchBlueskyActorsTypeahead } from '@postdot/bluesky'

import type { ComposerReads } from '../composer-contract'

/**
 * The composer reads of the public AppView: the typeahead account search a
 * mention completes from. The endpoint is public, the same origin the thread
 * reader already uses, so no credential travels with the read. There is no
 * custom emoji list on this network.
 */
export const blueskyComposerReads: ComposerReads = {
    mentions: {
        search: async (_target, context, query) => {
            const result = await searchBlueskyActorsTypeahead({
                query: query.q,
                ...(query.limit === undefined ? {} : { limit: query.limit }),
                fetcher: context.fetcher,
            })
            if (result.kind !== 'success') return { kind: 'unavailable' }
            return {
                kind: 'success',
                suggestions: result.actors.map(actor => ({
                    id: actor.did,
                    handle: actor.handle,
                    displayName: actor.displayName,
                    avatarUrl: actor.avatarUrl,
                })),
            }
        },
    },
}
