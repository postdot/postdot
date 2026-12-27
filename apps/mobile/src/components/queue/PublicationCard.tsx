import * as Haptics from 'expo-haptics'
import { Image, type ImageSource } from 'expo-image'
import { type ComponentRef, memo, useMemo, useRef, useState } from 'react'
import { Pressable, StyleSheet, Text, View } from 'react-native'
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withSpring,
} from 'react-native-reanimated'

import { formatDateTime, formatLocaleNumber, formatTimeOnly } from '../../lib/dates'
import type { MessageKey } from '../../lib/i18n'
import { localizedPublicationFailure } from '../../lib/publication-failure'
import { deliveredAt, type QueuePublication } from '../../lib/queue'
import { SHOWCASE_ENABLED } from '../../lib/showcase'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { ChannelAvatar } from '../brand/ChannelAvatar'
import { showcaseMediaSource } from '../brand/showcase-media'
import { SolarIcon } from '../Icon'
import { pressSpring } from '../primitives/sheet-dismiss'
import {
    cardThumbnailSource,
    publicationAttention,
    publicationCardText,
    publicationThumbnail,
} from './publication-card'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

const AVATAR_SIZE = 32
const THUMBNAIL_SIZE = 44

/**
 * One publication in the queue feed, drawn as a full-bleed hairline row on
 * the raised surface rather than a rounded card. The channel and its time
 * head the row, the title and excerpt carry the content, and a thumbnail
 * appears only when the publication has media. Failed, review and due
 * manual work add a muted state word; a failure reason line is the only
 * colored signal. A healthy scheduled or draft row carries no decoration
 * beyond its hairline.
 */
export const PublicationCard = memo(function PublicationCard({
    item,
    onPress,
    channelImageSource,
}: {
    readonly item: QueuePublication
    readonly onPress: (item: QueuePublication, originY: number | null) => void
    /** The channel's real profile image when the API gives one, else null for initials. */
    readonly channelImageSource?: ImageSource | null
}) {
    const { say, t, theme, locale, projectTimeZone, connection, projectId } = useApp()
    const reducedMotion = useReducedMotion()
    const scale = useSharedValue(1)
    const cardRef = useRef<ComponentRef<typeof View> | null>(null)
    const animatedStyle = useAnimatedStyle(() => ({
        transform: [{ scale: scale.get() }],
    }))
    const [failedThumbnailKey, setFailedThumbnailKey] = useState<string | null>(null)

    const attention = publicationAttention(item)
    const attentionWord =
        attention === null
            ? null
            : attention.late === true
              ? say('post_late_label')
              : t(attention.labelKey satisfies MessageKey)
    const { title, excerpt } = publicationCardText(item)
    const headline = title ?? excerpt
    const errorText =
        attention?.showsError === true
            ? localizedPublicationFailure(locale, item.errorMessage)
            : null
    const detail = errorText ?? (title === null ? null : excerpt)
    const thumbnail = publicationThumbnail(item)
    // Memoized so a recycled or re-rendered row keeps the same source object:
    // a fresh {uri, headers} per render makes expo-image reload and re-decode
    // a thumbnail it already holds, mid-fling.
    const thumbnailSource: ImageSource | null = useMemo(() => {
        const assetId = publicationThumbnail(item)?.assetId ?? null
        const showcaseTile =
            SHOWCASE_ENABLED && assetId !== null ? showcaseMediaSource(assetId) : null
        return (
            showcaseTile ??
            (connection !== null && projectId !== null
                ? cardThumbnailSource(item, connection.serverUrl, connection.credentials, projectId)
                : null)
        )
    }, [item, connection, projectId])
    // LegendList recycles rows: key the failure to this row's thumbnail so
    // a recycled slot never inherits the previous publication's failure.
    const thumbnailKey = `${item.id}|${thumbnail?.assetId ?? ''}`
    const showImage = thumbnailSource !== null && failedThumbnailKey !== thumbnailKey
    const mediaCount = item.mediaCount > 0 ? item.mediaCount : item.mediaAssetIds.length

    const when = deliveredAt(item)
    // Day-headed lists already carry the date, so rows show the time only;
    // published work keeps its full date under the plain Published heading.
    const timeText =
        when === null
            ? null
            : item.state === 'published'
              ? formatDateTime(locale, when, projectTimeZone)
              : formatTimeOnly(locale, when, projectTimeZone)

    const labelParts: string[] = [item.channelName]
    if (headline !== null) labelParts.push(headline)
    if (attention !== null) labelParts.push(attentionWord!)
    if (mediaCount > 0)
        labelParts.push(`${t('media_label')} ${formatLocaleNumber(locale, mediaCount)}`)
    if (timeText !== null) labelParts.push(timeText)

    function pressIn() {
        if (reducedMotion) return
        scale.set(withSpring(0.99, pressSpring))
    }

    function pressOut() {
        if (reducedMotion) return
        scale.set(withSpring(1, pressSpring))
    }

    function handlePress() {
        if (process.env.EXPO_OS !== 'web') {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined)
        }
        // Measure the row at press time so the sheet can open from the
        // card that summoned it (M11). A lost node or a platform without
        // measureInWindow falls back to no origin.
        const node = cardRef.current
        if (node === null || typeof node.measureInWindow !== 'function') {
            onPress(item, null)
            return
        }
        try {
            node.measureInWindow((_x: number, y: number) => onPress(item, y))
        } catch {
            onPress(item, null)
        }
    }

    return (
        <AnimatedPressable
            ref={cardRef}
            accessibilityRole="button"
            accessibilityLabel={labelParts.join(', ')}
            onPress={handlePress}
            onPressIn={pressIn}
            onPressOut={pressOut}
            style={[
                {
                    flexDirection: 'row',
                    alignItems: 'stretch',
                    backgroundColor: theme.surface,
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: theme.border,
                },
                animatedStyle,
            ]}>
            <View
                style={{
                    flex: 1,
                    minWidth: 0,
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 12,
                    paddingVertical: 12,
                    paddingStart: 16,
                    paddingEnd: 16,
                }}>
                <ChannelAvatar
                    name={item.channelName}
                    imageSource={channelImageSource ?? null}
                    profileId={item.channelProfileId}
                    size={AVATAR_SIZE}
                    showBadge
                    backgroundColor={theme.recessed}
                    foregroundColor={theme.ink}
                />
                <View style={{ flex: 1, minWidth: 0, gap: 3 }}>
                    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                        <Text
                            numberOfLines={1}
                            style={{
                                flexShrink: 1,
                                color: theme.muted,
                                fontFamily: fontFor(500, locale),
                                fontSize: 12,
                                ...contentTextStyle(item.channelName),
                            }}>
                            {item.channelName}
                        </Text>
                        {attention !== null ? (
                            <Text
                                numberOfLines={1}
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 12,
                                }}>
                                {attentionWord}
                            </Text>
                        ) : null}
                        <View style={{ flex: 1 }} />
                        {timeText !== null ? (
                            <Text
                                numberOfLines={1}
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 12,
                                    fontVariant: ['tabular-nums'],
                                }}>
                                {timeText}
                            </Text>
                        ) : null}
                    </View>
                    {headline !== null ? (
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 15,
                                lineHeight: 20,
                                ...contentTextStyle(headline),
                            }}>
                            {headline}
                        </Text>
                    ) : null}
                    {detail !== null ? (
                        <Text
                            numberOfLines={1}
                            style={{
                                color: errorText === null ? theme.muted : theme.danger,
                                fontFamily: fontFor(400, locale),
                                fontSize: 13,
                                lineHeight: 18,
                                ...contentTextStyle(detail),
                            }}>
                            {detail}
                        </Text>
                    ) : null}
                </View>

                {thumbnail !== null ? (
                    <View
                        accessible
                        accessibilityLabel={`${t('media_label')} ${formatLocaleNumber(locale, mediaCount)}`}
                        style={{
                            width: THUMBNAIL_SIZE,
                            height: THUMBNAIL_SIZE,
                            borderRadius: RADIUS,
                            overflow: 'hidden',
                            backgroundColor: theme.recessed,
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}>
                        {showImage ? (
                            <Image
                                source={thumbnailSource}
                                contentFit="cover"
                                cachePolicy="memory-disk"
                                recyclingKey={thumbnailKey}
                                onError={() => setFailedThumbnailKey(thumbnailKey)}
                                style={{ width: THUMBNAIL_SIZE, height: THUMBNAIL_SIZE }}
                            />
                        ) : (
                            <SolarIcon name="gallery" color={theme.muted} size={18} />
                        )}
                        {thumbnail.extraCount > 0 ? (
                            <View
                                style={{
                                    position: 'absolute',
                                    end: 3,
                                    bottom: 3,
                                    borderRadius: RADIUS,
                                    backgroundColor: 'rgba(0, 0, 0, 0.62)',
                                    paddingHorizontal: 4,
                                    paddingVertical: 1,
                                }}>
                                <Text
                                    style={{
                                        color: '#ffffff',
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 10,
                                    }}>
                                    {`+${formatLocaleNumber(locale, thumbnail.extraCount)}`}
                                </Text>
                            </View>
                        ) : null}
                    </View>
                ) : null}
            </View>
        </AnimatedPressable>
    )
})
