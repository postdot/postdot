import { useMemo } from 'react'
import { Linking, ScrollView, Text, View } from 'react-native'

import { readMarkdown, type Inline, type MarkdownBlock } from '../../lib/markdown'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS_SM } from '../../lib/theme'

const plain = (content: readonly Inline[]) => content.map(({ text }) => text).join('')

/** An answer, with the emphasis, lists and tables it was written with. */
export function Markdown({ text }: { readonly text: string }) {
    const blocks = useMemo(() => readMarkdown(text), [text])
    return (
        <View style={{ gap: 10 }}>
            {blocks.map((block, index) => (
                <Block key={index} block={block} />
            ))}
        </View>
    )
}

function Words({
    content,
    weight = 400,
    size = 16,
}: {
    readonly content: readonly Inline[]
    readonly weight?: 400 | 600
    readonly size?: number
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
                            part.kind === 'strong'
                                ? { fontFamily: fontFor(600, locale) }
                                : part.kind === 'code'
                                  ? { fontFamily: 'monospace', backgroundColor: theme.recessed }
                                  : { fontStyle: 'italic' }
                        }>
                        {part.text}
                    </Text>
                )
            )}
        </Text>
    )
}

function Block({ block }: { readonly block: MarkdownBlock }) {
    const { theme, locale } = useApp()
    switch (block.kind) {
        case 'paragraph':
            return <Words content={block.content} />
        case 'heading':
            return <Words content={block.content} weight={600} size={17} />
        case 'quote':
            return (
                <View style={{ flexDirection: 'row', gap: 12 }}>
                    <View style={{ width: 3, borderRadius: 2, backgroundColor: theme.selected }} />
                    <Words content={block.content} />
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
                            fontSize: 16,
                            lineHeight: 24,
                        }}>
                        {block.mark === null ? '•' : `${block.mark}.`}
                    </Text>
                    <Words content={block.content} />
                </View>
            )
        case 'code':
            return (
                <ScrollView
                    horizontal
                    style={{ borderRadius: RADIUS_SM, backgroundColor: theme.recessed }}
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
