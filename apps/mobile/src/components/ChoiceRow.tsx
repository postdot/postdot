import type { ReactNode } from 'react'
import { Pressable, Text } from 'react-native'

import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { CheckMark } from './queue/CheckMark'

/** One thing to have or not, with its box. */
export function ChoiceRow({
    label,
    note,
    mark,
    checked,
    disabled = false,
    only = false,
    onPress,
}: {
    readonly label: string
    /** What choosing it means, in a few words. */
    readonly note?: string
    /** A small picture that tells it from its neighbors. */
    readonly mark?: ReactNode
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
            accessibilityLabel={note === undefined ? label : `${label}. ${note}`}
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
            {mark}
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
                {note === undefined ? null : (
                    <Text style={{ color: theme.muted, fontSize: 13 }}>{`\n${note}`}</Text>
                )}
            </Text>
        </Pressable>
    )
}
