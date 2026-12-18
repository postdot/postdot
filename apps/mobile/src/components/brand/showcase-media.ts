import type { ImageSource } from 'expo-image'

/**
 * Showcase-only media tiles: local abstract light studies keyed by the
 * fixture asset ids, so sheet and card thumbnails render instantly with
 * no network. Imported only by screen components, so the PNG requires
 * never reach the unit tests that import the pure data modules.
 */
const showcaseMediaTiles: Readonly<Record<string, ImageSource>> = {
    'media-studio-1': require('../../../assets/media/showcase-dawn.png') as ImageSource,
    'media-studio-2': require('../../../assets/media/showcase-sky.png') as ImageSource,
    'media-studio-3': require('../../../assets/media/showcase-dusk.png') as ImageSource,
    'media-notes-1': require('../../../assets/media/showcase-sage.png') as ImageSource,
}

/** The local tile for a showcase media asset, or null when none is bundled. */
export function showcaseMediaSource(assetId: string): ImageSource | null {
    return showcaseMediaTiles[assetId] ?? null
}
