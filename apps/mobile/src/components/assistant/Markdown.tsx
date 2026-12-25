import { useMemo } from 'react'
import { Linking, ScrollView, Text, View } from 'react-native'

import { readDiscord, readMarkdown, type Inline, type MarkdownBlock } from '../../lib/markdown'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { circle, fontFor, RADIUS } from '../../lib/theme'

const plain = (content: readonly Inline[]) => content.map(({ text }) => text).join('')

/** An answer, with the emphasis, lists and tables it was written with. */
export function Markdown({
    text,
    size = 16,
    discord = false,
}: {
    readonly text: string
    readonly size?: number
    /** Discord's own formatting, which has no titles or lists. */
    readonly discord?: boolean
}) {
    const blocks = useMemo(
        (): readonly MarkdownBlock[] =>
            discord ? [{ kind: 'paragraph', content: readDiscord(text) }] : readMarkdown(text),
        [text, discord]
    )
    return (
        <View style={{ gap: 10 }}>
            {blocks.map((block, index) => (
                <Block key={index} block={block} size={size} />
            ))}
        </View>
    )
}

function Words({
    content,
    weight = 400,
    size,
}: {
    readonly content: readonly Inline[]
    readonly weight?: 400 | 600
    readonly size: number
}) {
    const { theme, locale, connection } = useApp()
    const open = (href: string) => {
        // A path of Studio opens in Studio, on this person's own server.
        const url = href.startsWith('/') ? `${connection?.serverUrl ?? ''}${href}` : href
        if (/^https?:\/\//i.test(url)) void Linking.openURL(url).catch(() => undefined)
    }
    return (
        <Text
            selectable
            style={{
                flexShrink: 1,
                color: theme.ink,
                fontFamily: fontFor(weight, locale),
                fontSize: size,
                lineHeight: Math.round(size * 1.5),
                ...contentTextStyle(plain(content)),
            }}>
            {content.map((part, index) =>
                part.kind === 'text' ? (
                    part.text
                ) : part.kind === 'link' ? (
                    <Text
                        key={index}
                        accessibilityRole="link"
                        onPress={() => open(part.href)}
                        style={{ color: theme.accent, textDecorationLine: 'underline' }}>
                        {part.text}
                    </Text>
                ) : (
                    <Text
                        key={index}
                        style={
                            {
                                strong: { fontFamily: fontFor(600, locale) },
                                both: {
                                    fontFamily: fontFor(600, locale),
                                    fontStyle: 'italic' as const,
                                },
                                emphasis: { fontStyle: 'italic' as const },
                                underline: { textDecorationLine: 'underline' as const },
                                // Hidden on Discord until it is pressed; the writer reads it.
                                spoiler: { backgroundColor: theme.selected },
                                code: {
                                    fontFamily: 'monospace',
                                    backgroundColor: theme.recessed,
                                },
                            }[part.kind]
                        }>
                        {part.text}
                    </Text>
                )
            )}
        </Text>
    )
}

function Block({ block, size }: { readonly block: MarkdownBlock; readonly size: number }) {
    const { theme, locale } = useApp()
    switch (block.kind) {
        case 'paragraph':
            return <Words content={block.content} size={size} />
        case 'heading':
            return <Words content={block.content} weight={600} size={size + 1} />
        case 'quote':
            return (
                <View style={{ flexDirection: 'row', gap: 12 }}>
                    <View
                        style={{
                            width: 3,
                            borderRadius: circle(3),
                            backgroundColor: theme.selected,
                        }}
                    />
                    <Words content={block.content} size={size} />
                </View>
            )
        case 'item':
            return (
                <View style={{ flexDirection: 'row', gap: 10, paddingStart: 4 + block.depth * 18 }}>
                    <Text
                        style={{
                            minWidth: 12,
                            color: theme.muted,
                            fontFamily: fontFor(500, locale),
                            fontSize: size,
                            lineHeight: Math.round(size * 1.5),
                        }}>
                        {block.mark === null ? '•' : `${block.mark}.`}
                    </Text>
                    <Words content={block.content} size={size} />
                </View>
            )
        case 'code':
            return (
                <ScrollView
                    horizontal
                    style={{ borderRadius: RADIUS, backgroundColor: theme.recessed }}
                    contentContainerStyle={{ padding: 12 }}>
                    <Text
                        selectable
                        style={{
                            color: theme.ink,
                            fontFamily: 'monospace',
                            fontSize: 13,
                            lineHeight: 19,
                        }}>
                        {block.text}
                    </Text>
                </ScrollView>
            )
        case 'rule':
            return <View style={{ height: 1, backgroundColor: theme.border }} />
        case 'table':
            return (
                <ScrollView horizontal showsHorizontalScrollIndicator={false}>
                    <View>
                        {block.rows.map((row, index) => (
                            <View
                                key={index}
                                style={{
                                    flexDirection: 'row',
                                    borderTopWidth: index === 0 ? 0 : 1,
                                    borderTopColor: theme.border,
                                }}>
                                {row.map((cell, column) => (
                                    <View
                                        key={column}
                                        style={{ width: 132, paddingVertical: 8, paddingEnd: 12 }}>
                                        <Words
                                            content={cell}
                                            weight={index === 0 ? 600 : 400}
                                            size={14}
                                        />
                                    </View>
                                ))}
                            </View>
                        ))}
                    </View>
                </ScrollView>
            )
    }
}
