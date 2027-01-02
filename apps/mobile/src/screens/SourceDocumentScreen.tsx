import type { Project } from '@postdot/client'
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, Text, View, type ScrollViewInstance } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { Markdown } from '../components/assistant/Markdown'
import { SolarIcon } from '../components/Icon'
import { LoadError } from '../components/LoadError'
import { LoadingRow } from '../components/ui'
import { readSourceDocument } from '../lib/project-sources'
import { queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** One reading copy, read on the phone: the cited passage set apart. */
export function SourceDocumentScreen({
    project,
    sourceId,
    documentId,
    offset,
    length,
    onClose,
}: {
    readonly project: Project
    readonly sourceId: string
    readonly documentId: string
    readonly offset?: number
    readonly length?: number
    readonly onClose: () => void
}) {
    const { t, theme, locale, rtl, connection } = useApp()
    const query = useCachedQuery(
        connection === null
            ? null
            : `${queryKeys.projectSource(project.id, sourceId)}:document:${documentId}`,
        () => readSourceDocument(connection!, project.id, sourceId, documentId)
    )
    const body = query.data?.body
    const slice =
        offset !== undefined && body !== undefined && offset >= 0 && offset < body.length
            ? {
                  before: body.slice(0, offset),
                  passage: body.slice(offset, offset + (length ?? 0)),
                  after: body.slice(offset + (length ?? 0)),
              }
            : null
    const scroll = useRef<ScrollViewInstance>(null)
    const [passageY, setPassageY] = useState<number | null>(null)
    const positioned = useRef(false)
    useEffect(() => {
        if (passageY === null || positioned.current) return
        positioned.current = true
        scroll.current?.scrollTo({ y: Math.max(0, passageY - 80), animated: false })
    }, [passageY])
    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'left', 'right']}>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                }}>
                <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={t('common_close')}
                    onPress={onClose}
                    hitSlop={6}
                    style={({ pressed }) => ({
                        width: 48,
                        height: 48,
                        alignItems: 'center',
                        justifyContent: 'center',
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon
                        name={rtl ? 'chevronRight' : 'chevronLeft'}
                        color={theme.ink}
                        size={24}
                    />
                </Pressable>
                <Text
                    numberOfLines={1}
                    style={{
                        flex: 1,
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 16,
                        ...contentTextStyle(query.data?.title ?? ''),
                    }}>
                    {query.data?.title ?? ''}
                </Text>
            </View>
            {query.error !== null && body === undefined ? (
                <View style={{ padding: 20 }}>
                    <LoadError query={query} />
                </View>
            ) : body === undefined ? (
                <View style={{ padding: 20 }}>
                    <LoadingRow label={t('common_loading')} />
                </View>
            ) : (
                <ScrollView
                    ref={scroll}
                    contentContainerStyle={{ paddingHorizontal: 16, paddingBottom: 48, gap: 10 }}>
                    {slice === null ? (
                        <Markdown text={body} />
                    ) : (
                        <>
                            {slice.before.trim() === '' ? null : <Markdown text={slice.before} />}
                            <View
                                onLayout={event => setPassageY(event.nativeEvent.layout.y)}
                                style={{
                                    backgroundColor: theme.recessed,
                                    borderRadius: RADIUS,
                                    paddingHorizontal: 10,
                                    paddingVertical: 8,
                                }}>
                                <Markdown text={slice.passage} />
                            </View>
                            {slice.after.trim() === '' ? null : <Markdown text={slice.after} />}
                        </>
                    )}
                </ScrollView>
            )}
        </SafeAreaView>
    )
}
