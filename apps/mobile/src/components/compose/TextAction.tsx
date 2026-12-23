import { Pressable, Text } from 'react-native'

import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { SolarIcon, type IconName } from '../Icon'

/** An action written in the page, under the text it acts on. */
export function TextAction({
    icon,
    label,
    disabled = false,
    strong = false,
    onPress,
}: {
    readonly icon: IconName
    readonly label: string
    readonly disabled?: boolean
    readonly strong?: boolean
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    const color = strong ? theme.accent : theme.muted
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                alignSelf: 'flex-start',
                gap: 6,
                minHeight: 44,
                opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
            })}>
            <SolarIcon name={icon} color={color} size={16} />
            <Text style={{ color, fontFamily: fontFor(strong ? 600 : 500, locale), fontSize: 14 }}>
                {label}
            </Text>
        </Pressable>
    )
}
