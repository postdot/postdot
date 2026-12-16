import type { ImageSource } from 'expo-image'

import { channelImageSource, type MobileCredentials } from '../../lib/api'
import { SHOWCASE_ENABLED } from '../../lib/showcase'

/**
 * Showcase-only channel pictures: one local tile per account identity.
 * The three channels named "Northwind Studio" (Mastodon, LinkedIn, Medium)
 * share one monogram mark; the handle-named accounts get calm gradient
 * tiles. No people or brand marks. Imported only by screen components, so
 * the PNG requires never reach the unit tests that import the pure
 * showcase data module.
 */
const studioMark = require('../../../assets/avatars/northwind-studio.png') as ImageSource
const showcaseAvatars: Readonly<Record<string, ImageSource>> = {
    'ch-bluesky': require('../../../assets/avatars/northwind-builds.png') as ImageSource,
    'ch-mastodon': studioMark,
    'ch-linkedin': studioMark,
    'ch-instagram': require('../../../assets/avatars/northwind-at-studio.png') as ImageSource,
    'ch-tiktok': require('../../../assets/avatars/northwindstudio.png') as ImageSource,
    'ch-medium': studioMark,
}

/**
 * The picture a channel avatar shows: the showcase tile in showcase
 * builds, otherwise the channel's real identity image resolved against
 * the installation with its session headers, or null for the initials
 * fallback when the channel carries no image.
 */
export function channelAvatarSource(input: {
    readonly channelId?: string
    readonly imageUrl?: string | null
    readonly serverUrl?: string | null
    readonly credentials?: MobileCredentials | null
}): ImageSource | null {
    if (SHOWCASE_ENABLED && input.channelId !== undefined) {
        const tile = showcaseAvatars[input.channelId]
        if (tile !== undefined) return tile
    }
    const imageUrl = input.imageUrl
    if (imageUrl === undefined || imageUrl === null || imageUrl.length === 0) return null
    if (
        input.serverUrl !== undefined &&
        input.serverUrl !== null &&
        input.credentials !== undefined &&
        input.credentials !== null
    ) {
        return channelImageSource(imageUrl, input.serverUrl, input.credentials)
    }
    return { uri: imageUrl }
}
