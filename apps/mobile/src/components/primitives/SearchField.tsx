import { TextInput } from 'react-native'

import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'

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
        <TextInput
            accessibilityLabel={label}
            value={value}
            onChangeText={onChangeText}
            placeholder={label}
            placeholderTextColor={theme.muted}
            autoCorrect={false}
            returnKeyType="search"
            style={{
                minHeight: 48,
                paddingHorizontal: 14,
                borderRadius: RADIUS_SM,
                backgroundColor: theme.recessed,
                color: theme.ink,
                fontFamily: fontFor(400, locale),
                fontSize: 16,
                ...contentTextStyle(value || label),
            }}
        />
    )
}
