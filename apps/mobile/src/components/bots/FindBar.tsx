import DateTimePicker, { DateTimePickerAndroid } from '@react-native-community/datetimepicker'
import { useEffect, useEffectEvent, useState } from 'react'
import { BackHandler, Platform, Pressable, Text, TextInput, View } from 'react-native'

import { findBotLines, foundLinesMax, type FoundBotLines } from '../../lib/bots'
import { localeTag } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'

/** What is looked for, and what came of it. */
interface Search {
    readonly words: string
    /** Null when it could not be asked. */
    readonly found: FoundBotLines | null
}

function BarKey({
    icon,
    label,
    mirrored = false,
    upsideDown = false,
    disabled = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly mirrored?: boolean
    readonly upsideDown?: boolean
    readonly disabled?: boolean
    readonly onPress: () => void
}) {
    const { theme } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => ({
                width: 48,
                height: 48,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS,
                opacity: disabled ? 0.35 : pressed ? 0.6 : 1,
            })}>
            <View style={upsideDown ? { transform: [{ rotate: '180deg' }] } : undefined}>
                <SolarIcon name={icon} color={theme.ink} size={22} mirrored={mirrored} />
            </View>
        </Pressable>
    )
}

/**
 * Takes the place of the header while they look for something. The newest result comes first; the
 * arrows go back in time and forward again, and the calendar leads to a day.
 */
export function FindBar({
    botId,
    since,
    readingAt,
    onWords,
    onGo,
    onDay,
    onClose,
}: {
    readonly botId: string
    /** When the conversation began. */
    readonly since: number
    /** When what is on the screen was said. */
    readonly readingAt: () => number
    readonly onWords: (words: string) => void
    readonly onGo: (line: number) => void
    /** The first moment of the day they chose. */
    readonly onDay: (at: number) => void
    readonly onClose: () => void
}) {
    const { say, t, theme, locale, rtl, connection } = useApp()
    const [typed, setTyped] = useState('')
    const [search, setSearch] = useState<Search | null>(null)
    const [current, setCurrent] = useState(0)
    const [asking, setAsking] = useState<Date | null>(null)
    const words = typed.trim()
    const settled = words !== '' && search?.words === words
    const found = settled ? (search.found?.lines ?? []) : []

    const onFound = useEffectEvent((next: Search) => {
        setSearch(next)
        setCurrent(0)
        onWords(next.words)
        const first = next.found?.lines[0]
        if (first !== undefined) onGo(first.id)
    })
    const onEmpty = useEffectEvent(() => onWords(''))
    useEffect(() => {
        if (words === '') {
            onEmpty()
            return
        }
        const stop = new AbortController()
        const timer = setTimeout(() => {
            void findBotLines(connection!, botId, words, stop.signal)
                .catch(() => null)
                .then(result => {
                    if (!stop.signal.aborted) onFound({ words, found: result })
                })
        }, 250)
        return () => {
            clearTimeout(timer)
            stop.abort()
        }
    }, [words, botId, connection])

    const onBack = useEffectEvent(() => {
        onClose()
        return true
    })
    useEffect(() => {
        const listener = BackHandler.addEventListener('hardwareBackPress', () => onBack())
        return () => listener.remove()
    }, [])

    /** Around the ends, it goes on from the other one. */
    function move(by: number) {
        if (found.length === 0) return
        const next = (current + by + found.length) % found.length
        setCurrent(next)
        onGo(found[next]!.id)
    }

    function choose(day: Date | undefined) {
        if (day === undefined) return
        onDay(new Date(day.getFullYear(), day.getMonth(), day.getDate()).getTime())
    }
    function askDay() {
        const value = new Date(readingAt())
        if (Platform.OS !== 'android') {
            setAsking(now => (now === null ? value : null))
            return
        }
        DateTimePickerAndroid.open({
            value,
            mode: 'date',
            minimumDate: new Date(since),
            maximumDate: new Date(),
            onChange: (event, day) => {
                if (event.type === 'set') choose(day)
            },
        })
    }

    const total = search?.found?.total ?? 0
    const count = (value: number) => value.toLocaleString(localeTag(locale))
    const result = !settled
        ? ''
        : search.found === null
          ? say('search_failed')
          : found.length === 0
            ? say('search_empty')
            : say('preview_gallery_position', {
                  position: count(current + 1),
                  count: count(Math.min(total, foundLinesMax)) + (total > foundLinesMax ? '+' : ''),
              })

    return (
        <View>
            <View
                accessibilityRole="search"
                style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 4 }}>
                <BarKey
                    icon="arrowLeft"
                    mirrored={rtl}
                    label={t('common_close')}
                    onPress={onClose}
                />
                <TextInput
                    autoFocus
                    accessibilityLabel={say('dot_find_label')}
                    value={typed}
                    onChangeText={setTyped}
                    onSubmitEditing={() => move(1)}
                    submitBehavior="submit"
                    placeholder={say('dot_find_label')}
                    placeholderTextColor={theme.muted}
                    autoCorrect={false}
                    returnKeyType="search"
                    style={{
                        flex: 1,
                        minHeight: 56,
                        paddingHorizontal: 4,
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        ...contentTextStyle(typed || say('dot_find_label')),
                    }}
                />
                <BarKey icon="calendar" label={say('calendar_go_to_date')} onPress={askDay} />
            </View>
            {words === '' ? null : (
                <View
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingStart: 56,
                        paddingEnd: 4,
                    }}>
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            flex: 1,
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            fontVariant: ['tabular-nums'],
                        }}>
                        {result}
                    </Text>
                    <BarKey
                        icon="chevronDown"
                        upsideDown
                        label={say('dot_find_older')}
                        disabled={found.length === 0}
                        onPress={() => move(1)}
                    />
                    <BarKey
                        icon="chevronDown"
                        label={say('dot_find_newer')}
                        disabled={found.length === 0}
                        onPress={() => move(-1)}
                    />
                </View>
            )}
            {asking === null ? null : (
                <DateTimePicker
                    value={asking}
                    mode="date"
                    display="inline"
                    locale={localeTag(locale)}
                    minimumDate={new Date(since)}
                    maximumDate={new Date()}
                    onChange={(event, day) => {
                        setAsking(null)
                        if (event.type === 'set') choose(day)
                    }}
                />
            )}
        </View>
    )
}
