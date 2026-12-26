import { isLatePost } from '@postdot/core/late-posts'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { memo } from 'react'
import { Pressable, Text, View } from 'react-native'

import { formatDay, formatTimeOnly } from '../lib/dates'
import { formatList } from '../lib/list-format'
import type { PostRow } from '../lib/post-rows'
import { dayKey, tomorrowDayKey } from '../lib/queue'
import { useApp } from '../lib/state'
import { studioKey, type StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { ProviderLogo } from './brand/ProviderLogo'
import { SolarIcon } from './Icon'
import { CheckMark } from './queue/CheckMark'
import { cardThumbnailSource } from './queue/publication-card'

const stateWords: Partial<Record<string, StudioMessageKey>> = {
    failed: studioKey('publication_state_failed'),
    ambiguous: studioKey('publication_state_needs_review'),
}

/** What a post waits for, in the words of the Overview. */
function waitingWord(row: PostRow): StudioMessageKey {
    const { lead } = row
    if (isLatePost(lead)) return studioKey('post_late_label')
    return (
        stateWords[lead.state] ??
        (lead.draftReviewState === 'review_required'
            ? studioKey('home_review_label')
            : studioKey('home_due_label'))
    )
}

/** One post: what it is, where it goes, and when. */
export const PostRowItem = memo(function PostRowItem({
    row,
    onPress,
    onLongPress,
    chosen,
    waiting = false,
    clockOnly = false,
    showChannelName = false,
    last = false,
}: {
    readonly row: PostRow
    readonly onPress: (row: PostRow, originY: number) => void
    readonly onLongPress?: (row: PostRow) => void
    /** Whether it is among the chosen ones; absent when nothing is being chosen. */
    readonly chosen?: boolean | undefined
    /** Says what the post waits for instead of when it goes out. */
    readonly waiting?: boolean
    /** Under a day's heading the day is already said. */
    readonly clockOnly?: boolean
    /** Shows the channel name in Per channel view so two channels on one network stay distinct. */
    readonly showChannelName?: boolean
    readonly last?: boolean
}) {
    const { say, t, theme, locale, projectTimeZone, connection, projectId, rtl } = useApp()
    const { lead, publications, time } = row
    const title = lead.postTitle || lead.sourceExcerpt || t('search_untitled_post')
    const channels = [...new Map(publications.map(item => [item.channelProfileId, item])).values()]
    const word = waiting ? say(waitingWord(row)) : null
    const picture =
        connection === null || projectId === null
            ? null
            : cardThumbnailSource(lead, connection.serverUrl, connection.credentials, projectId)

    let when: string | null = null
    if (time !== null) {
        const now = Date.now()
        const key = dayKey(time, projectTimeZone)
        const clock = formatTimeOnly(locale, time, projectTimeZone)
        when =
            clockOnly || key === dayKey(now, projectTimeZone)
                ? clock
                : key === tomorrowDayKey(now, projectTimeZone)
                  ? formatList(locale, [t('queue_tomorrow'), clock])
                  : formatList(locale, [formatDay(locale, time, projectTimeZone), clock])
    }

    const timeOrState =
        word !== null && clockOnly && when !== null
            ? formatList(locale, [word, when])
            : (word ?? when)
    const line =
        showChannelName && lead.channelName.length > 0
            ? formatList(locale, [lead.channelName, ...(timeOrState !== null ? [timeOrState] : [])])
            : timeOrState

    return (
        <Pressable
            accessibilityRole={chosen === undefined ? 'button' : 'checkbox'}
            {...(chosen === undefined ? {} : { accessibilityState: { checked: chosen } })}
            {...(onLongPress === undefined
                ? {}
                : {
                      onLongPress: () => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
                              () => undefined
                          )
                          onLongPress(row)
                      },
                  })}
            accessibilityLabel={[title, line, publications.map(p => p.channelName).join(', ')]
                .filter(Boolean)
                .join(', ')}
            onPress={({ nativeEvent }) => {
                void Haptics.selectionAsync().catch(() => undefined)
                // The sheet opens from the row that was touched.
                onPress(row, nativeEvent.pageY - nativeEvent.locationY)
            }}
            style={({ pressed }) => ({
                backgroundColor: pressed ? theme.recessed : theme.surface,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 68,
                paddingHorizontal: 16,
                paddingVertical: 12,
                borderBottomWidth: last ? 0 : 1,
                borderBottomColor: theme.recessed,
            })}>
            {chosen === undefined ? null : <CheckMark state={chosen ? 'all' : 'none'} />}
            <View style={{ flex: 1, minWidth: 0, gap: 6 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        // As wide as its words, so a title in the other
                        // direction still starts where the row starts.
                        alignSelf: 'flex-start',
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 15,
                        ...contentTextStyle(title),
                    }}>
                    {title}
                </Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {channels.slice(0, 5).map(item => (
                        <ProviderLogo
                            key={item.channelProfileId}
                            profileId={item.channelProfileId}
                            size={14}
                        />
                    ))}
                    {line !== null ? (
                        <Text
                            numberOfLines={1}
                            style={{
                                flexShrink: 1,
                                marginStart: 4,
                                fontSize: 13,
                                ...(word === null
                                    ? { color: theme.muted, fontFamily: fontFor(400, locale) }
                                    : lead.state === 'failed'
                                      ? { color: theme.danger, fontFamily: fontFor(500, locale) }
                                      : {
                                            // The one bright badge of a row: this post waits.
                                            color: theme.highlightInk,
                                            backgroundColor: theme.highlight,
                                            borderRadius: RADIUS,
                                            overflow: 'hidden',
                                            paddingHorizontal: 7,
                                            paddingVertical: 1,
                                            fontFamily: fontFor(600, locale),
                                        }),
                                fontVariant: ['tabular-nums'],
                            }}>
                            {line}
                        </Text>
                    ) : null}
                </View>
            </View>
            {picture !== null ? (
                <Image
                    source={picture}
                    recyclingKey={lead.id}
                    contentFit="cover"
                    transition={120}
                    style={{
                        width: 48,
                        height: 48,
                        borderRadius: RADIUS,
                        backgroundColor: theme.recessed,
                    }}
                />
            ) : (
                <SolarIcon
                    name={rtl ? 'chevronLeft' : 'chevronRight'}
                    color={theme.muted}
                    size={16}
                />
            )}
        </Pressable>
    )
})
