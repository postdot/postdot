import { useState, type ComponentRef, type Ref } from 'react'
import { Text, TextInput, View } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'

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
    invalid = false,
    placeholder,
    multiline = false,
    maxLength,
    secureTextEntry = false,
    editable = true,
    keyboardType,
    autoCapitalize = 'none',
    autoComplete,
    ltr,
    testID,
    accessibilityLabel,
    inputRef,
    submit,
    onSubmit,
}: {
    readonly label: string
    readonly value: string
    readonly onChangeText: (value: string) => void
    readonly hint?: string
    readonly error?: string
    /**
     * Marks the border as refused without adding its own line of text, for
     * a refusal that words only one of the marked fields (Studio marks both
     * fields on a refused sign-in and words the password field).
     */
    readonly invalid?: boolean
    readonly placeholder?: string
    readonly multiline?: boolean
    readonly maxLength?: number
    readonly secureTextEntry?: boolean
    readonly editable?: boolean
    readonly keyboardType?: 'default' | 'email-address' | 'url' | 'number-pad'
    readonly autoCapitalize?: 'none' | 'sentences'
    readonly autoComplete?:
        | 'name'
        | 'email'
        | 'password'
        | 'new-password'
        | 'off'
        | 'url'
        | 'one-time-code'
    /** Addresses, keys and other code stay left to right inside a right-to-left interface. */
    readonly ltr?: boolean
    readonly testID?: string
    readonly accessibilityLabel?: string
    readonly inputRef?: Ref<ComponentRef<typeof TextInput>>
    /** What the keyboard's own key does: on to the next field, or send the form. */
    readonly submit?: 'next' | 'go'
    readonly onSubmit?: () => void
}) {
    const { locale, theme } = useApp()
    const [focused, setFocused] = useState(false)
    const forceLtr =
        ltr ??
        (keyboardType === 'email-address' ||
            keyboardType === 'url' ||
            keyboardType === 'number-pad' ||
            autoComplete === 'email' ||
            autoComplete === 'url' ||
            autoComplete === 'one-time-code')
    const borderColor =
        error !== undefined || invalid ? theme.danger : focused ? theme.accent : theme.border

    return (
        <View style={{ gap: 8 }}>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(500, locale),
                    fontSize: 13,
                }}>
                {label}
            </Text>
            <TextInput
                ref={inputRef}
                testID={testID}
                returnKeyType={submit}
                submitBehavior={submit === 'next' ? 'submit' : 'blurAndSubmit'}
                onSubmitEditing={onSubmit}
                accessibilityLabel={accessibilityLabel ?? label}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={theme.muted}
                multiline={multiline}
                maxLength={maxLength}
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
                    color: theme.ink,
                    borderWidth: 1,
                    borderColor,
                    borderRadius: RADIUS,
                    borderCurve: 'continuous',
                    paddingHorizontal: 12,
                    ...(multiline
                        ? {
                              minHeight: 96,
                              paddingVertical: 12,
                              textAlignVertical: 'top' as const,
                          }
                        : { minHeight: 44 }),
                    fontFamily: fontFor(400, locale),
                    fontSize: 16,
                    // Content direction follows the typed text (or its
                    // placeholder while empty); explicit or address/code ltr fields stay put.
                    ...(forceLtr
                        ? {
                              writingDirection: 'ltr' as const,
                              textAlign: 'left' as const,
                              direction: 'ltr' as const,
                          }
                        : contentTextStyle(value.length > 0 ? value : placeholder)),
                }}
            />
            {error !== undefined ? (
                <Text
                    accessibilityLiveRegion="polite"
                    style={{ color: theme.danger, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {error}
                </Text>
            ) : hint !== undefined ? (
                <Text
                    style={{ color: theme.muted, fontFamily: fontFor(400, locale), fontSize: 13 }}>
                    {hint}
                </Text>
            ) : null}
        </View>
    )
}
