import { Pressable, Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon } from '../Icon'

export interface ComposeFieldJump {
    readonly id: string
    readonly label: string
    readonly onJump: () => void
}

/**
 * Quiet inline strip rendered near the send/save controls when one or more
 * required channel fields (or required alt text) are empty or invalid. One
 * press jumps straight to the field or picture that needs attention.
 */
export function MissingFieldsNotice({ items }: { readonly items: readonly ComposeFieldJump[] }) {
    const { theme, locale, rtl } = useApp()
    if (items.length === 0) return null

    return (
        <View
            accessibilityLiveRegion="polite"
            style={{
                gap: 2,
                paddingHorizontal: 12,
                paddingVertical: 6,
                borderTopWidth: 1,
                borderTopColor: theme.border,
                backgroundColor: theme.surface,
            }}>
            {items.map(item => (
                <Pressable
                    key={item.id}
                    accessibilityRole="button"
                    accessibilityLabel={item.label}
                    onPress={item.onJump}
                    style={({ pressed }) => ({
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 8,
                        minHeight: 44,
                        paddingHorizontal: 4,
                        borderRadius: RADIUS_SM,
                        opacity: pressed ? 0.65 : 1,
                    })}>
                    <SolarIcon name="alert" color={theme.danger} size={16} />
                    <Text
                        numberOfLines={2}
                        style={{
                            flex: 1,
                            color: theme.danger,
                            fontFamily: fontFor(500, locale),
                            fontSize: 13,
                            lineHeight: 18,
                            ...contentTextStyle(item.label),
                        }}>
                        {item.label}
                    </Text>
                    <SolarIcon
                        name={rtl ? 'chevronLeft' : 'chevronRight'}
                        color={theme.danger}
                        size={14}
                    />
                </Pressable>
            ))}
        </View>
    )
}
