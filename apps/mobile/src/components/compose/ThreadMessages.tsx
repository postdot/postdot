import { countGraphemes, type TextMeasure } from '@postdot/core'
import { Pressable, Text, TextInput, View } from 'react-native'

import { formatLocaleNumber } from '../../lib/dates'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'
import { SolarIcon } from '../Icon'

/** The messages after the first one, each written like the first. */
export function ThreadMessages({
    messages,
    measure,
    disabled,
    placed,
    onCaret,
    onChange,
}: {
    readonly messages: readonly string[]
    readonly measure: TextMeasure | null
    readonly disabled: boolean
    /** Where the caret was put for the person, in one message, until they move it. */
    readonly placed?: { readonly index: number; readonly caret: number } | null
    readonly onCaret?: (index: number, selection: { start: number; end: number }) => void
    readonly onChange: (messages: readonly string[]) => void
}) {
    const { say, theme, locale } = useApp()
    return messages.map((message, index) => {
        const number = formatLocaleNumber(locale, index + 2)
        const count = measure?.count(message) ?? countGraphemes(message)
        const limit = measure?.limit ?? null
        const over = limit !== null && count > limit
        return (
            <View
                // The place in the thread is what a message is known by.
                key={index}
                style={{
                    gap: 4,
                    paddingHorizontal: 12,
                    paddingBottom: 12,
                    borderRadius: RADIUS_SM,
                    borderCurve: 'continuous',
                    backgroundColor: theme.surface,
                }}>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                    <Text
                        style={{
                            flex: 1,
                            color: theme.muted,
                            fontFamily: fontFor(500, locale),
                            fontSize: 13,
                        }}>
                        {say('thread_message', { number })}
                    </Text>
                    <Text
                        style={{
                            color: over ? theme.danger : theme.muted,
                            fontFamily: fontFor(over ? 600 : 400, locale),
                            fontSize: 13,
                            fontVariant: ['tabular-nums'],
                        }}>
                        {limit === null
                            ? formatLocaleNumber(locale, count)
                            : `${formatLocaleNumber(locale, count)} / ${formatLocaleNumber(locale, limit)}`}
                    </Text>
                    <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={say('thread_remove', { number })}
                        accessibilityState={{ disabled }}
                        disabled={disabled}
                        onPress={() => onChange(messages.filter((_, at) => at !== index))}
                        style={({ pressed }) => ({
                            width: 44,
                            height: 44,
                            marginEnd: -12,
                            alignItems: 'center',
                            justifyContent: 'center',
                            opacity: disabled ? 0.45 : pressed ? 0.6 : 1,
                        })}>
                        <SolarIcon name="close" color={theme.muted} size={18} />
                    </Pressable>
                </View>
                <TextInput
                    accessibilityLabel={say('thread_message', { number })}
                    value={message}
                    editable={!disabled}
                    autoFocus={message === ''}
                    selection={
                        placed?.index === index
                            ? { start: placed.caret, end: placed.caret }
                            : undefined
                    }
                    onSelectionChange={event => onCaret?.(index, event.nativeEvent.selection)}
                    onChangeText={next =>
                        onChange(messages.map((text, at) => (at === index ? next : text)))
                    }
                    placeholder={say('thread_placeholder')}
                    placeholderTextColor={theme.muted}
                    multiline
                    autoCapitalize="sentences"
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(400, locale),
                        fontSize: 17,
                        lineHeight: 24,
                        minHeight: 52,
                        padding: 0,
                        textAlignVertical: 'top',
                        ...contentTextStyle(message || say('thread_placeholder')),
                    }}
                />
            </View>
        )
    })
}
