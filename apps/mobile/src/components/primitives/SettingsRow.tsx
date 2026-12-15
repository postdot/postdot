import * as Haptics from 'expo-haptics'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { fontFor } from '../../lib/theme'
import { SolarIcon } from '../Icon'

/**
 * One row of a grouped list: 52 dp, leading icon slot, label, muted
 * trailing value, and a check for the selected option or a chevron
 * when the row opens something. Full-width rows highlight their
 * background on press instead of scaling.
 */
export function SettingsRow({
    label,
    value,
    icon,
    onPress,
    selected = false,
    destructive = false,
    showChevron,
    testID,
}: {
    readonly label: string
    readonly value?: string
    readonly icon?: ReactNode
    readonly onPress?: () => void
    readonly selected?: boolean
    readonly destructive?: boolean
    readonly showChevron?: boolean
    readonly testID?: string
}) {
    const { theme, rtl } = useApp()
    const chevron = showChevron ?? (onPress !== undefined && !selected)
    const labelColor = destructive ? theme.destructive : theme.foreground

    function handlePress() {
        if (onPress === undefined) return
        if (process.env.EXPO_OS !== 'web') {
            void Haptics.selectionAsync().catch(() => undefined)
        }
        onPress()
    }

    return (
        <Pressable
            testID={testID}
            accessibilityRole={onPress !== undefined ? 'button' : undefined}
            accessibilityLabel={value !== undefined ? `${label}: ${value}` : label}
            accessibilityState={onPress !== undefined ? { selected } : undefined}
            disabled={onPress === undefined}
            onPress={handlePress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 52,
                paddingHorizontal: 16,
                paddingVertical: 6,
                backgroundColor: pressed && onPress !== undefined ? theme.recessed : 'transparent',
            })}>
            {icon !== undefined ? (
                <View style={{ width: 24, alignItems: 'center' }}>{icon}</View>
            ) : null}
            <Text
                numberOfLines={1}
                style={{
                    flex: 1,
                    color: labelColor,
                    fontFamily: fontFor(destructive ? 500 : 400),
                    fontSize: 15,
                }}>
                {label}
            </Text>
            {value !== undefined ? (
                <Text
                    numberOfLines={1}
                    style={{
                        flexShrink: 1,
                        color: theme.mutedForeground,
                        fontFamily: fontFor(),
                        fontSize: 15,
                    }}>
                    {value}
                </Text>
            ) : null}
            {selected ? (
                <SolarIcon name="check" color={theme.link} size={20} />
            ) : chevron ? (
                <SolarIcon
                    name={rtl ? 'chevronLeft' : 'chevronRight'}
                    color={theme.mutedForeground}
                    size={18}
                />
            ) : null}
        </Pressable>
    )
}
