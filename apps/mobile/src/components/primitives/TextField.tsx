import { useState } from 'react'
import { Text, TextInput, View } from 'react-native'

import { useApp } from '../../lib/state'
import { fontFor, radius } from '../../lib/theme'

/**
 * Native text field: recessed fill, hairline border that becomes the
 * ring color on focus, 52 dp minimum height, label above and one
 * helper or error line below. Error wins over helper.
 */
export function TextField({
    label,
    value,
    onChangeText,
    hint,
    error,
    placeholder,
    secureTextEntry = false,
    editable = true,
    keyboardType,
    autoCapitalize = 'none',
    autoComplete,
    ltr = false,
    testID,
    accessibilityLabel,
}: {
    readonly label: string
    readonly value: string
    readonly onChangeText: (value: string) => void
    readonly hint?: string
    readonly error?: string
    readonly placeholder?: string
    readonly secureTextEntry?: boolean
    readonly editable?: boolean
    readonly keyboardType?: 'default' | 'email-address' | 'url'
    readonly autoCapitalize?: 'none' | 'sentences'
    readonly autoComplete?: 'email' | 'password' | 'off' | 'url'
    /** Addresses, keys and other code stay left to right inside a right-to-left interface. */
    readonly ltr?: boolean
    readonly testID?: string
    readonly accessibilityLabel?: string
}) {
    const { theme } = useApp()
    const [focused, setFocused] = useState(false)
    const borderColor =
        error !== undefined ? theme.destructive : focused ? theme.link : theme.border

    return (
        <View style={{ gap: 8 }}>
            <Text
                style={{
                    color: theme.mutedForeground,
                    fontFamily: fontFor(500),
                    fontSize: 13,
                }}>
                {label}
            </Text>
            <TextInput
                testID={testID}
                accessibilityLabel={accessibilityLabel ?? label}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={theme.mutedForeground}
                secureTextEntry={secureTextEntry}
                editable={editable}
                keyboardType={keyboardType}
                autoCapitalize={autoCapitalize}
                autoComplete={autoComplete}
                autoCorrect={false}
                onFocus={() => setFocused(true)}
                onBlur={() => setFocused(false)}
                style={{
                    backgroundColor: theme.recessed,
                    color: theme.foreground,
                    borderWidth: 1,
                    borderColor,
                    borderRadius: radius,
                    borderCurve: 'continuous',
                    paddingHorizontal: 16,
                    minHeight: 52,
                    fontFamily: fontFor(),
                    fontSize: 16,
                    writingDirection: ltr ? 'ltr' : undefined,
                    textAlign: ltr ? 'left' : undefined,
                }}
            />
            {error !== undefined ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.destructive, fontFamily: fontFor(), fontSize: 13 }}>
                    {error}
                </Text>
            ) : hint !== undefined ? (
                <Text style={{ color: theme.mutedForeground, fontFamily: fontFor(), fontSize: 13 }}>
                    {hint}
                </Text>
            ) : null}
        </View>
    )
}
