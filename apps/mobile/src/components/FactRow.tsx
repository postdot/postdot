import { Pressable, Text, View } from 'react-native'

import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'

/** Something the server says: a name, one word about it, and as many lines as it takes. */
export function FactRow({
    title,
    word,
    wordColor,
    lines = [],
    hint,
    onPress,
}: {
    readonly title: string
    readonly word?: string
    readonly wordColor?: string
    readonly lines?: readonly (string | undefined)[]
    /** What pressing the row does, in the color of links. Absent, the row opens nothing. */
    readonly hint?: string
    readonly onPress?: () => void
}) {
    const { theme, locale } = useApp()
    const text = lines.filter(line => line !== undefined && line !== '') as string[]
    return (
        <Pressable
            accessible
            accessibilityRole={onPress === undefined ? 'text' : 'button'}
            accessibilityLabel={[title, word, ...text, hint].filter(Boolean).join('. ')}
            disabled={onPress === undefined}
            onPress={onPress}
            style={({ pressed }) => ({
                gap: 4,
                paddingHorizontal: 16,
                paddingVertical: 14,
                backgroundColor: pressed ? theme.recessed : 'transparent',
            })}>
            <View style={{ flexDirection: 'row', gap: 12, alignItems: 'baseline' }}>
                <Text
                    style={{
                        flex: 1,
                        color: theme.ink,
                        // Alone on its row, it is a sentence and not a name.
                        fontFamily: fontFor(
                            word === undefined && text.length === 0 ? 400 : 500,
                            locale
                        ),
                        fontSize: 15,
                        ...contentTextStyle(title),
                    }}>
                    {title}
                </Text>
                {word === undefined ? null : (
                    <Text
                        style={{
                            color: wordColor ?? theme.muted,
                            fontFamily: fontFor(500, locale),
                            fontSize: 13,
                        }}>
                        {word}
                    </Text>
                )}
            </View>
            {text.map(line => (
                <Text
                    key={line}
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                        lineHeight: 18,
                        ...contentTextStyle(line),
                    }}>
                    {line}
                </Text>
            ))}
            {hint === undefined ? null : (
                <Text
                    style={{ color: theme.accent, fontFamily: fontFor(500, locale), fontSize: 13 }}>
                    {hint}
                </Text>
            )}
        </Pressable>
    )
}
