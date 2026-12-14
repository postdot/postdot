import * as Haptics from 'expo-haptics'
import { Pressable, Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { fontFor, radius } from '../../lib/theme'

/**
 * Two-way segmented switch on a recessed track. Segments are at
 * least 44 dp tall inside a 48 dp track, selection ticks the haptic.
 */
export function SegmentedControl<T extends string>({
    options,
    value,
    onChange,
    label,
}: {
    readonly options: readonly { readonly value: T; readonly label: string }[]
    readonly value: T
    readonly onChange: (value: T) => void
    readonly label: string
}) {
    const { theme } = useApp()

    function select(next: T) {
        if (next === value) return
        if (process.env.EXPO_OS !== 'web') {
            void Haptics.selectionAsync().catch(() => undefined)
        }
        onChange(next)
    }

    return (
        <View
            accessibilityRole="radiogroup"
            accessibilityLabel={label}
            style={{
                flexDirection: 'row',
                backgroundColor: theme.recessed,
                borderRadius: radius,
                borderCurve: 'continuous',
                padding: 3,
                gap: 3,
                minHeight: 48,
            }}>
            {options.map(option => {
                const selected = option.value === value
                return (
                    <Pressable
                        key={option.value}
                        accessibilityRole="radio"
                        accessibilityLabel={option.label}
                        accessibilityState={{ selected }}
                        onPress={() => select(option.value)}
                        style={({ pressed }) => ({
                            flex: 1,
                            minHeight: 44,
                            alignItems: 'center',
                            justifyContent: 'center',
                            paddingHorizontal: 8,
                            borderRadius: radius,
                            borderCurve: 'continuous',
                            backgroundColor: selected ? theme.raised : 'transparent',
                            opacity: pressed && !selected ? 0.6 : 1,
                        })}>
                        <Text
                            numberOfLines={1}
                            style={{
                                color: selected ? theme.foreground : theme.mutedForeground,
                                fontFamily: fontFor(selected ? 600 : 500),
                                fontSize: 14,
                            }}>
                            {option.label}
                        </Text>
                    </Pressable>
                )
            })}
        </View>
    )
}
