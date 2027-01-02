import * as Haptics from 'expo-haptics'
import type { ReactNode } from 'react'
import { Pressable, Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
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
    selectionStyle = 'check',
    destructive = false,
    disabled = false,
    showChevron,
    testID,
}: {
    readonly label: string
    readonly value?: string
    readonly icon?: ReactNode
    readonly onPress?: () => void
    readonly selected?: boolean
    readonly selectionStyle?: 'check' | 'fill'
    readonly destructive?: boolean
    readonly disabled?: boolean
    readonly showChevron?: boolean
    readonly testID?: string
}) {
    const { locale, theme, rtl } = useApp()
    const interactive = onPress !== undefined && !disabled
    const chevron = showChevron ?? (onPress !== undefined && !selected)
    const labelColor = destructive ? theme.danger : theme.ink

    function handlePress() {
        if (!interactive) return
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
            accessibilityState={onPress !== undefined ? { selected, disabled } : undefined}
            disabled={!interactive}
            onPress={handlePress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 52,
                paddingHorizontal: 16,
                paddingVertical: 6,
                opacity: disabled ? 0.45 : 1,
                backgroundColor:
                    pressed && interactive
                        ? theme.recessed
                        : selected && selectionStyle === 'fill'
                          ? theme.selected
                          : 'transparent',
            })}>
            {icon !== undefined ? (
                <View style={{ width: 24, alignItems: 'center' }}>{icon}</View>
            ) : null}
            <Text
                numberOfLines={1}
                style={{
                    // A long value never takes the place of what it is the value of.
                    ...(value === undefined ? { flex: 1 } : { flexShrink: 0, maxWidth: '60%' }),
                    color: labelColor,
                    fontFamily: fontFor(destructive ? 500 : 400, locale),
                    fontSize: 15,
                    ...contentTextStyle(label),
                }}>
                {label}
            </Text>
            {value !== undefined ? (
                <View style={{ flex: 1, alignItems: 'flex-end' }}>
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            ...contentTextStyle(value),
                        }}>
                        {value}
                    </Text>
                </View>
            ) : null}
            {selected && selectionStyle === 'check' ? (
                <SolarIcon name="check" color={theme.accent} size={20} />
            ) : chevron ? (
                <SolarIcon
                    name={rtl ? 'chevronLeft' : 'chevronRight'}
                    color={theme.muted}
                    size={18}
                />
            ) : null}
        </Pressable>
    )
}
