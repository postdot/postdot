import { useRouter } from 'expo-router'
import { useEffect, useMemo, useRef, useState } from 'react'
import { BackHandler, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import { isAuthenticationError, listPublicationsPage, searchPostdot } from '../lib/api'
import {
    groupSearchResults,
    publicationForPost,
    searchKindLabelKey,
    searchQueryReady,
    searchResultProjectId,
    searchStateLabelKey,
    type SearchPublicationInfo,
    type SearchPostGroup,
    type SearchResultItem,
} from '../lib/search'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { ChannelAvatar } from './brand/ChannelAvatar'
import { SolarIcon } from './Icon'
import { EmptyState, ErrorBanner, LoadingRow } from './ui'

const DEBOUNCE_MS = 250

/**
 * Content search across every project the caller can read, the phone face
 * of the Studio palette: posts, publications, channels, media and
 * projects. Publications group under their post (one row per post, with
 * its channel marks and state); a group opens its first publication in
 * the Queue sheet. Channels and projects open their Queue, media opens
 * the library.
 */
export function SearchOverlay({ onClose }: { readonly onClose: () => void }) {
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
    const insets = useSafeAreaInsets()
    const [query, setQuery] = useState('')
    const [results, setResults] = useState<readonly SearchResultItem[] | null>(null)
    const [failed, setFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const [opening, setOpening] = useState<string | null>(null)
    const [publicationIndex, setPublicationIndex] = useState<
        ReadonlyMap<string, SearchPublicationInfo>
    >(new Map())
    const requestRef = useRef(0)

    const ready = searchQueryReady(query)

    useEffect(() => {
        const back = BackHandler.addEventListener('hardwareBackPress', () => {
            onClose()
            return true
        })
        return () => back.remove()
    }, [onClose])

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

    // The search response does not name the post a publication belongs to,
    // so grouping reads the queue page of each involved project once.
    useEffect(() => {
        if (client === null || results === null) {
            setPublicationIndex(new Map())
            return
        }
        const projectIds = [
            ...new Set(
                results
                    .filter(result => result.kind === 'post' || result.kind === 'publication')
                    .map(result => result.projectId)
            ),
        ]
        if (projectIds.length === 0) {
            setPublicationIndex(new Map())
            return
        }
        let live = true
        void (async () => {
            try {
                const pages = await Promise.all(
                    projectIds.map(async id => listPublicationsPage(client, id, { limit: 100 }))
                )
                if (!live) return
                const index = new Map<string, SearchPublicationInfo>()
                for (const page of pages) {
                    for (const publication of page.publications) {
                        index.set(publication.id, {
                            postId: publication.postId,
                            state: publication.state,
                            channelName: publication.channelName,
                            channelProfileId: publication.channelProfileId,
                        })
                    }
                }
                setPublicationIndex(index)
            } catch (caught) {
                if (live && isAuthenticationError(caught)) void expireSession()
                // Ungrouped rows still render; the index only joins them.
            }
        })()
        return () => {
            live = false
        }
    }, [client, results, expireSession])

    const grouped = useMemo(
        () => groupSearchResults(results ?? [], publicationIndex),
        [results, publicationIndex]
    )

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
                router.dismissTo('/planning')
                return
            }
            if (result.kind === 'post') {
                const page = await listPublicationsPage(client, targetProjectId, {
                    includeSummary: false,
                    limit: 100,
                    postId: result.id,
                })
                const publicationId = publicationForPost(page.publications, result.id)
                if (publicationId !== null) {
                    openPublication(targetProjectId, publicationId)
                    router.dismissTo('/planning')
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
            onClose()
        }
    }

    async function openGroup(group: SearchPostGroup) {
        if (opening !== null) return
        const first = group.channels[0]
        if (first !== undefined) {
            setOpening(first.publicationId)
            try {
                openPublication(group.projectId, first.publicationId)
                router.dismissTo('/planning')
            } finally {
                setOpening(null)
                onClose()
            }
            return
        }
        if (group.postId !== null) {
            await openResult({
                kind: 'post',
                id: group.postId,
                projectId: group.projectId,
                projectName: group.projectName,
                title: group.title,
                description: group.excerpt,
            })
            return
        }
        if (group.projectId !== projectId) await setProjectId(group.projectId)
        router.replace('/(tabs)')
    }

    function sectionHeader(label: string) {
        return (
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(600, locale),
                    fontSize: 13,
                    paddingHorizontal: 16,
                    paddingTop: 20,
                    paddingBottom: 8,
                }}>
                {label}
            </Text>
        )
    }

    function resultRow(result: SearchResultItem) {
        return (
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
        )
    }

    return (
        <Animated.View
            entering={FadeIn.duration(140)}
            exiting={FadeOut.duration(120)}
            accessibilityViewIsModal
            style={{ position: 'absolute', top: 0, bottom: 0, start: 0, end: 0 }}>
            {/* The page stays where it was: nothing typed yet, it is only dimmed. */}
            <Pressable
                accessibilityRole="button"
                accessibilityLabel={t('common_close')}
                onPress={onClose}
                style={{
                    position: 'absolute',
                    top: 0,
                    bottom: 0,
                    start: 0,
                    end: 0,
                    backgroundColor: ready ? theme.background : 'rgba(0, 0, 0, 0.35)',
                }}
            />
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 8,
                    minHeight: 52,
                    paddingTop: insets.top,
                    paddingHorizontal: 12,
                    backgroundColor: theme.background,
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
                        flex: 1,
                        color: theme.ink,
                        minHeight: 52,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        ...contentTextStyle(query.length > 0 ? query : t('search_placeholder')),
                    }}
                />
            </View>

            {!ready ? null : failed ? (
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
                    contentContainerStyle={{ paddingBottom: 32 }}
                    keyboardShouldPersistTaps="handled">
                    {grouped.posts.length > 0 ? (
                        <>
                            {sectionHeader(t('search_section_posts'))}
                            <View
                                style={{
                                    backgroundColor: theme.surface,
                                    borderTopWidth: StyleSheet.hairlineWidth,
                                    borderTopColor: theme.border,
                                }}>
                                {grouped.posts.map(group => (
                                    <Pressable
                                        key={group.key}
                                        accessibilityRole="button"
                                        accessibilityLabel={group.title}
                                        disabled={opening !== null}
                                        onPress={() => void openGroup(group)}
                                        style={({ pressed }) => ({
                                            backgroundColor: theme.surface,
                                            borderBottomWidth: StyleSheet.hairlineWidth,
                                            borderBottomColor: theme.border,
                                            paddingHorizontal: 16,
                                            paddingVertical: 12,
                                            gap: 4,
                                            opacity:
                                                pressed ||
                                                opening === group.channels[0]?.publicationId
                                                    ? 0.6
                                                    : 1,
                                        })}>
                                        <Text
                                            numberOfLines={1}
                                            style={{
                                                color: theme.ink,
                                                fontFamily: fontFor(500, locale),
                                                fontSize: 15,
                                                ...contentTextStyle(group.title),
                                            }}>
                                            {group.title}
                                        </Text>
                                        {group.excerpt.length > 0 ? (
                                            <Text
                                                numberOfLines={2}
                                                style={{
                                                    color: theme.muted,
                                                    fontFamily: fontFor(400, locale),
                                                    fontSize: 13,
                                                    ...contentTextStyle(group.excerpt),
                                                }}>
                                                {group.excerpt}
                                            </Text>
                                        ) : null}
                                        <View
                                            style={{
                                                flexDirection: 'row',
                                                alignItems: 'center',
                                                gap: 8,
                                                paddingTop: 2,
                                            }}>
                                            {group.channels.map(channel => (
                                                <ChannelAvatar
                                                    key={channel.publicationId}
                                                    name={channel.channelName}
                                                    profileId={channel.channelProfileId}
                                                    size={22}
                                                    showBadge
                                                    backgroundColor={theme.recessed}
                                                    foregroundColor={theme.ink}
                                                />
                                            ))}
                                            {group.state !== null ? (
                                                <Text
                                                    style={{
                                                        color: theme.muted,
                                                        fontFamily: fontFor(500, locale),
                                                        fontSize: 12,
                                                    }}>
                                                    {t(searchStateLabelKey(group.state))}
                                                </Text>
                                            ) : null}
                                            <Text
                                                numberOfLines={1}
                                                style={{
                                                    flexShrink: 1,
                                                    color: theme.muted,
                                                    fontFamily: fontFor(400, locale),
                                                    fontSize: 12,
                                                    ...contentTextStyle(group.projectName),
                                                }}>
                                                {group.projectName}
                                            </Text>
                                        </View>
                                    </Pressable>
                                ))}
                            </View>
                        </>
                    ) : null}
                    {grouped.channels.length > 0 ? (
                        <>
                            {sectionHeader(t('channels_label'))}
                            <View
                                style={{
                                    backgroundColor: theme.surface,
                                    borderTopWidth: StyleSheet.hairlineWidth,
                                    borderTopColor: theme.border,
                                }}>
                                {grouped.channels.map(resultRow)}
                            </View>
                        </>
                    ) : null}
                    {grouped.media.length > 0 ? (
                        <>
                            {sectionHeader(t('media_label'))}
                            <View
                                style={{
                                    backgroundColor: theme.surface,
                                    borderTopWidth: StyleSheet.hairlineWidth,
                                    borderTopColor: theme.border,
                                }}>
                                {grouped.media.map(resultRow)}
                            </View>
                        </>
                    ) : null}
                    {grouped.projects.length > 0 ? (
                        <>
                            {sectionHeader(t('project_label'))}
                            <View
                                style={{
                                    backgroundColor: theme.surface,
                                    borderTopWidth: StyleSheet.hairlineWidth,
                                    borderTopColor: theme.border,
                                }}>
                                {grouped.projects.map(resultRow)}
                            </View>
                        </>
                    ) : null}
                </ScrollView>
            )}
        </Animated.View>
    )
}
