import { TextInput, View } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon } from '../Icon'

/** Narrows the list under it as it is typed. */
export function SearchField({
    label,
    value,
    onChangeText,
}: {
    readonly label: string
    readonly value: string
    readonly onChangeText: (value: string) => void
}) {
    const { theme, locale } = useApp()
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
                placeholder={label}
                placeholderTextColor={theme.muted}
                autoCorrect={false}
                returnKeyType="search"
                style={{
                    flex: 1,
                    minHeight: 48,
                    paddingHorizontal: 0,
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 16,
                    ...contentTextStyle(value || label),
                }}
            />
        </View>
    )
}
