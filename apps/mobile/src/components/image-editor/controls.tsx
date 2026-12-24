import * as Haptics from 'expo-haptics'
import { useRef, useState, type ReactNode } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { Gesture, GestureDetector } from 'react-native-gesture-handler'

import { formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'

const tick = () => void Haptics.selectionAsync().catch(() => undefined)

/** One tool of the bar: what it is, in a glyph and a word. */
export function ToolButton({
    icon,
    label,
    selected = false,
    disabled = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly selected?: boolean
    readonly disabled?: boolean
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => {
                tick()
                onPress()
            }}
            style={({ pressed }) => ({
                minWidth: 72,
                minHeight: 58,
                paddingHorizontal: 8,
                gap: 4,
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS_SM,
                backgroundColor: selected ? theme.recessed : 'transparent',
                opacity: disabled ? 0.4 : pressed ? 0.6 : 1,
            })}>
            <SolarIcon name={icon} color={theme.ink} size={22} />
            <Text
                numberOfLines={1}
                style={{ color: theme.ink, fontFamily: fontFor(500, locale), fontSize: 11 }}>
                {label}
            </Text>
        </Pressable>
    )
}

/** A row of tools wider than the phone. */
export function ToolRow({ children }: { readonly children: ReactNode }) {
    return (
        <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ flexGrow: 0 }}
            contentContainerStyle={{ flexGrow: 1, paddingHorizontal: 8, justifyContent: 'center' }}>
            {children}
        </ScrollView>
    )
}

/** A choice among a few, or a setting that is on or off, drawn as one glyph or word. */
export function Chip({
    icon,
    label,
    showLabel = icon === undefined,
    selected = false,
    fontFamily,
    onPress,
}: {
    readonly icon?: IconName
    readonly label: string
    readonly showLabel?: boolean
    readonly selected?: boolean
    readonly fontFamily?: string
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={label}
            accessibilityState={{ selected }}
            onPress={() => {
                tick()
                onPress()
            }}
            style={({ pressed }) => ({
                minWidth: 44,
                height: 44,
                paddingHorizontal: showLabel ? 14 : 10,
                gap: 8,
                flexDirection: 'row',
                alignItems: 'center',
                justifyContent: 'center',
                borderRadius: RADIUS_SM,
                backgroundColor: selected ? theme.ink : theme.recessed,
                opacity: pressed ? 0.7 : 1,
            })}>
            {icon === undefined ? null : (
                <SolarIcon name={icon} color={selected ? theme.background : theme.ink} size={20} />
            )}
            {showLabel ? (
                <Text
                    numberOfLines={1}
                    style={{
                        color: selected ? theme.background : theme.ink,
                        fontFamily: fontFamily ?? fontFor(500, locale),
                        fontSize: 14,
                    }}>
                    {label}
                </Text>
            ) : null}
        </Pressable>
    )
}

export function ChipRow({ children }: { readonly children: ReactNode }) {
    return (
        <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            style={{ flexGrow: 0, marginHorizontal: -16 }}
            contentContainerStyle={{ paddingHorizontal: 16, gap: 8 }}>
            {children}
        </ScrollView>
    )
}

const THUMB = 26
/** A thumb at the very start must not stand where Android listens for "back". */
const EDGE = 20

/**
 * A setting from one end to the other. It starts from where the finger lands,
 * and one that can go both ways fills from its middle.
 */
export function Slider({
    label,
    value,
    min,
    max,
    step = 1,
    format = Math.round,
    track,
    onStart,
    onChange,
    onEnd,
}: {
    readonly label: string
    readonly value: number
    readonly min: number
    readonly max: number
    readonly step?: number
    /** What the number reads as, when it is not itself. */
    readonly format?: (value: number) => number | string
    /** Drawn instead of the track, such as the colors it goes through. */
    readonly track?: ReactNode
    readonly onStart: () => void
    readonly onChange: (value: number) => void
    readonly onEnd: () => void
}) {
    const { theme, locale } = useApp()
    const [width, setWidth] = useState(0)
    const latest = useRef({ value, width })
    latest.current = { value, width }
    const from = useRef(0)
    const room = Math.max(1, width - THUMB)
    const share = Math.min(1, Math.max(0, (value - min) / (max - min)))
    const zero = Math.min(1, Math.max(0, (0 - min) / (max - min)))

    const at = (position: number) => {
        const free = Math.max(1, latest.current.width - THUMB)
        const raw = min + Math.min(1, Math.max(0, (position - THUMB / 2) / free)) * (max - min)
        // The middle of a setting that goes both ways is easy to come back to.
        const middle = min < 0 && Math.abs(raw) < (max - min) * 0.02 ? 0 : raw
        return Math.round(middle / step) * step
    }
    const move = (position: number) => {
        const next = at(position)
        if (next === latest.current.value) return
        if (next === 0 && min < 0) tick()
        onChange(next)
    }
    const gesture = Gesture.Pan()
        .runOnJS(true)
        .minDistance(0)
        .onBegin(event => {
            from.current = event.x
            onStart()
            move(event.x)
        })
        .onUpdate(event => move(from.current + event.translationX))
        .onFinalize(onEnd)

    const shown = format(value)
    return (
        <View style={{ gap: 2 }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                <Text
                    style={{ color: theme.muted, fontFamily: fontFor(500, locale), fontSize: 13 }}>
                    {label}
                </Text>
                {track === undefined ? (
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 13,
                            fontVariant: ['tabular-nums'],
                        }}>
                        {typeof shown === 'number' ? formatLocaleNumber(locale, shown) : shown}
                    </Text>
                ) : null}
            </View>
            <GestureDetector gesture={gesture}>
                <View
                    accessible
                    accessibilityRole="adjustable"
                    accessibilityLabel={label}
                    accessibilityValue={{ min, max, now: Math.round(value) }}
                    accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
                    onAccessibilityAction={({ nativeEvent }) => {
                        const by = (max - min) / 20
                        onStart()
                        onChange(
                            Math.min(
                                max,
                                Math.max(
                                    min,
                                    value + (nativeEvent.actionName === 'increment' ? by : -by)
                                )
                            )
                        )
                        onEnd()
                    }}
                    onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
                    // A scale of values, not a sentence: it runs the same way in every language.
                    style={{
                        height: 40,
                        marginHorizontal: EDGE,
                        justifyContent: 'center',
                        direction: 'ltr',
                    }}>
                    {track ?? (
                        <View
                            style={{
                                height: 4,
                                marginHorizontal: THUMB / 2,
                                borderRadius: 2,
                                backgroundColor: theme.selected,
                            }}>
                            <View
                                style={{
                                    position: 'absolute',
                                    height: 4,
                                    borderRadius: 2,
                                    backgroundColor: theme.ink,
                                    left: `${Math.min(zero, share) * 100}%`,
                                    width: `${Math.abs(share - zero) * 100}%`,
                                }}
                            />
                        </View>
                    )}
                    <View
                        pointerEvents="none"
                        style={{
                            position: 'absolute',
                            left: share * room,
                            width: THUMB,
                            height: THUMB,
                            borderRadius: THUMB / 2,
                            backgroundColor: '#ffffff',
                            borderWidth: 2,
                            borderColor: theme.ink,
                        }}
                    />
                </View>
            </GestureDetector>
        </View>
    )
}
