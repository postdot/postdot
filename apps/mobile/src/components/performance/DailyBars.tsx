import * as Haptics from 'expo-haptics'
import { useState } from 'react'
import { Pressable, View } from 'react-native'

import { deliveryDayLabel, type DeliveryDay } from '../../lib/performance'
import { useApp } from '../../lib/state'
import { Note } from './panels'

const chartHeight = 96

/** One bar per day; a press reads it out. The newest day is on the right in every language. */
export function DailyBars({ days }: { readonly days: readonly DeliveryDay[] }) {
    const { t, theme, locale } = useApp()
    const [selectedDate, setSelectedDate] = useState<string | null>(null)
    const maximum = Math.max(1, ...days.map(day => day.published + day.failed + day.ambiguous))
    const selectedDay = days.find(day => day.date === selectedDate) ?? days.at(-1) ?? null
    const label = (day: DeliveryDay) =>
        deliveryDayLabel(
            locale,
            t('delivery_day_label'),
            day.date,
            day.published,
            day.failed,
            day.ambiguous
        )
    const segment = (count: number) =>
        count > 0 ? Math.max(3, (count / maximum) * chartHeight) : 0
    return (
        <>
            <View
                accessibilityLabel={t('delivery_daily')}
                style={{
                    direction: 'ltr',
                    flexDirection: 'row',
                    alignItems: 'flex-end',
                    gap: days.length > 31 ? 1 : 2,
                    height: chartHeight,
                }}>
                {days.map(day => {
                    const selected = selectedDay?.date === day.date
                    return (
                        <Pressable
                            key={day.date}
                            accessibilityRole="button"
                            accessibilityLabel={label(day)}
                            accessibilityState={{ selected }}
                            onPress={() => {
                                if (process.env.EXPO_OS !== 'web')
                                    void Haptics.selectionAsync().catch(() => undefined)
                                setSelectedDate(day.date)
                            }}
                            style={{
                                flex: 1,
                                height: chartHeight,
                                justifyContent: 'flex-end',
                                opacity: selected ? 1 : 0.55,
                            }}>
                            <View
                                style={{
                                    height: segment(day.ambiguous),
                                    backgroundColor: theme.draft,
                                }}
                            />
                            <View
                                style={{
                                    height: segment(day.failed),
                                    backgroundColor: theme.danger,
                                }}
                            />
                            <View
                                style={{
                                    height: segment(day.published),
                                    backgroundColor: theme.published,
                                }}
                            />
                            {day.published + day.failed + day.ambiguous === 0 ? (
                                <View style={{ height: 2, backgroundColor: theme.border }} />
                            ) : null}
                        </Pressable>
                    )
                })}
            </View>
            {selectedDay === null ? null : (
                <View accessibilityLiveRegion="polite">
                    <Note>{label(selectedDay)}</Note>
                </View>
            )}
        </>
    )
}
