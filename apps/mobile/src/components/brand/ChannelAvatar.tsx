import { Image } from 'expo-image'
import { useEffect, useState, type ReactElement } from 'react'
import { Text, View } from 'react-native'

import { fontFor, RADIUS_SM } from '../../lib/theme'
import { channelMonogram } from './channel-monogram'
import { providerBrandMark } from './provider-brand-marks'
import { ProviderLogo } from './ProviderLogo'

/** Provider badge corner: one step tighter than the avatar it sits on. */
const BADGE_RADIUS = 3

/**
 * A channel identity: its remote image when one loads, otherwise a monogram
 * fallback. Images use expo-image with memory and disk caching so avatars
 * survive restarts without a network round trip. When `profileId` names a
 * built-in provider and `showBadge` is set, a crisp corner badge carries the
 * real provider mark over the image or monogram. Both corners come from the
 * shared scale, so an avatar never rounds into a circle.
 */
export function ChannelAvatar({
    name,
    imageUrl,
    profileId,
    size = 40,
    showBadge = false,
    backgroundColor = '#eaeaea',
    foregroundColor = '#1c1c1c',
}: {
    readonly name: string
    readonly imageUrl?: string | null
    readonly profileId?: string
    readonly size?: number
    readonly showBadge?: boolean
    readonly backgroundColor?: string
    readonly foregroundColor?: string
}): ReactElement {
    const [imageFailed, setImageFailed] = useState(false)
    useEffect(() => {
        setImageFailed(false)
    }, [imageUrl])
    const showImage = imageUrl !== undefined && imageUrl !== null && imageUrl !== '' && !imageFailed
    const badgeSize = Math.max(12, Math.round(size * 0.45))
    const showBadgeMark =
        showBadge && profileId !== undefined && providerBrandMark(profileId) !== null
    return (
        <View
            accessibilityLabel={name}
            style={{ width: size, height: size, borderRadius: RADIUS_SM }}>
            <View
                style={{
                    width: size,
                    height: size,
                    borderRadius: RADIUS_SM,
                    backgroundColor,
                    alignItems: 'center',
                    justifyContent: 'center',
                    overflow: 'hidden',
                }}>
                {showImage ? (
                    <Image
                        source={{ uri: imageUrl }}
                        cachePolicy="memory-disk"
                        contentFit="cover"
                        style={{ width: size, height: size }}
                        onError={() => setImageFailed(true)}
                        accessibilityLabel={name}
                    />
                ) : (
                    <Text
                        style={{
                            color: foregroundColor,
                            fontFamily: fontFor(600),
                            fontSize: size * 0.36,
                        }}>
                        {channelMonogram(name)}
                    </Text>
                )}
            </View>
            {showBadgeMark ? (
                <View
                    style={{
                        position: 'absolute',
                        right: -badgeSize * 0.18,
                        bottom: -badgeSize * 0.18,
                        width: badgeSize,
                        height: badgeSize,
                        borderRadius: BADGE_RADIUS,
                        backgroundColor: '#ffffff',
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}>
                    <ProviderLogo profileId={profileId ?? ''} size={badgeSize * 0.72} />
                </View>
            ) : null}
        </View>
    )
}
