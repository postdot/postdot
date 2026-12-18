import { Button } from '@postdot/ui/components/button'
import { CloseIcon } from '@solar-icons/react/linear/close'

import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import type { PostGif } from './use-post-composition'

/**
 * The post's GIF, shown where the other media shows: a small animated tile the person can
 * remove. It is a provider reference, so the tile shows the provider's own preview and keeps
 * the attribution the provider requires beside it.
 */
export function GifAttachmentTile({
    gif,
    readOnly,
    onRemove,
}: {
    readonly gif: PostGif
    readonly readOnly: boolean
    readonly onRemove: () => void
}) {
    useLanguage()
    return (
        <figure className="border-border bg-card relative w-32 shrink-0 overflow-hidden rounded-lg border">
            <img
                src={gif.previewUrl}
                alt={gif.title}
                width={gif.width ?? 128}
                height={gif.height ?? 96}
                className="h-24 w-full object-cover"
                data-post-gif-tile="true"
            />
            <figcaption className="flex items-center justify-between gap-1 px-2 py-1">
                <span className="text-muted-foreground text-[10px] font-semibold tracking-wide">
                    GIF
                </span>
                <span className="text-muted-foreground truncate text-[10px]">KLIPY</span>
            </figcaption>
            {readOnly ? null : (
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute top-1 right-1 size-6"
                    aria-label={m.common_remove()}
                    onClick={onRemove}>
                    <CloseIcon aria-hidden="true" className="size-4" />
                </Button>
            )}
        </figure>
    )
}
