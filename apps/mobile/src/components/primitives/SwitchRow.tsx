import { Switch, Text, View } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor } from '../../lib/theme'

/** A row of a grouped list that is on or off, and says what that changes. */
export function SwitchRow({
    label,
    hint,
    value,
    disabled = false,
    onChange,
}: {
    readonly label: string
    readonly hint?: string
    readonly value: boolean
    readonly disabled?: boolean
    readonly onChange: (value: boolean) => void
}) {
    const { theme, locale } = useApp()
    return (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 52,
                paddingHorizontal: 16,
                paddingVertical: 8,
            }}>
            <View style={{ flex: 1, gap: 2 }}>
                <Text
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 15,
                        ...contentTextStyle(label),
                    }}>
                    {label}
                </Text>
                {hint === undefined ? null : (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            lineHeight: 18,
                            ...contentTextStyle(hint),
                        }}>
                        {hint}
                    </Text>
                )}
            </View>
            <Switch
                accessibilityLabel={label}
                value={value}
                disabled={disabled}
                onValueChange={onChange}
                trackColor={{ false: theme.border, true: theme.action }}
                thumbColor={theme.surface}
            />
        </View>
    )
}
