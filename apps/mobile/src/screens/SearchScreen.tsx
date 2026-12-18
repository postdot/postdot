import { useRouter } from 'expo-router'
import { useEffect, useRef, useState } from 'react'
import { Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import { EmptyState, ErrorBanner, LoadingRow } from '../components/ui'
import { isAuthenticationError, listPublicationsPage, searchPostdot } from '../lib/api'
import {
    publicationForPost,
    searchKindLabelKey,
    searchQueryReady,
    searchResultProjectId,
    type SearchResultItem,
} from '../lib/search'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'

const DEBOUNCE_MS = 250

/**
 * Content search across every project the caller can read, the phone face
 * of the Studio palette: posts, publications, channels, media and
 * projects. A result opens its publication in the Queue sheet, the Queue
 * of its project, or the media library.
 */
export function SearchScreen({ onClose }: { readonly onClose: () => void }) {
    const {
        t,
        client,
        projectId,
        theme,
        locale,
        rtl,
        setProjectId,
        openPublication,
        expireSession,
    } = useApp()
    const router = useRouter()
    const [query, setQuery] = useState('')
    const [results, setResults] = useState<readonly SearchResultItem[] | null>(null)
    const [failed, setFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const [opening, setOpening] = useState<string | null>(null)
    const requestRef = useRef(0)

    const ready = searchQueryReady(query)

    useEffect(() => {
        if (client === null || !ready) {
            setResults(null)
            setFailed(false)
            return
        }
        const request = requestRef.current + 1
        requestRef.current = request
        const timer = setTimeout(() => {
            void (async () => {
                try {
                    const found = await searchPostdot(client, query.trim())
                    if (requestRef.current !== request) return
                    setResults(found)
                    setFailed(false)
                } catch (caught) {
                    if (requestRef.current !== request) return
                    if (isAuthenticationError(caught)) {
                        void expireSession()
                        return
                    }
                    setFailed(true)
                }
            })()
        }, DEBOUNCE_MS)
        return () => clearTimeout(timer)
    }, [client, query, ready, attempt, expireSession])

    async function openResult(result: SearchResultItem) {
        if (client === null || opening !== null) return
        const targetProjectId = searchResultProjectId(result)
        setOpening(result.id)
        try {
            if (result.kind === 'media') {
                if (targetProjectId !== projectId) await setProjectId(targetProjectId)
                router.push('/media')
                return
            }
            if (result.kind === 'publication') {
                openPublication(targetProjectId, result.id)
                router.replace('/(tabs)')
                return
            }
            if (result.kind === 'post') {
                const page = await listPublicationsPage(client, targetProjectId, { limit: 100 })
                const publicationId = publicationForPost(page.publications, result.id)
                if (publicationId !== null) {
                    openPublication(targetProjectId, publicationId)
                    router.replace('/(tabs)')
                    return
                }
            }
            if (targetProjectId !== projectId) await setProjectId(targetProjectId)
            router.replace('/(tabs)')
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else {
                if (targetProjectId !== projectId) void setProjectId(targetProjectId)
                router.replace('/(tabs)')
            }
        } finally {
            setOpening(null)
        }
    }

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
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
                        borderRadius: RADIUS_SM,
                        opacity: pressed ? 0.6 : 1,
                    })}>
                    <SolarIcon
                        name={rtl ? 'chevronRight' : 'chevronLeft'}
                        color={theme.ink}
                        size={24}
                    />
                </Pressable>
                <Text
                    accessibilityRole="header"
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(600, locale),
                        fontSize: 20,
                    }}>
                    {t('search_open')}
                </Text>
            </View>

            <View style={{ paddingHorizontal: 16, paddingTop: 8 }}>
                <TextInput
                    testID="search-input"
                    accessibilityLabel={t('search_open')}
                    value={query}
                    onChangeText={setQuery}
                    placeholder={t('search_placeholder')}
                    placeholderTextColor={theme.muted}
                    autoFocus
                    autoCorrect={false}
                    style={{
                        backgroundColor: theme.surface,
                        color: theme.ink,
                        borderWidth: 1,
                        borderColor: theme.border,
                        borderRadius: RADIUS_SM,
                        paddingHorizontal: 12,
                        paddingVertical: 12,
                        minHeight: 48,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        ...contentTextStyle(query.length > 0 ? query : t('search_placeholder')),
                    }}
                />
            </View>

            {!ready ? (
                <EmptyState icon="magnifier" title={t('search_hint')} />
            ) : failed ? (
                <View style={{ paddingHorizontal: 16, paddingTop: 16 }}>
                    <ErrorBanner
                        message={t('search_load_failed')}
                        onRetry={() => setAttempt(current => current + 1)}
                    />
                </View>
            ) : results === null ? (
                <View style={{ paddingHorizontal: 16, paddingTop: 24 }}>
                    <LoadingRow label={t('common_loading')} />
                </View>
            ) : results.length === 0 ? (
                <EmptyState
                    icon="magnifier"
                    title={t('search_empty_title')}
                    description={t('search_empty_body')}
                />
            ) : (
                <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={{ paddingTop: 16, paddingBottom: 32 }}
                    keyboardShouldPersistTaps="handled">
                    <View
                        style={{
                            backgroundColor: theme.surface,
                            borderTopWidth: StyleSheet.hairlineWidth,
                            borderTopColor: theme.border,
                        }}>
                        {results.map(result => (
                            <Pressable
                                key={`${result.kind}:${result.id}`}
                                accessibilityRole="button"
                                accessibilityLabel={result.title}
                                disabled={opening !== null}
                                onPress={() => void openResult(result)}
                                style={({ pressed }) => ({
                                    backgroundColor: theme.surface,
                                    borderBottomWidth: StyleSheet.hairlineWidth,
                                    borderBottomColor: theme.border,
                                    paddingHorizontal: 16,
                                    paddingVertical: 12,
                                    gap: 2,
                                    opacity: pressed || opening === result.id ? 0.6 : 1,
                                })}>
                                <Text
                                    numberOfLines={1}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 15,
                                        ...contentTextStyle(result.title),
                                    }}>
                                    {result.title}
                                </Text>
                                {result.description.length > 0 ? (
                                    <Text
                                        numberOfLines={2}
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 13,
                                            ...contentTextStyle(result.description),
                                        }}>
                                        {result.description}
                                    </Text>
                                ) : null}
                                <View style={{ flexDirection: 'row', gap: 8 }}>
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(500, locale),
                                            fontSize: 12,
                                        }}>
                                        {t(searchKindLabelKey(result))}
                                    </Text>
                                    <Text
                                        numberOfLines={1}
                                        style={{
                                            flexShrink: 1,
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 12,
                                            ...contentTextStyle(result.projectName),
                                        }}>
                                        {result.projectName}
                                    </Text>
                                </View>
                            </Pressable>
                        ))}
                    </View>
                </ScrollView>
            )}
        </SafeAreaView>
    )
}
