import { Pressable, Text } from 'react-native'

import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { CheckMark } from './queue/CheckMark'

/** One thing to have or not, with its box. */
export function ChoiceRow({
    label,
    checked,
    disabled = false,
    only = false,
    onPress,
}: {
    readonly label: string
    readonly checked: boolean
    readonly disabled?: boolean
    /** Choosing it leaves the others. */
    readonly only?: boolean
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole={only ? 'radio' : 'checkbox'}
            accessibilityLabel={label}
            accessibilityState={{ checked, disabled }}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 48,
                paddingVertical: 6,
                opacity: disabled ? 0.45 : pressed ? 0.7 : 1,
            })}>
            <CheckMark state={checked ? 'all' : 'none'} round={only} />
            <Text
                style={{
                    flex: 1,
                    color: theme.ink,
                    fontFamily: fontFor(400, locale),
                    fontSize: 15,
                    lineHeight: 21,
                    ...contentTextStyle(label),
                }}>
                {label}
            </Text>
        </Pressable>
    )
}
