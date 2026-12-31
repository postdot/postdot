import { cn } from '@postdot/ui/lib/utils'

import { api } from '@/lib/api'
import * as m from '@/paraglide/messages.js'

/** The pictures of a post inside a card of the conversation. */
export function PostPictures({
    projectId,
    media,
    className = 'mt-2.5',
}: {
    readonly projectId: string
    readonly media: readonly string[]
    readonly className?: string
}) {
    if (media.length === 0) return null
    return (
        <div
            className={cn(
                className,
                media.length > 1 && 'grid grid-cols-2 gap-1.5 sm:grid-cols-3'
            )}>
            {media.map(id => (
                <img
                    key={id}
                    src={api.mediaContentUrl(projectId, id, 'preview')}
                    alt={m.assistant_reference_media()}
                    loading="lazy"
                    className={
                        'rounded-md bg-surface-inset object-cover ' +
                        (media.length === 1 ? 'max-h-80 w-auto max-w-full' : 'aspect-square w-full')
                    }
                />
            ))}
        </div>
    )
}
