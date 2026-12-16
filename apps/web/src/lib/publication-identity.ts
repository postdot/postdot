import { shortExcerpt } from '@postdot/core'

import type { PublicationSummary } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

import { formatMessageNumber } from './message-number'

export function publicationIdentityLabel(
    publication: Pick<PublicationSummary, 'postTitle' | 'sourceExcerpt' | 'mediaCount'>
) {
    const title = publication.postTitle?.trim()
    if (title) return title
    const excerpt = publication.sourceExcerpt?.trim()
    if (excerpt) return shortExcerpt(excerpt, 90)
    if (publication.mediaCount > 0) {
        return m.publication_media_count({ count: formatMessageNumber(publication.mediaCount) })
    }
    return m.publication_untitled()
}

export { shortExcerpt } from '@postdot/core'
