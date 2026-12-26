import type { BestTimeMatrix, TopPublications } from '@postdot/client'
import { heatGrid } from '@postdot/core'
import { useState, type ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

import { formatDay, formatLocaleNumber, weekdayLabels } from '../../lib/dates'
import { formatChange, hourLabel, signalKey, type ChannelResult } from '../../lib/performance'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { Menu } from '../primitives/Menu'
import type { MenuItem } from '../primitives/menu-types'

/** One section of the page: its title, and what the numbers mean when that is not obvious. */
export function Panel({
    title,
    note,
    children,
}: {
    readonly title: string
    readonly note?: string
    readonly children: ReactNode
}) {
    const { theme, locale } = useApp()
    return (
        <View style={{ gap: 10 }}>
            <View style={{ gap: 2 }}>
                <Text
                    accessibilityRole="header"
                    style={{ color: theme.ink, fontFamily: fontFor(600, locale), fontSize: 15 }}>
                    {title}
                </Text>
                {note === undefined ? null : <Note>{note}</Note>}
            </View>
            {children}
        </View>
    )
}

export function Note({ children }: { readonly children: string }) {
    const { theme, locale } = useApp()
    return (
        <Text
            style={{
                color: theme.muted,
                fontFamily: fontFor(400, locale),
                fontSize: 13,
                lineHeight: 18,
                fontVariant: ['tabular-nums'],
            }}>
            {children}
        </Text>
    )
}

export interface Figure {
    readonly label: string
    readonly value: number
    /** Against the previous period, or null when there is nothing honest to compare with. */
    readonly change?: number | null
    readonly tone?: 'danger'
    readonly onPress?: () => void
}

/** The answer before the charts. A figure nobody measured is left out, never drawn as zero. */
export function Figures({ figures }: { readonly figures: readonly Figure[] }) {
    const { theme, locale } = useApp()
    return (
        <View
            style={{
                flexDirection: 'row',
                flexWrap: 'wrap',
                rowGap: 18,
                padding: 16,
                backgroundColor: theme.surface,
                borderRadius: RADIUS,
                borderCurve: 'continuous',
            }}>
            {figures.map(({ label, value, change = null, tone, onPress }) => (
                <Pressable
                    key={label}
                    accessibilityRole={onPress === undefined ? undefined : 'button'}
                    disabled={onPress === undefined}
                    onPress={onPress}
                    style={({ pressed }) => ({ width: '50%', opacity: pressed ? 0.6 : 1 })}>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(500, locale),
                            fontSize: 13,
                        }}>
                        {label}
                    </Text>
                    <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
                        <Text
                            style={{
                                color: tone === 'danger' ? theme.danger : theme.ink,
                                fontFamily: fontFor(600, locale),
                                fontSize: 26,
                                fontVariant: ['tabular-nums'],
                            }}>
                            {formatLocaleNumber(locale, value)}
                        </Text>
                        {change === null ? null : <Note>{formatChange(locale, change)}</Note>}
                    </View>
                </Pressable>
            ))}
        </View>
    )
}

/** What worked, ranked by the strongest signal each post reported, which each row names. */
export function TopPosts({
    top,
    timeZone,
    onOpen,
}: {
    readonly top: TopPublications
    readonly timeZone: string | undefined
    readonly onOpen: (publicationId: string) => void
}) {
    const { say, theme, locale } = useApp()
    return (
        <Panel title={say('performance_what_worked_heading')}>
            {top.publications.length === 0 ? (
                <Note>{say('performance_empty_title')}</Note>
            ) : (
                <View
                    style={{
                        backgroundColor: theme.surface,
                        borderRadius: RADIUS,
                        borderCurve: 'continuous',
                        overflow: 'hidden',
                    }}>
                    {top.publications.map(item => (
                        <Pressable
                            key={item.publicationId}
                            accessibilityRole="button"
                            onPress={() => onOpen(item.publicationId)}
                            style={({ pressed }) => ({
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 12,
                                minHeight: 60,
                                paddingHorizontal: 16,
                                paddingVertical: 10,
                                backgroundColor: pressed ? theme.recessed : 'transparent',
                            })}>
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 14,
                                        ...contentTextStyle(item.title ?? item.channelName),
                                    }}>
                                    {item.title ?? item.channelName}
                                </Text>
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 12,
                                    }}>
                                    {item.title === null ? '' : `${item.channelName}, `}
                                    {formatDay(locale, item.publishedAt, timeZone)}
                                </Text>
                            </View>
                            <View style={{ alignItems: 'flex-end' }}>
                                <Text
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 15,
                                        fontVariant: ['tabular-nums'],
                                    }}>
                                    {formatLocaleNumber(locale, item.signal.value)}
                                </Text>
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 11,
                                    }}>
                                    {say(signalKey(item.signal.label))}
                                </Text>
                            </View>
                        </Pressable>
                    ))}
                </View>
            )}
            {top.unmeasured > 0 ? (
                <Note>
                    {say('performance_unmeasured_posts', {
                        count: top.unmeasured,
                    })}
                </Note>
            ) : null}
        </Panel>
    )
}

/** Where it went: one bar per channel, with what came back when somebody measured it. */
export function ChannelResults({
    title,
    channels,
    onOpen,
}: {
    readonly title: string
    readonly channels: readonly ChannelResult[]
    /** Where a row leads, when it leads somewhere. */
    readonly onOpen?: (key: string) => void
}) {
    const { say, theme, locale } = useApp()
    const most = Math.max(1, ...channels.map(({ published }) => published))
    return (
        <Panel title={title}>
            <View
                style={{
                    gap: 14,
                    padding: 16,
                    backgroundColor: theme.surface,
                    borderRadius: RADIUS,
                    borderCurve: 'continuous',
                }}>
                {channels.map(channel => (
                    <Pressable
                        key={channel.key}
                        accessibilityRole={onOpen === undefined ? undefined : 'button'}
                        disabled={onOpen === undefined}
                        onPress={() => onOpen?.(channel.key)}
                        style={({ pressed }) => ({ gap: 6, opacity: pressed ? 0.6 : 1 })}>
                        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 12 }}>
                            <Text
                                numberOfLines={1}
                                style={{
                                    flex: 1,
                                    color: theme.ink,
                                    fontFamily: fontFor(500, locale),
                                    fontSize: 14,
                                    ...contentTextStyle(channel.name),
                                }}>
                                {channel.name}
                            </Text>
                            <Text
                                style={{
                                    color: theme.ink,
                                    fontFamily: fontFor(600, locale),
                                    fontSize: 14,
                                    fontVariant: ['tabular-nums'],
                                }}>
                                {formatLocaleNumber(locale, channel.published)}
                            </Text>
                        </View>
                        <View
                            style={{
                                height: 6,
                                borderRadius: circle(6),
                                backgroundColor: theme.recessed,
                                overflow: 'hidden',
                            }}>
                            <View
                                style={{
                                    width: `${(channel.published / most) * 100}%`,
                                    height: 6,
                                    borderRadius: circle(6),
                                    backgroundColor: theme.published,
                                }}
                            />
                        </View>
                        {channel.interactions === null && channel.troubled === 0 ? null : (
                            <Note>
                                {[
                                    channel.interactions === null
                                        ? null
                                        : `${say('performance_interactions')} ${formatLocaleNumber(locale, channel.interactions)}`,
                                    channel.troubled === 0
                                        ? null
                                        : `${say('nav_needs_attention')} ${formatLocaleNumber(locale, channel.troubled)}`,
                                ]
                                    .filter(part => part !== null)
                                    .join('   ')}
                            </Note>
                        )}
                    </Pressable>
                ))}
            </View>
        </Panel>
    )
}

const HEAT: Readonly<Record<string, number>> = { b1: 0.14, b2: 0.3, b3: 0.5, b4: 0.75, b5: 1 }
/** The server compares posts with one another only from this many measured ones. */
const MEASURED_POSTS = 20

/**
 * When it lands: one channel's week by band of the day. Bands without enough posts stay empty
 * instead of passing for average.
 */
export function WhenItLands({
    matrix,
    channelName,
    channels = [],
}: {
    readonly matrix: BestTimeMatrix | null
    readonly channelName: string
    /** Absent when there is only one channel to look at. */
    readonly channels?: readonly MenuItem[]
}) {
    const { say, theme, locale } = useApp()
    const [touched, setTouched] = useState<string | null>(null)
    const { columns, cells } = heatGrid(matrix)
    const weekdays = weekdayLabels(locale)
    const describe = (weekday: number, hour: number, score: number, count: number) =>
        say('performance_heat_note', {
            weekday: weekdays[weekday] ?? '',
            time: hourLabel(locale, hour),
            score: Math.round(score * 10) / 10,
            count: count,
        })
    const chosen = cells.find(({ weekday, hour }) => `${weekday}:${hour}` === touched)
    const enough = matrix !== null && matrix.status === 'ok'
    return (
        <Panel
            title={say('performance_when_it_lands_heading')}
            note={enough ? say('performance_best_time_scope') : undefined}>
            <Menu
                label={channelName}
                disabled={channels.length === 0}
                groups={[channels]}
                style={{ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 32 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 14,
                        ...contentTextStyle(channelName),
                    }}>
                    {channelName}
                </Text>
                {channels.length === 0 ? null : (
                    <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                )}
            </Menu>
            {!enough ? (
                <Note>
                    {say('performance_best_time_empty', {
                        count: matrix?.sampleSize ?? 0,
                        minimum: MEASURED_POSTS,
                    })}
                </Note>
            ) : (
                <>
                    {/* Hours read from left to right in every language, as on every clock face. */}
                    <View style={{ direction: 'ltr', gap: 3 }}>
                        {weekdays.map((name, weekday) => (
                            <View
                                key={name}
                                style={{ flexDirection: 'row', alignItems: 'center', gap: 3 }}>
                                <Text
                                    style={{
                                        width: 40,
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 11,
                                    }}>
                                    {name}
                                </Text>
                                {cells
                                    .filter(cell => cell.weekday === weekday)
                                    .map(cell => {
                                        const key = `${cell.weekday}:${cell.hour}`
                                        return (
                                            <Pressable
                                                key={key}
                                                accessibilityRole="button"
                                                accessibilityLabel={
                                                    cell.score === null
                                                        ? say('performance_unscored_label', {
                                                              weekday: name,
                                                              time: hourLabel(locale, cell.hour),
                                                          })
                                                        : describe(
                                                              cell.weekday,
                                                              cell.hour,
                                                              cell.score,
                                                              cell.sample
                                                          )
                                                }
                                                hitSlop={{ top: 2, bottom: 2 }}
                                                onPress={() => setTouched(key)}
                                                style={{
                                                    flex: 1,
                                                    height: 26,
                                                    borderRadius: RADIUS,
                                                    backgroundColor: theme.recessed,
                                                    borderWidth: touched === key ? 2 : 0,
                                                    borderColor: theme.ink,
                                                    overflow: 'hidden',
                                                }}>
                                                <View
                                                    style={{
                                                        flex: 1,
                                                        opacity: HEAT[cell.bucket] ?? 0,
                                                        backgroundColor: theme.published,
                                                    }}
                                                />
                                            </Pressable>
                                        )
                                    })}
                            </View>
                        ))}
                        <View style={{ flexDirection: 'row', gap: 3, marginStart: 43 }}>
                            {columns.map((hour, index) => (
                                <Text
                                    key={hour}
                                    numberOfLines={1}
                                    style={{
                                        flex: 1,
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 10,
                                        overflow: 'visible',
                                    }}>
                                    {index % Math.ceil(columns.length / 4) === 0
                                        ? formatLocaleNumber(locale, hour)
                                        : ''}
                                </Text>
                            ))}
                        </View>
                    </View>
                    <View
                        accessibilityLiveRegion="polite"
                        style={{
                            gap: 4,
                            padding: 12,
                            backgroundColor: theme.surface,
                            borderRadius: RADIUS,
                        }}>
                        {chosen === undefined ? (
                            matrix.bestSlots
                                .slice(0, 3)
                                .map(cell => (
                                    <Note key={`${cell.weekday}:${cell.hour}`}>
                                        {describe(
                                            cell.weekday,
                                            cell.hour,
                                            cell.score,
                                            cell.sampleSize
                                        )}
                                    </Note>
                                ))
                        ) : (
                            <Note>
                                {chosen.score === null
                                    ? say('performance_unscored_label', {
                                          weekday: weekdays[chosen.weekday] ?? '',
                                          time: hourLabel(locale, chosen.hour),
                                      })
                                    : describe(
                                          chosen.weekday,
                                          chosen.hour,
                                          chosen.score,
                                          chosen.sample
                                      )}
                            </Note>
                        )}
                    </View>
                </>
            )}
        </Panel>
    )
}
