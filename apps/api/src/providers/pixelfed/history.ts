import { normalizePixelfedInstanceUrl } from '@postdot/pixelfed'

import { statusesReader } from '../history-statuses'

/** Pixelfed answers as Mastodon does: https://docs.pixelfed.org/technical-documentation/api */
export const pixelfedHistory = statusesReader({
    id: 'pixelfed',
    provenance: 'pixelfed.api.status.counts',
    normalizeOrigin: normalizePixelfedInstanceUrl,
    readsPrivate: () => true,
})
