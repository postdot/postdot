import { Pressable, StyleSheet, Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'

/** What the plan is narrowed to, in words, and the way back to all of it. */
export function FilterSummary({
    text,
    onClear,
}: {
    readonly text: string
    readonly onClear: () => void
}) {
    const { say, theme, locale } = useApp()
    return (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 8,
                minHeight: 40,
                paddingStart: 16,
                paddingEnd: 8,
                backgroundColor: theme.surface,
                borderBottomWidth: StyleSheet.hairlineWidth,
                borderBottomColor: theme.border,
            }}>
            <Text
                numberOfLines={1}
                style={{
                    flex: 1,
                    color: theme.muted,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                }}>
                {text}
            </Text>
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={say('filter_clear_all')}
                hitSlop={8}
                onPress={onClear}
                style={({ pressed }) => ({
                    minHeight: 36,
                    justifyContent: 'center',
                    paddingHorizontal: 8,
                    opacity: pressed ? 0.6 : 1,
                })}>
                <Text
                    style={{
                        color: theme.accent,
                        fontFamily: fontFor(600, locale),
                        fontSize: 13,
                    }}>
                    {say('common_clear')}
                </Text>
            </Pressable>
        </View>
    )
}
