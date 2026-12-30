import { totalOfDay, viewPublicationDays, type PublicationDay } from '@postdot/core'
import { useState } from 'react'
import { Pressable, Text, View } from 'react-native'

import { formatLocaleNumber, localeTag, numberingSystemForLocale } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS } from '../../lib/theme'

const HEIGHT = 66

/** The publications of a period, one column a day; a touched day says its own. */
export function PublicationDays({ days: all }: { readonly days: readonly PublicationDay[] }) {
    const { say, t, theme, locale } = useApp()
    const [chosen, setChosen] = useState<number | null>(null)
    const view = viewPublicationDays(all)
    if (view === null) return null
    const { days, named, marks, busiest, most, active } = view
    const said = (date: string, options: Intl.DateTimeFormatOptions) =>
        new Intl.DateTimeFormat(localeTag(locale), {
            ...options,
            timeZone: 'UTC',
            numberingSystem: numberingSystemForLocale(locale),
        }).format(Date.parse(date))
    const whole = (date: string) => said(date, { weekday: 'long', day: 'numeric', month: 'long' })
    const count = (value: number) => formatLocaleNumber(locale, value)
    const parts = [
        { key: 'published', color: theme.published, label: t('delivery_published') },
        { key: 'failed', color: theme.danger, label: t('delivery_failed') },
        { key: 'ambiguous', color: theme.draft, label: t('delivery_ambiguous') },
    ] as const
    const used = parts.filter(({ key }) => days.some(day => day[key] > 0))
    const numbersOf = (day: PublicationDay) =>
        parts
            .filter(({ key }) => day[key] > 0 || (key === 'published' && totalOfDay(day) === 0))
            .map(({ key, label }) => `${label} ${count(day[key])}`)
            .join(', ')
    const small = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 12,
        lineHeight: 17,
    }
    const about = chosen === null ? undefined : days[chosen]
    return (
        <View style={{ gap: 12 }}>
            <Text
                accessibilityLiveRegion="polite"
                style={{ ...small, fontSize: 14, lineHeight: 20 }}>
                {about !== undefined ? (
                    <>
                        <Text style={{ color: theme.ink, fontFamily: fontFor(500, locale) }}>
                            {whole(about.date)}
                        </Text>
                        {`  ${numbersOf(about)}`}
                    </>
                ) : active === 1 ? (
                    say('chart_one_day_message', { day: whole(days[busiest]!.date) })
                ) : named ? (
                    say('chart_days_message', { count: active, day: whole(view.since) })
                ) : (
                    say('chart_most_message', {
                        count: count(most),
                        day: whole(days[busiest]!.date),
                    })
                )}
            </Text>
            <View
                accessibilityLabel={t('delivery_daily')}
                style={{ flexDirection: 'row', gap: named ? 8 : 2 }}>
                {days.map((day, index) => {
                    const total = totalOfDay(day)
                    return (
                        <Pressable
                            key={day.date}
                            accessibilityRole="button"
                            accessibilityLabel={`${whole(day.date)}, ${numbersOf(day)}`}
                            onPress={() => setChosen(now => (now === index ? null : index))}
                            style={{ flex: 1 }}>
                            <View
                                style={{
                                    height: HEIGHT + 22,
                                    justifyContent: 'flex-end',
                                    opacity: chosen !== null && chosen !== index ? 0.4 : 1,
                                }}>
                                {total > 0 && (named || index === busiest) ? (
                                    <View style={{ alignItems: 'center', marginHorizontal: -14 }}>
                                        <Text
                                            numberOfLines={1}
                                            maxFontSizeMultiplier={1.3}
                                            style={{
                                                ...small,
                                                color: theme.ink,
                                                fontSize: 14,
                                                lineHeight: 20,
                                            }}>
                                            {count(total)}
                                        </Text>
                                    </View>
                                ) : null}
                                {total === 0 ? (
                                    <View style={{ height: 2, backgroundColor: theme.border }} />
                                ) : (
                                    <View
                                        style={{
                                            height: Math.max(4, (total / most) * HEIGHT),
                                            gap: 1,
                                            overflow: 'hidden',
                                            borderTopStartRadius: RADIUS,
                                            borderTopEndRadius: RADIUS,
                                        }}>
                                        {[...parts].reverse().map(({ key, color }) =>
                                            day[key] === 0 ? null : (
                                                <View
                                                    key={key}
                                                    style={{
                                                        flex: day[key],
                                                        minHeight: 2,
                                                        backgroundColor: color,
                                                    }}
                                                />
                                            )
                                        )}
                                    </View>
                                )}
                            </View>
                            {named ? (
                                <View style={{ marginTop: 6, marginHorizontal: -3 }}>
                                    {(['weekday', 'day'] as const).map(part => (
                                        <Text
                                            key={part}
                                            numberOfLines={1}
                                            adjustsFontSizeToFit
                                            minimumFontScale={0.6}
                                            maxFontSizeMultiplier={1.2}
                                            style={{ ...small, textAlign: 'center' }}>
                                            {said(
                                                day.date,
                                                part === 'day'
                                                    ? { day: 'numeric' }
                                                    : { weekday: 'short' }
                                            )}
                                        </Text>
                                    ))}
                                </View>
                            ) : null}
                        </Pressable>
                    )
                })}
            </View>
            {named ? null : (
                <View
                    style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        marginTop: -6,
                    }}>
                    {marks.map((mark, index) => (
                        <Text key={mark} maxFontSizeMultiplier={1.3} style={small}>
                            {said(
                                days[mark]!.date,
                                index === 0
                                    ? { day: 'numeric', month: 'short' }
                                    : { day: 'numeric' }
                            )}
                        </Text>
                    ))}
                </View>
            )}
            {used.length < 2 ? null : (
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 16, rowGap: 4 }}>
                    {used.map(({ key, color, label }) => (
                        <View
                            key={key}
                            style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                            <View
                                style={{
                                    width: 10,
                                    height: 10,
                                    borderRadius: RADIUS,
                                    backgroundColor: color,
                                }}
                            />
                            <Text style={small}>{label}</Text>
                        </View>
                    ))}
                </View>
            )}
        </View>
    )
}
