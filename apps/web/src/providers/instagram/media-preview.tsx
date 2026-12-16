import { IconButton } from '@postdot/ui/components/icon-button'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { AltArrowRightIcon } from '@solar-icons/react/linear/alt-arrow-right'
import { useState } from 'react'

import { MediaPreview, readyRepresentation } from '@/components/media-asset-card'
import type { MediaReference } from '@/lib/api'
import { mediaPreviewSizes } from '@/lib/media-image-sources'
import { formatMessageNumber } from '@/lib/message-number'
import type { MediaSelection } from '@/lib/target-media'
import * as m from '@/paraglide/messages.js'

export function InstagramMediaPreview({
    media,
    mediaSelections,
}: {
    readonly media: readonly MediaReference[]
    readonly mediaSelections?: readonly MediaSelection[]
}) {
    const [position, setPosition] = useState(0)
    if (media.length === 0) return null
    const index = Math.min(position, media.length - 1)
    const asset = media[index]!
    const description =
        mediaSelections?.find(item => item.assetId === asset.asset.id)?.accessibilityText ??
        asset.asset.defaultAccessibilityText ??
        ''
    return (
        // Instagram draws the media edge to edge, the carousel's arrows over its sides and its
        // position in a pill at the top right.
        <div data-instagram-carousel-preview className="relative min-w-0">
            <div data-publication-preview-media className="overflow-hidden bg-surface-inset">
                <MediaPreview
                    projectId={asset.asset.projectId}
                    asset={asset}
                    representation={readyRepresentation(asset)}
                    alt={description}
                    sizes={mediaPreviewSizes}
                    className="block h-auto max-h-[560px] w-full object-cover"
                />
            </div>
            {media.length > 1 ? (
                <>
                    <span
                        className="absolute end-3 top-3 rounded-full bg-black/60 px-2 py-0.5 text-xs tabular-nums text-white"
                        aria-live="polite">
                        {m.media_viewer_position({
                            current: formatMessageNumber(index + 1),
                            total: formatMessageNumber(media.length),
                        })}
                    </span>
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="absolute start-2 top-1/2 -translate-y-1/2 rounded-full bg-white/85 text-black hover:bg-white"
                        label={m.media_viewer_previous()}
                        onClick={() => setPosition((index - 1 + media.length) % media.length)}>
                        <AltArrowLeftIcon aria-hidden="true" />
                    </IconButton>
                    <IconButton
                        type="button"
                        variant="ghost"
                        size="icon-sm"
                        className="absolute end-2 top-1/2 -translate-y-1/2 rounded-full bg-white/85 text-black hover:bg-white"
                        label={m.media_viewer_next()}
                        onClick={() => setPosition((index + 1) % media.length)}>
                        <AltArrowRightIcon aria-hidden="true" />
                    </IconButton>
                </>
            ) : null}
        </div>
    )
}
