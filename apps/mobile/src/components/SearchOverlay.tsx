import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { BackHandler, Pressable, ScrollView, Text, TextInput, View } from 'react-native'
import Animated, { FadeIn, FadeOut } from 'react-native-reanimated'
import { useSafeAreaInsets } from 'react-native-safe-area-context'

import {
    channelImageSource,
    isAuthenticationError,
    listChannels,
    listPublicationsPage,
    mediaThumbnailSource,
    readInstallationAccess,
    searchPeople,
    searchPostdot,
} from '../lib/api'
import { yourBotsLabel } from '../lib/bots'
import { appearanceLabelKey, appearanceValues, languageOptions } from '../lib/pickers'
import { readSources } from '../lib/project-sources'
import { queryKeys } from '../lib/query-cache'
import {
    groupSearchResults,
    publicationForPost,
    searchQueryReady,
    searchResultProjectId,
    searchScopes,
    searchStateLabelKey,
    type SearchPublicationInfo,
    type SearchPerson,
    type SearchPostGroup,
    type SearchResultItem,
    type SearchScope,
} from '../lib/search'
import { findPlaces, type PlaceResult } from '../lib/settings-search'
import { useApp } from '../lib/state'
import { studioKey, studioMessage, type StudioMessageKey } from '../lib/studio-messages'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { BotFace } from './bots/BotFace'
import { openBot } from './bots/open-bot'
import { useBots } from './bots/use-bots'
import { ChannelAvatar } from './brand/ChannelAvatar'
import { ProjectMark } from './brand/ProjectMark'
import { ProviderLogo } from './brand/ProviderLogo'
import { SolarIcon } from './Icon'
import { GroupedSection } from './primitives/GroupedSection'
import { MenuRow } from './primitives/MenuRow'
import { SegmentedControl } from './primitives/SegmentedControl'
import { EmptyState, ErrorBanner, LoadingRow } from './ui'

const DEBOUNCE_MS = 250
/** Among everything else, the first settings; their own kind lists them all. */
const SETTINGS_IN_ALL = 4

const scopeNames: Record<SearchScope, StudioMessageKey> = {
    all: studioKey('search_scope_all'),
    settings: studioKey('search_scope_settings'),
    post: studioKey('search_posts'),
    channel: studioKey('nav_channels'),
    media: studioKey('nav_media'),
    project: studioKey('search_projects'),
    person: studioKey('access_workspace_title'),
}

/**
 * Studio's search on the phone: posts, channels, media, projects, people, and every page and
 * setting. One kind at a time when asked. A setting with two or three values changes in the list.
 */
export function SearchOverlay({ onClose }: { readonly onClose: () => void }) {
    const {
        t,
        say,
        client,
        connection,
        projects,
        projectId,
        theme,
        locale,
        rtl,
        setProjectId,
        openPublication,
        expireSession,
        themePreference,
        setThemePreference,
        setLocale,
    } = useApp()
    const router = useRouter()
    const insets = useSafeAreaInsets()
    const [query, setQuery] = useState('')
    const [results, setResults] = useState<readonly SearchResultItem[] | null>(null)
    const [people, setPeople] = useState<readonly SearchPerson[]>([])
    const [scope, setScope] = useState<SearchScope>('all')
    const [failed, setFailed] = useState(false)
    const [attempt, setAttempt] = useState(0)
    const [opening, setOpening] = useState<string | null>(null)
    const [publicationIndex, setPublicationIndex] = useState<
        ReadonlyMap<string, SearchPublicationInfo>
    >(new Map())
    const requestRef = useRef(0)

    // Settings are in the phone: one letter is enough, and their kind lists them before any.
    const ready = scope === 'settings' || query.trim().length > 0
    const asksServer = scope !== 'settings' && searchQueryReady(query)
    const access = useCachedQuery(connection === null ? null : queryKeys.access(), signal =>
        readInstallationAccess(connection!, signal)
    )
    const isAdministrator = access.data?.isAdmin === true
    const sources = useCachedQuery(
        connection === null || projectId === null
            ? null
            : `${queryKeys.projectSources(projectId)}:row`,
        signal => readSources(connection!, projectId!, signal)
    )
    const hasSources = sources.data != null
    const places = useMemo(() => {
        if (scope !== 'all' && scope !== 'settings') return []
        if (scope === 'all' && query.trim().length === 0) return []
        const found = findPlaces({ isAdministrator, hasSources }, query, say, key =>
            studioMessage('en', key, {}, String)
        )
        return scope === 'all' ? found.slice(0, SETTINGS_IN_ALL) : found
    }, [scope, query, isAdministrator, hasSources, say])

    useEffect(() => {
        const back = BackHandler.addEventListener('hardwareBackPress', () => {
            onClose()
            return true
        })
        return () => back.remove()
    }, [onClose])

    useEffect(() => {
        if (client === null || !asksServer) {
            setResults(null)
            setPeople([])
            setFailed(false)
            return
        }
        const request = requestRef.current + 1
        requestRef.current = request
        const timer = setTimeout(() => {
            void (async () => {
                try {
                    const [found, met] = await Promise.all([
                        searchPostdot(client, query.trim()),
                        // Not everybody may see who is there: the rest is found all the same.
                        searchPeople(client, query.trim()).catch(() => []),
                    ])
                    if (requestRef.current !== request) return
                    setResults(found)
                    setPeople(met)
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
    }, [client, query, asksServer, attempt, expireSession])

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

    // A result names its channel; its picture comes with the channels of the project.
    const [pictures, setPictures] = useState<ReadonlyMap<string, unknown>>(new Map())
    useEffect(() => {
        const ids = new Set(
            (results ?? []).filter(({ kind }) => kind === 'channel').map(result => result.projectId)
        )
        if (client === null || ids.size === 0) return
        let live = true
        void Promise.all([...ids].map(id => listChannels(client, id).catch(() => []))).then(
            found => {
                if (live) setPictures(new Map(found.flat().map(channel => [channel.id, channel])))
            }
        )
        return () => {
            live = false
        }
    }, [client, results])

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
            if (result.kind === 'channel') {
                if (targetProjectId !== projectId) await setProjectId(targetProjectId)
                router.push('/channels')
                return
            }
            if (result.kind === 'publication') {
                openPublication(targetProjectId, result.id)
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
                    return
                }
                // Not sent anywhere yet: an idea, or a draft without a channel.
                if (targetProjectId !== projectId) await setProjectId(targetProjectId)
                router.push({ pathname: '/compose', params: { postId: result.id } })
                return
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

    function openPlace({ href }: PlaceResult) {
        onClose()
        router.push(href)
    }

    async function openPerson(person: SearchPerson) {
        onClose()
        if (person.scope === 'workspace') {
            router.push({
                pathname: '/workspace-people',
                params: { workspaceId: person.scopeId },
            })
            return
        }
        if (person.scopeId !== projectId) await setProjectId(person.scopeId)
        router.push('/people')
    }

    const place = (result: PlaceResult) => {
        const icon = <SolarIcon name={result.icon} color={theme.muted} size={20} />
        if (result.control === 'appearance')
            return (
                <View key={result.id} style={{ paddingBottom: 12 }}>
                    <ResultRow
                        icon={icon}
                        title={result.title}
                        detail={result.context ?? ''}
                        onPress={() => openPlace(result)}
                    />
                    <View style={{ paddingHorizontal: 16 }}>
                        <SegmentedControl
                            label={result.title}
                            value={themePreference}
                            options={appearanceValues.map(value => ({
                                value,
                                label: t(appearanceLabelKey(value)),
                            }))}
                            onChange={setThemePreference}
                        />
                    </View>
                </View>
            )
        if (result.control === 'language')
            return (
                <MenuRow
                    key={result.id}
                    icon={icon}
                    label={result.title}
                    value={languageOptions.find(({ value }) => value === locale)?.label ?? locale}
                    groups={[
                        languageOptions.map(option => ({
                            id: option.value,
                            label: option.label,
                            selected: option.value === locale,
                            onPress: () => setLocale(option.value),
                        })),
                    ]}
                />
            )
        return (
            <ResultRow
                key={result.id}
                icon={icon}
                title={result.title}
                detail={result.context ?? ''}
                onPress={() => openPlace(result)}
            />
        )
    }

    const channelMark = (result: SearchResultItem) => {
        const channel = pictures.get(result.id) as
            | { readonly profileId?: string; readonly imageUrl?: string | null }
            | undefined
        const image = channel?.imageUrl ?? null
        return (
            <ChannelAvatar
                name={result.title}
                {...(channel?.profileId === undefined ? {} : { profileId: channel.profileId })}
                imageSource={
                    image !== null && connection !== null
                        ? channelImageSource(image, connection.serverUrl, connection.credentials)
                        : null
                }
                size={32}
                showBadge
                backgroundColor={theme.recessed}
                foregroundColor={theme.ink}
            />
        )
    }

    const mediaMark = (result: SearchResultItem) =>
        connection !== null && /^(image|video)\//.test(result.contentType ?? '') ? (
            <Image
                source={mediaThumbnailSource(
                    connection.serverUrl,
                    connection.credentials,
                    result.projectId,
                    result.id
                )}
                contentFit="cover"
                style={{ width: 32, height: 32, borderRadius: RADIUS }}
            />
        ) : (
            <SolarIcon name="gallery" color={theme.muted} size={20} />
        )

    const wants = (kind: SearchScope) => scope === 'all' || scope === kind
    const content = (kind: SearchScope, found: readonly SearchResultItem[]) =>
        !wants(kind) || found.length === 0 ? null : (
            <GroupedSection title={say(scopeNames[kind])}>
                {found.map(result => (
                    <ResultRow
                        key={result.id}
                        icon={
                            kind === 'channel' ? (
                                channelMark(result)
                            ) : kind === 'media' ? (
                                mediaMark(result)
                            ) : (
                                <ProjectMark
                                    project={
                                        projects.find(({ id }) => id === result.id) ?? {
                                            id: result.id,
                                            name: result.title,
                                        }
                                    }
                                    server={connection}
                                    size={32}
                                />
                            )
                        }
                        title={result.title}
                        detail={kind === 'project' ? result.description : result.projectName}
                        disabled={opening !== null}
                        onPress={() => void openResult(result)}
                    />
                ))}
            </GroupedSection>
        )
    const posts = wants('post') ? grouped.posts : []
    const met = wants('person') ? people : []
    const every = useBots().data?.dots ?? []
    const words = query.trim().toLocaleLowerCase(locale)
    const bots =
        scope === 'all' && words !== ''
            ? every.filter(
                  ({ name, purpose }) =>
                      name.toLocaleLowerCase(locale).includes(words) ||
                      (purpose ?? '').toLocaleLowerCase(locale).includes(words)
              )
            : []
    const nothing =
        places.length === 0 &&
        bots.length === 0 &&
        posts.length === 0 &&
        met.length === 0 &&
        (['channel', 'media', 'project'] as const).every(
            kind =>
                !wants(kind) ||
                grouped[kind === 'media' ? 'media' : kind === 'channel' ? 'channels' : 'projects']
                    .length === 0
        )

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
                        borderRadius: RADIUS,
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
                    placeholder={say('search_placeholder')}
                    placeholderTextColor={theme.muted}
                    autoFocus
                    autoCorrect={false}
                    style={{
                        flex: 1,
                        color: theme.ink,
                        minHeight: 44,
                        paddingHorizontal: 12,
                        marginEnd: 4,
                        borderRadius: RADIUS,
                        borderWidth: 1,
                        borderColor: theme.accent,
                        backgroundColor: theme.surface,
                        fontFamily: fontFor(400, locale),
                        fontSize: 16,
                        ...contentTextStyle(query.length > 0 ? query : say('search_placeholder')),
                    }}
                />
            </View>

            <View style={{ backgroundColor: theme.background, paddingVertical: 8 }}>
                <ScrollView
                    horizontal
                    showsHorizontalScrollIndicator={false}
                    keyboardShouldPersistTaps="handled"
                    accessibilityLabel={say('search_scopes')}
                    accessibilityRole="radiogroup"
                    contentContainerStyle={{ paddingHorizontal: 16, gap: 6 }}>
                    {searchScopes.map(kind => {
                        const chosen = kind === scope
                        return (
                            <Pressable
                                key={kind}
                                accessibilityRole="radio"
                                accessibilityLabel={say(scopeNames[kind])}
                                accessibilityState={{ checked: chosen }}
                                onPress={() => setScope(kind)}
                                hitSlop={{ top: 4, bottom: 4 }}
                                style={{
                                    minHeight: 36,
                                    justifyContent: 'center',
                                    paddingHorizontal: 12,
                                    borderRadius: RADIUS,
                                    backgroundColor: chosen ? theme.action : theme.recessed,
                                }}>
                                <Text
                                    style={{
                                        color: chosen ? theme.actionInk : theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 14,
                                    }}>
                                    {say(scopeNames[kind])}
                                </Text>
                            </Pressable>
                        )
                    })}
                </ScrollView>
            </View>

            {!ready ? null : (
                <ScrollView
                    style={{ flex: 1 }}
                    contentContainerStyle={{ padding: 16, paddingBottom: 32, gap: 20 }}
                    keyboardShouldPersistTaps="handled">
                    {bots.length === 0 ? null : (
                        <GroupedSection title={yourBotsLabel(say)}>
                            {bots.map(bot => (
                                <ResultRow
                                    key={bot.id}
                                    icon={<BotFace bot={bot} size={28} />}
                                    title={bot.name}
                                    detail={bot.purpose ?? ''}
                                    onPress={() => {
                                        onClose()
                                        openBot(router, bot)
                                    }}
                                />
                            ))}
                        </GroupedSection>
                    )}
                    {places.length > 0 ? (
                        <GroupedSection title={say('search_scope_settings')}>
                            {places.map(place)}
                        </GroupedSection>
                    ) : null}
                    {!asksServer ? null : failed ? (
                        <ErrorBanner
                            message={t('search_load_failed')}
                            onRetry={() => setAttempt(current => current + 1)}
                        />
                    ) : results === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <>
                            {posts.length === 0 ? null : (
                                <GroupedSection title={t('search_section_posts')}>
                                    {posts.map(group => (
                                        <PostResult
                                            key={group.key}
                                            group={group}
                                            disabled={opening !== null}
                                            onPress={() => void openGroup(group)}
                                        />
                                    ))}
                                </GroupedSection>
                            )}
                            {content('channel', grouped.channels)}
                            {content('media', grouped.media)}
                            {content('project', grouped.projects)}
                            {met.length === 0 ? null : (
                                <GroupedSection title={say(scopeNames.person)}>
                                    {met.map(person => (
                                        <ResultRow
                                            key={`${person.scopeId} ${person.entry} ${person.id}`}
                                            icon={
                                                <ChannelAvatar
                                                    name={person.title}
                                                    size={32}
                                                    backgroundColor={theme.recessed}
                                                    foregroundColor={theme.ink}
                                                />
                                            }
                                            title={person.title}
                                            detail={`${say(person.scope === 'project' ? 'nav_project' : 'nav_workspace')}, ${person.scopeName}`}
                                            onPress={() => void openPerson(person)}
                                        />
                                    ))}
                                </GroupedSection>
                            )}
                        </>
                    )}
                    {nothing &&
                    (scope === 'settings' || (asksServer && results !== null && !failed)) ? (
                        <EmptyState
                            icon="magnifier"
                            title={t('search_empty_title')}
                            description={t('search_empty_body')}
                        />
                    ) : null}
                </ScrollView>
            )}
        </Animated.View>
    )
}

function ResultRow({
    icon,
    title,
    detail,
    disabled = false,
    onPress,
}: {
    readonly icon: ReactNode
    readonly title: string
    readonly detail: string
    readonly disabled?: boolean
    readonly onPress: () => void
}) {
    const { theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={title}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => ({
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                minHeight: 52,
                paddingHorizontal: 16,
                paddingVertical: 8,
                opacity: pressed ? 0.6 : 1,
            })}>
            <View style={{ minWidth: 24, alignItems: 'center' }}>{icon}</View>
            <View style={{ flex: 1, gap: 1 }}>
                <Text
                    numberOfLines={1}
                    style={{
                        color: theme.ink,
                        fontFamily: fontFor(500, locale),
                        fontSize: 15,
                        ...contentTextStyle(title),
                    }}>
                    {title}
                </Text>
                {detail.length === 0 ? null : (
                    <Text
                        numberOfLines={1}
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            ...contentTextStyle(detail),
                        }}>
                        {detail}
                    </Text>
                )}
            </View>
        </Pressable>
    )
}

/** A post once, with the networks it goes to and where it is. */
function PostResult({
    group,
    disabled,
    onPress,
}: {
    readonly group: SearchPostGroup
    readonly disabled: boolean
    readonly onPress: () => void
}) {
    const { t, theme, locale } = useApp()
    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={group.title}
            disabled={disabled}
            onPress={onPress}
            style={({ pressed }) => ({
                paddingHorizontal: 16,
                paddingVertical: 12,
                gap: 4,
                opacity: pressed ? 0.6 : 1,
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
            {group.excerpt.length > 0 && group.excerpt !== group.title ? (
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
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 2 }}>
                {group.channels.map(channel => (
                    <ProviderLogo
                        key={channel.publicationId}
                        profileId={channel.channelProfileId}
                        size={14}
                    />
                ))}
                <Text
                    numberOfLines={1}
                    style={{
                        flexShrink: 1,
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 13,
                    }}>
                    {[
                        ...(group.state === null ? [] : [t(searchStateLabelKey(group.state))]),
                        group.projectName,
                    ].join(', ')}
                </Text>
            </View>
        </Pressable>
    )
}
