import { Pressable, TextInput, View } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon } from '../Icon'

/** Narrows the list under it as it is typed. */
export function SearchField({
    label,
    placeholder = label,
    value,
    onChangeText,
    autoFocus = false,
}: {
    readonly label: string
    readonly placeholder?: string
    readonly value: string
    readonly onChangeText: (value: string) => void
    readonly autoFocus?: boolean
}) {
    const { theme, locale, say } = useApp()
    return (
        <View
            style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 10,
                paddingHorizontal: 14,
                borderRadius: RADIUS_SM,
                backgroundColor: theme.recessed,
            }}>
            <SolarIcon name="magnifier" color={theme.muted} size={20} />
            <TextInput
                accessibilityLabel={label}
                value={value}
                onChangeText={onChangeText}
                placeholder={placeholder}
                placeholderTextColor={theme.muted}
                autoFocus={autoFocus}
                autoCorrect={false}
                returnKeyType="search"
                style={{
                    flex: 1,
                    minHeight: 48,
                    paddingHorizontal: 0,
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 16,
                    ...contentTextStyle(value || placeholder),
                }}
            />
            {value.length > 0 ? (
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={say('common_clear')}
                    hitSlop={8}
                    onPress={() => onChangeText('')}
                    style={({ pressed }) => ({
                        width: 32,
                        height: 32,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon name="close" color={theme.muted} size={16} />
                </Pressable>
            ) : null}
        </View>
    )
}
