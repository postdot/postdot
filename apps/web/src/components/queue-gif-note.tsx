import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

/**
 * Why a channel published without the post's GIF, kept out of the queue's static closure: a page
 * of rows shows it only where a channel left the GIF out.
 */
export function QueueGifNote({ reason }: { readonly reason: string | null }) {
    useLanguage()
    return (
        <span data-queue-gif-omitted="true" className="truncate text-xs text-muted-foreground">
            {reason === 'reupload_not_enabled'
                ? m.publication_gif_omitted_opt_in_note()
                : m.publication_gif_omitted_note()}
        </span>
    )
}
