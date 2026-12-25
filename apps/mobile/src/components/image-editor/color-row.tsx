import { hexToHsv, hsvToHex, opaque, parseHex, type Hsv } from '@postdot/image-model'
import { Canvas, LinearGradient, RoundedRect, vec } from '@shopify/react-native-skia'
import { useState } from 'react'
import { Pressable, ScrollView, TextInput, View } from 'react-native'

import { useApp } from '../../lib/state'
import { circle, fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { Slider } from './controls'

const BASIC = [
    '#ffffff',
    '#111111',
    '#e5383b',
    '#f77f00',
    '#ffd60a',
    '#38b000',
    '#0096c7',
    '#3a0ca3',
    '#f72585',
]

const HUES = [0, 60, 120, 180, 240, 300, 360].map(h => hsvToHex({ h, s: 1, v: 1, a: 1 }))

function Ramp({ colors }: { readonly colors: readonly string[] }) {
    const [width, setWidth] = useState(0)
    return (
        <View
            pointerEvents="none"
            onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}
            style={{ height: 14 }}>
            <Canvas style={{ flex: 1 }}>
                <RoundedRect x={0} y={0} width={width} height={14} r={7}>
                    <LinearGradient start={vec(0, 0)} end={vec(width, 0)} colors={[...colors]} />
                </RoundedRect>
            </Canvas>
        </View>
    )
}

/**
 * The colors at hand: the last ones used, the basic ones, those of the picture,
 * and any other one behind the first button.
 */
export function ColorRow({
    value,
    used,
    none,
    onStart,
    onChange,
    onEnd,
}: {
    readonly value: string | null
    readonly used: readonly string[]
    /** What no color is called, where there may be none. */
    readonly none?: string
    readonly onStart: () => void
    /** Between start and end while a slider moves; alone for a tap. */
    readonly onChange: (color: string | null) => void
    readonly onEnd: () => void
}) {
    const { say, theme, locale } = useApp()
    const [open, setOpen] = useState(false)
    // Black and grey keep the hue that was chosen before them.
    const [mixed, setMixed] = useState<Hsv>(() => hexToHsv(value ?? '#2457d6'))
    const [typed, setTyped] = useState<string | null>(null)
    const colors = [
        ...new Set([...used.slice(0, 3), ...BASIC, ...used.slice(3)].map(opaque)),
    ].slice(0, 20)
    const current = value === null ? null : opaque(value).toLowerCase()
    const hsv = value === null || hsvToHex(mixed) === value ? mixed : hexToHsv(value)
    const mix = (part: Partial<Hsv>) => {
        const next = { ...hsv, ...part, a: 1 }
        setMixed(next)
        onChange(hsvToHex(next))
    }
    const pick = (color: string | null) => {
        onChange(color)
        if (color !== null) setMixed(hexToHsv(color))
    }
    const swatch = {
        width: 36,
        height: 36,
        borderRadius: circle(36),
        alignItems: 'center' as const,
        justifyContent: 'center' as const,
    }
    const pure = (part: Partial<Hsv>) => hsvToHex({ ...hsv, a: 1, ...part })
    return (
        <View style={{ gap: 12 }}>
            <ScrollView
                horizontal
                showsHorizontalScrollIndicator={false}
                keyboardShouldPersistTaps="handled"
                style={{ flexGrow: 0, marginHorizontal: -16 }}
                contentContainerStyle={{ paddingHorizontal: 16, gap: 10 }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={say('image_color_label')}
                    accessibilityState={{ expanded: open }}
                    onPress={() => setOpen(now => !now)}
                    style={{ ...swatch, backgroundColor: open ? theme.ink : theme.recessed }}>
                    <SolarIcon
                        name="palette"
                        color={open ? theme.background : theme.ink}
                        size={20}
                    />
                </Pressable>
                {none === undefined ? null : (
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={none}
                        accessibilityState={{ selected: value === null }}
                        onPress={() => pick(null)}
                        style={{
                            ...swatch,
                            backgroundColor: theme.recessed,
                            borderWidth: value === null ? 3 : 0,
                            borderColor: theme.accent,
                        }}>
                        <SolarIcon name="close" color={theme.muted} size={18} />
                    </Pressable>
                )}
                {colors.map(color => (
                    <Pressable
                        key={color}
                        accessibilityRole="button"
                        accessibilityLabel={color}
                        accessibilityState={{ selected: color === current }}
                        onPress={() => pick(color)}
                        style={{
                            ...swatch,
                            backgroundColor: color,
                            borderWidth: color === current ? 3 : 1,
                            borderColor: color === current ? theme.accent : theme.border,
                        }}
                    />
                ))}
            </ScrollView>
            {open ? (
                <View>
                    <Slider
                        label={say('image_color_hue_label')}
                        value={hsv.h}
                        min={0}
                        max={360}
                        track={<Ramp colors={HUES} />}
                        onStart={onStart}
                        onChange={h => mix({ h })}
                        onEnd={onEnd}
                    />
                    <Slider
                        label={say('image_saturation_label')}
                        value={hsv.s * 100}
                        min={0}
                        max={100}
                        track={<Ramp colors={[pure({ s: 0 }), pure({ s: 1 })]} />}
                        onStart={onStart}
                        onChange={s => mix({ s: s / 100 })}
                        onEnd={onEnd}
                    />
                    <Slider
                        label={say('image_brightness_label')}
                        value={hsv.v * 100}
                        min={0}
                        max={100}
                        track={<Ramp colors={['#000000', pure({ v: 1 })]} />}
                        onStart={onStart}
                        onChange={v => mix({ v: v / 100 })}
                        onEnd={onEnd}
                    />
                    <TextInput
                        accessibilityLabel={say('image_color_hex_label')}
                        value={typed ?? current ?? ''}
                        onChangeText={text => {
                            setTyped(text)
                            const color = parseHex(text)
                            if (color !== null) pick(color)
                        }}
                        onBlur={() => setTyped(null)}
                        autoCapitalize="none"
                        autoCorrect={false}
                        maxLength={9}
                        style={{
                            alignSelf: 'flex-start',
                            minWidth: 116,
                            height: 44,
                            paddingHorizontal: 12,
                            borderRadius: RADIUS,
                            backgroundColor: theme.recessed,
                            color: theme.ink,
                            fontFamily: fontFor(500, locale),
                            fontSize: 15,
                            fontVariant: ['tabular-nums'],
                            direction: 'ltr',
                        }}
                    />
                </View>
            ) : null}
        </View>
    )
}
