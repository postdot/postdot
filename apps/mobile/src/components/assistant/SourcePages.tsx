import type { SourcePage } from '@postdot/core'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { Linking, Pressable, Text, View } from 'react-native'

import { documentName } from '../../lib/project-sources'
import { useApp } from '../../lib/state'
import { contentTextStyle } from '../../lib/text-direction'
import { fontFor, RADIUS } from '../../lib/theme'
import { SolarIcon } from '../Icon'
import { SourceMark } from '../project/SourceMark'

/** One quiet line under an answer: the pages it stands on, opened in place. */
export function SourcePages({ pages }: { readonly pages: readonly SourcePage[] }) {
    const { say, theme, locale } = useApp()
    const router = useRouter()
    const [open, setOpen] = useState(false)
    const [first] = pages
    if (first === undefined) return null
    const nameOf = ({ kind, address, title }: SourcePage) =>
        documentName(
            kind !== 'repository'
                ? ''
                : address?.endsWith('/issues')
                  ? '_issues.md'
                  : address?.endsWith('/releases')
                    ? '_releases.md'
                    : '',
            title,
            say
        )
    const label =
        pages.length === 1 ? nameOf(first) : say('source_read_count', { count: pages.length })
    const quiet = {
        color: theme.muted,
        fontFamily: fontFor(400, locale),
        fontSize: 14,
        lineHeight: 20,
    }
    return (
        <View style={{ gap: 6 }}>
            <Pressable
                accessibilityRole="button"
                accessibilityState={{ expanded: open }}
                hitSlop={8}
                onPress={() => setOpen(now => !now)}
                style={({ pressed }) => ({
                    alignSelf: 'flex-start',
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    minHeight: 32,
                    maxWidth: '100%',
                    opacity: pressed ? 0.6 : 1,
                })}>
                <SourceMark
                    kind={first.kind}
                    address={first.address}
                    size={18}
                    color={open ? theme.ink : theme.muted}
                />
                <Text
                    numberOfLines={1}
                    style={{
                        ...quiet,
                        flexShrink: 1,
                        color: open ? theme.ink : theme.muted,
                        ...contentTextStyle(label),
                    }}>
                    {label}
                </Text>
                <View style={{ transform: [{ rotate: open ? '180deg' : '0deg' }] }}>
                    <SolarIcon name="chevronDown" color={theme.muted} size={16} />
                </View>
            </Pressable>
            {open ? (
                <View
                    style={{
                        gap: 18,
                        padding: 14,
                        borderRadius: RADIUS,
                        borderCurve: 'continuous',
                        backgroundColor: theme.surface,
                    }}>
                    {pages.map(page => {
                        const inside =
                            page.private === true || page.kind === 'file' || page.kind === 'note'
                        return (
                            <Pressable
                                key={page.id}
                                accessibilityRole={
                                    inside || page.address !== null ? 'link' : 'text'
                                }
                                disabled={!inside && page.address === null}
                                onPress={() =>
                                    inside
                                        ? router.push({
                                              pathname: '/project-source-document',
                                              params: {
                                                  projectId: page.projectId,
                                                  sourceId: page.sourceId,
                                                  documentId: page.id,
                                                  ...(page.offset === undefined
                                                      ? {}
                                                      : { offset: String(page.offset) }),
                                                  ...(page.length === undefined
                                                      ? {}
                                                      : { length: String(page.length) }),
                                              },
                                          })
                                        : void Linking.openURL(page.address!).catch(() => undefined)
                                }
                                style={({ pressed }) => ({
                                    flexDirection: 'row',
                                    gap: 12,
                                    opacity: pressed ? 0.6 : 1,
                                })}>
                                <View style={{ paddingTop: 2 }}>
                                    <SourceMark
                                        kind={page.kind}
                                        address={page.address}
                                        color={theme.ink}
                                    />
                                </View>
                                <View style={{ flex: 1, gap: 2 }}>
                                    <Text
                                        style={{
                                            ...quiet,
                                            alignSelf: 'flex-start',
                                            color: theme.ink,
                                            fontFamily: fontFor(500, locale),
                                            fontSize: 15,
                                            lineHeight: 21,
                                            ...contentTextStyle(nameOf(page)),
                                        }}>
                                        {nameOf(page)}
                                    </Text>
                                    {page.sourceName === page.title ? null : (
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                ...quiet,
                                                alignSelf: 'flex-start',
                                                ...contentTextStyle(page.sourceName),
                                            }}>
                                            {page.sourceName}
                                        </Text>
                                    )}
                                    {page.passage === '' ? null : (
                                        <Text
                                            style={{
                                                ...quiet,
                                                marginTop: 2,
                                                ...contentTextStyle(page.passage),
                                            }}>
                                            {quoted(page.passage, locale)}
                                        </Text>
                                    )}
                                </View>
                                {page.address === null ? null : (
                                    <SolarIcon name="arrowOut" color={theme.muted} size={18} />
                                )}
                            </Pressable>
                        )
                    })}
                </View>
            ) : null}
        </View>
    )
}

/** The quotation marks of the language; Unicode turns them round in a right-to-left one. */
function quoted(text: string, locale: string): string {
    const [open, close] = ['fr', 'es', 'it', 'pt-pt', 'ru', 'ar', 'fa'].includes(locale)
        ? ['«', '»']
        : ['ja', 'zh'].includes(locale)
          ? ['「', '」']
          : ['“', '”']
    const space = locale === 'fr' ? '\u00a0' : ''
    return `${open}${space}${text}${space}${close}`
}
