import { Image, type ImageSource } from 'expo-image'
import { useState, type ReactElement } from 'react'
import { Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { channelMonogram } from './channel-monogram'
import { providerBrandMark } from './provider-brand-marks'
import { ProviderLogo } from './ProviderLogo'

/** Provider badge corner: one step tighter than the avatar it sits on. */
const BADGE_RADIUS = 3

/**
 * A channel identity: its real profile image whenever the caller has one,
 * otherwise one or two initials from the display name on a muted tinted
 * surface. When `profileId` names a built-in provider and `showBadge` is
 * set, the bottom-end corner carries the provider mark inside a 1.5 px
 * surface ring, so the badge reads as one cut-out of the image under it.
 */
export function ChannelAvatar({
    name,
    imageUrl,
    imageSource,
    profileId,
    size = 40,
    showBadge = false,
    backgroundColor = '#eaeaea',
    foregroundColor = '#1c1c1c',
}: {
    readonly name: string
    readonly imageUrl?: string | null
    readonly imageSource?: ImageSource | null
    readonly profileId?: string
    readonly size?: number
    readonly showBadge?: boolean
    readonly backgroundColor?: string
    readonly foregroundColor?: string
}): ReactElement {
    const { locale, theme } = useApp()
    const [failedSource, setFailedSource] = useState<string | ImageSource | null>(null)
    const sourceKey = imageSource !== undefined && imageSource !== null ? imageSource : imageUrl
    // Recycled list cells swap avatars mid-scroll; keying the image to its
    // source URI stops a recycled cell flashing the previous channel.
    const recyclingKey =
        typeof sourceKey === 'string'
            ? sourceKey
            : ((sourceKey as { readonly uri?: string } | null)?.uri ?? undefined)
    const imageFailed = failedSource !== null && failedSource === sourceKey
    const remoteSource: ImageSource | undefined =
        imageSource !== undefined && imageSource !== null
            ? imageSource
            : imageUrl !== undefined && imageUrl !== null && imageUrl !== ''
              ? { uri: imageUrl }
              : undefined
    const showImage = remoteSource !== undefined && !imageFailed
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
                        source={remoteSource}
                        cachePolicy="memory-disk"
                        contentFit="cover"
                        recyclingKey={recyclingKey}
                        style={{ width: size, height: size }}
                        onError={() => setFailedSource(sourceKey ?? null)}
                        accessibilityLabel={name}
                    />
                ) : (
                    <Text
                        style={{
                            color: foregroundColor,
                            fontFamily: fontFor(600, locale),
                            fontSize: size * (channelMonogram(name).length > 1 ? 0.34 : 0.4),
                        }}>
                        {channelMonogram(name)}
                    </Text>
                )}
            </View>
            {showBadgeMark ? (
                <View
                    style={{
                        position: 'absolute',
                        end: -badgeSize * 0.18,
                        bottom: -badgeSize * 0.18,
                        width: badgeSize,
                        height: badgeSize,
                        borderRadius: BADGE_RADIUS,
                        borderWidth: 1.5,
                        borderColor: theme.surface,
                        backgroundColor: theme.surface,
                        alignItems: 'center',
                        justifyContent: 'center',
                    }}>
                    <ProviderLogo profileId={profileId ?? ''} size={badgeSize * 0.72} />
                </View>
            ) : null}
        </View>
    )
}
