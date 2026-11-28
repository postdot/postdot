import type { MediaReference } from '@/lib/api'

const imagePreviewProcessor = 'postdot-image-preview'

export type MediaVariant = 'thumbnail' | 'preview'

export interface MediaImageSources {
    /** The fallback the browser loads when it ignores `srcSet`: always the original. */
    readonly src: string
    /** Every ready width of the image, for the browser to pick by its rendered size. */
    readonly srcSet?: string
}

/**
 * The sources of an image shown at a size the caller cannot fix in advance, such as a channel
 * preview. A single variant is wrong there: the 256 px thumbnail is blurry in a 400 px preview.
 * The browser picks among the ready stored previews and the original by the `sizes` the caller
 * gives, so the picture is never smaller than its rendered size.
 */
export function mediaImageSources(
    asset: MediaReference,
    contentUrl: (variant?: MediaVariant) => string
): MediaImageSources {
    const original = asset.representations.find(
        item => item.kind === 'original' && item.state === 'ready'
    )
    const src = contentUrl()
    // An animation would freeze in a still preview, and an image without a width cannot be
    // described to the browser: the original alone is right for both.
    if (!original?.width || original.isAnimated) return { src }
    const candidates = new Map<number, string>()
    for (const item of asset.representations) {
        if (
            item.kind !== 'derived' ||
            item.state !== 'ready' ||
            item.processorId !== imagePreviewProcessor ||
            item.recipeJson === null ||
            !item.width ||
            item.width >= original.width
        )
            continue
        const variant = previewVariant(item.recipeJson)
        if (variant !== undefined && !candidates.has(item.width))
            candidates.set(item.width, contentUrl(variant))
    }
    candidates.set(original.width, src)
    return {
        src,
        srcSet: [...candidates]
            .sort(([left], [right]) => left - right)
            .map(([width, url]) => `${url} ${width}w`)
            .join(', '),
    }
}

function previewVariant(recipeJson: string): MediaVariant | undefined {
    try {
        const variant = (JSON.parse(recipeJson) as { variant?: unknown }).variant
        return variant === 'thumbnail' || variant === 'preview' ? variant : undefined
    } catch {
        return undefined
    }
}

/**
 * The `sizes` of a picture shown up to about half the screen: a channel preview or a media
 * dialog. Browsers that measure the rendered box (`auto`, lazy images) pick by that box; the
 * others assume the widest case.
 */
export const mediaPreviewSizes = 'auto, (min-width: 1024px) 40vw, 100vw'
