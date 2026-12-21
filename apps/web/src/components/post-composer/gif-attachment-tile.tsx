import { gifProviderAttribution } from '@postdot/core'
import { Button } from '@postdot/ui/components/button'

import { useLanguage } from '@/lib/i18n'
import * as m from '@/paraglide/messages.js'

import type { PostGif } from './use-post-composition'

/**
 * The post's GIF, shown where the other media shows: the provider's own preview, removable,
 * with the attribution the provider requires beside it.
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
        <div className="border-border bg-card relative w-32 shrink-0 overflow-hidden rounded-lg border">
            <img
                src={gif.previewUrl}
                alt={gif.title}
                width={gif.width ?? 128}
                height={gif.height ?? 96}
                className="h-24 w-full object-cover"
                data-post-gif-tile="true"
            />
            <div className="text-muted-foreground flex items-center justify-between px-2 py-1 text-[10px]">
                <span className="font-semibold tracking-wide">GIF</span>
                <span>{gifProviderAttribution(gif.provider).siteName}</span>
            </div>
            {readOnly ? null : (
                <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="absolute top-1 right-1 size-6"
                    aria-label={m.common_remove()}
                    onClick={onRemove}>
                    <span aria-hidden="true">×</span>
                </Button>
            )}
        </div>
    )
}
