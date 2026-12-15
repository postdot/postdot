import type { ImageSource } from 'expo-image'

import { channelImageSource, type MobileCredentials } from '../../lib/api'
import { SHOWCASE_ENABLED } from '../../lib/showcase'

/**
 * Showcase-only channel pictures: six abstract local tiles, one per
 * fixture channel, drawn without people or brand marks. Imported only by
 * screen components, so the PNG requires never reach the unit tests that
 * import the pure showcase data module.
 */
const showcaseAvatars: Readonly<Record<string, ImageSource>> = {
    'ch-bluesky': require('../../../assets/avatars/bluesky.png') as ImageSource,
    'ch-mastodon': require('../../../assets/avatars/mastodon.png') as ImageSource,
    'ch-linkedin': require('../../../assets/avatars/linkedin.png') as ImageSource,
    'ch-instagram': require('../../../assets/avatars/instagram.png') as ImageSource,
    'ch-tiktok': require('../../../assets/avatars/tiktok.png') as ImageSource,
    'ch-medium': require('../../../assets/avatars/medium.png') as ImageSource,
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
