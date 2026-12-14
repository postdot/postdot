import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { memo, useEffect, useState } from 'react'
import { Pressable, Text, View } from 'react-native'
import Animated, {
    useAnimatedStyle,
    useReducedMotion,
    useSharedValue,
    withSpring,
} from 'react-native-reanimated'

import { formatDateTime } from '../../lib/dates'
import type { MessageKey } from '../../lib/i18n'
import { deliveredAt, type QueuePublication } from '../../lib/queue'
import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { ChannelAvatar } from '../brand/ChannelAvatar'
import { SolarIcon } from '../Icon'
import { pressSpring } from '../primitives/sheet-dismiss'
import { StateChip } from '../ui'
import {
    cardThumbnailSource,
    publicationCardText,
    publicationPill,
    publicationThumbnail,
    type PublicationPillTone,
} from './publication-card'

const AnimatedPressable = Animated.createAnimatedComponent(Pressable)

function pillColor(tone: PublicationPillTone, theme: ReturnType<typeof useApp>['theme']): string {
    switch (tone) {
        case 'failed':
            return theme.failed
        case 'attention':
            return theme.attention
        case 'queued':
            return theme.queued
        case 'draft':
            return theme.draft
    }
}

/**
 * One publication in the queue feed. The header answers which channel and
 * provider this belongs to, the body says what it contains, and a media
 * thumbnail shows when the publication carries attachments. Pressing the
 * card scales it slightly and fires one light haptic with the tap.
 */
export const PublicationCard = memo(function PublicationCard({
    item,
    onPress,
}: {
    readonly item: QueuePublication
    readonly onPress: (item: QueuePublication) => void
}) {
    const { t, theme, locale, projectTimeZone, connection, projectId } = useApp()
    const reducedMotion = useReducedMotion()
    const scale = useSharedValue(1)
    const animatedStyle = useAnimatedStyle(() => ({ transform: [{ scale: scale.get() }] }))
    const [imageFailed, setImageFailed] = useState(false)

    const pill = publicationPill(item)
    const { title, excerpt } = publicationCardText(item)
    const thumbnail = publicationThumbnail(item)
    const thumbnailSource =
        connection !== null && projectId !== null
            ? cardThumbnailSource(item, connection.serverUrl, connection.credentials, projectId)
            : null
    const showImage = thumbnailSource !== null && !imageFailed
    const thumbnailUri = thumbnailSource?.uri ?? null

    // LegendList recycles cards: a thumbnail failure from the previous
    // publication must never poison the next card in this slot.
    useEffect(() => {
        setImageFailed(false)
    }, [item.id, thumbnailUri])
    const when = deliveredAt(item)
    const timeText = when === null ? null : formatDateTime(locale, when, projectTimeZone)
    const mediaCount = item.mediaCount > 0 ? item.mediaCount : item.mediaAssetIds.length

    const labelParts: string[] = [item.channelName]
    if (title !== null) labelParts.push(title)
    else if (excerpt !== null) labelParts.push(excerpt)
    if (pill !== null) labelParts.push(t(pill.labelKey satisfies MessageKey))
    if (mediaCount > 0) labelParts.push(`${t('media_label')} ${mediaCount}`)
    if (timeText !== null) labelParts.push(timeText)

    function pressIn() {
        if (reducedMotion) return
        scale.set(withSpring(0.985, pressSpring))
    }

    function pressOut() {
        if (reducedMotion) return
        scale.set(withSpring(1, pressSpring))
    }

    function handlePress() {
        if (process.env.EXPO_OS !== 'web') {
            void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Light).catch(() => undefined)
        }
        onPress(item)
    }

    return (
        <AnimatedPressable
            accessibilityRole="button"
            accessibilityLabel={labelParts.join(', ')}
            onPress={handlePress}
            onPressIn={pressIn}
            onPressOut={pressOut}
            style={[
                {
                    backgroundColor: theme.raised,
                    borderWidth: 1,
                    borderColor: theme.border,
                    borderRadius: 16,
                    borderCurve: 'continuous',
                    padding: 14,
                    gap: 10,
                },
                animatedStyle,
            ]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
                <ChannelAvatar
                    name={item.channelName}
                    profileId={item.channelProfileId}
                    size={40}
                    showBadge
                    backgroundColor={theme.recessed}
                    foregroundColor={theme.foreground}
                />
                <View style={{ flex: 1, minWidth: 0, gap: 2 }}>
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.foreground,
                            fontFamily: fontFor(600),
                            fontSize: 15,
                        }}>
                        {item.channelName}
                    </Text>
                    {timeText !== null ? (
                        <Text
                            numberOfLines={1}
                            style={{
                                color: theme.mutedForeground,
                                fontFamily: fontFor(),
                                fontSize: 13,
                            }}>
                            {timeText}
                        </Text>
                    ) : null}
                </View>
                {pill !== null ? (
                    <StateChip label={t(pill.labelKey)} color={pillColor(pill.tone, theme)} />
                ) : null}
            </View>

            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'flex-start' }}>
                <View style={{ flex: 1, minWidth: 0, gap: 4 }}>
                    {title !== null ? (
                        <Text
                            numberOfLines={2}
                            style={{
                                color: theme.foreground,
                                fontFamily: fontFor(600),
                                fontSize: 16,
                                lineHeight: 21,
                            }}>
                            {title}
                        </Text>
                    ) : null}
                    {excerpt !== null ? (
                        <Text
                            numberOfLines={3}
                            style={{
                                color: theme.mutedForeground,
                                fontFamily: fontFor(),
                                fontSize: 14,
                                lineHeight: 19,
                            }}>
                            {excerpt}
                        </Text>
                    ) : null}
                    {thumbnail === null && mediaCount > 0 ? (
                        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <SolarIcon name="gallery" color={theme.mutedForeground} size={16} />
                            <Text
                                style={{
                                    color: theme.mutedForeground,
                                    fontFamily: fontFor(),
                                    fontSize: 13,
                                }}>
                                {`${t('media_label')} ${mediaCount}`}
                            </Text>
                        </View>
                    ) : null}
                    {item.errorMessage !== null && item.errorMessage.length > 0 ? (
                        <Text
                            numberOfLines={2}
                            style={{
                                color: theme.destructive,
                                fontFamily: fontFor(),
                                fontSize: 13,
                            }}>
                            {item.errorMessage}
                        </Text>
                    ) : null}
                </View>

                {thumbnail !== null ? (
                    <View
                        accessible
                        accessibilityLabel={`${t('media_label')} ${mediaCount}`}
                        style={{
                            width: 84,
                            height: 84,
                            borderRadius: 12,
                            borderCurve: 'continuous',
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
                                onError={() => setImageFailed(true)}
                                style={{ width: 84, height: 84 }}
                            />
                        ) : (
                            <SolarIcon name="gallery" color={theme.mutedForeground} size={28} />
                        )}
                        {thumbnail.extraCount > 0 ? (
                            <View
                                style={{
                                    position: 'absolute',
                                    right: 6,
                                    bottom: 6,
                                    borderRadius: 999,
                                    backgroundColor: 'rgba(0, 0, 0, 0.62)',
                                    paddingHorizontal: 7,
                                    paddingVertical: 2,
                                }}>
                                <Text
                                    style={{
                                        color: '#ffffff',
                                        fontFamily: fontFor(600),
                                        fontSize: 12,
                                    }}>
                                    {`+${thumbnail.extraCount}`}
                                </Text>
                            </View>
                        ) : null}
                    </View>
                ) : null}
            </View>
        </AnimatedPressable>
    )
})
