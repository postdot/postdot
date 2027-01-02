import { requireOptionalNativeModule } from 'expo'
import * as Haptics from 'expo-haptics'
import { Image } from 'expo-image'
import { useRouter } from 'expo-router'
import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
    BackHandler,
    FlatList,
    Linking,
    Pressable,
    RefreshControl,
    Text,
    useWindowDimensions,
    View,
} from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import { DesignsLibrary } from '../components/image-editor/designs'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { ButtonGroup } from '../components/primitives/ButtonGroup'
import { SearchField } from '../components/primitives/SearchField'
import { SubPage } from '../components/primitives/SubPage'
import { ScreenHeader } from '../components/ScreenHeader'
import { showToast } from '../components/Toast'
import { ErrorBanner, IconButton, LoadingRow, Segmented } from '../components/ui'
import {
    deleteMedia,
    fetchUploadPolicy,
    getMediaUsage,
    isAuthenticationError,
    isTimeoutError,
    listMediaPage,
    mediaContentSource,
    mediaThumbnailSource,
    MobileApiError,
    restoreMedia,
    uploadPickedMedia,
    type MediaListPage,
    type PickedMediaFile,
} from '../lib/api'
import { askBefore, askName } from '../lib/ask'
import { formatLocaleNumber } from '../lib/dates'
import { openDesignFile, openingRefusal, pickDesignFile } from '../lib/design-files'
import { isWebAddress } from '../lib/identity'
import { editImage } from '../lib/image-editing'
import { formatList } from '../lib/list-format'
import { appendPickedMedia, mediaPermissionDeniedKey } from '../lib/media-attachments'
import {
    appendLibraryPage,
    canAttachLibraryItem,
    canImportFromGoogleDrive,
    canImportFromUrl,
    followGoogleDriveMediaImport,
    formatFileSize,
    googleDriveProblemText,
    importFromUrl,
    startGoogleDriveMediaImport,
    isLibraryImage,
    libraryMediaItem,
    removeLibraryAttachment,
    uploadRefusal,
    type GoogleDriveImportState,
    type LibraryAttachment,
    type LibraryMediaItem,
} from '../lib/media-library'
import { chooseFromPhone, takeWithCamera, type PhoneMedia } from '../lib/phone-media'
import { queryCache, queryKeys } from '../lib/query-cache'
import { refusalWord } from '../lib/refusals'
import { canShareOut, seedComposer, shareOut } from '../lib/share'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const PAGE_LIMIT = 60

const SEARCH_AFTER_MS = 250

interface MediaLibraryPage {
    readonly items: readonly LibraryMediaItem[]
    readonly nextCursor: string | null
    /** How long the trash keeps a file; zero when deleting is final. */
    readonly retentionMs: number
}

type Family = 'all' | 'image' | 'video'

function toPage(page: MediaListPage): MediaLibraryPage {
    return {
        items: page.media.map(libraryMediaItem),
        nextCursor: page.nextCursor,
        retentionMs: (page as { readonly retentionMs?: number }).retentionMs ?? 0,
    }
}

/**
 * The project media library through the shared cache: the browse screen
 * and the Compose picker read the same pages, and Load more merges cursor
 * pages without repeating an asset.
 */
function useMediaLibrary() {
    const { client, projectId, expireSession } = useApp()
    const [family, setFamily] = useState<Family>('all')
    const [typed, setTyped] = useState('')
    const [search, setSearch] = useState('')
    useEffect(() => {
        const timer = setTimeout(() => setSearch(typed.trim()), SEARCH_AFTER_MS)
        return () => clearTimeout(timer)
    }, [typed])
    const key =
        projectId === null
            ? null
            : family === 'all' && search === ''
              ? queryKeys.media(projectId)
              : `${queryKeys.media(projectId)}:${family}:${search}`
    const loadFirst = useCallback(
        async (signal: AbortSignal): Promise<MediaLibraryPage> => {
            if (client === null || projectId === null)
                return { items: [], nextCursor: null, retentionMs: 0 }
            return toPage(
                await listMediaPage(client, projectId, {
                    limit: PAGE_LIMIT,
                    family,
                    search,
                    signal,
                })
            )
        },
        [client, projectId, family, search]
    )
    const library = useCachedQuery(key, loadFirst)
    const [loadingMore, setLoadingMore] = useState(false)
    const [loadMoreFailed, setLoadMoreFailed] = useState(false)

    useEffect(() => {
        if (isAuthenticationError(library.error)) void expireSession()
    }, [library.error, expireSession])

    const loadMore = useCallback(async () => {
        if (client === null || projectId === null || key === null) return
        const current = library.data
        if (current === undefined || current.nextCursor === null) return
        setLoadingMore(true)
        setLoadMoreFailed(false)
        try {
            const next = await listMediaPage(client, projectId, {
                limit: PAGE_LIMIT,
                cursor: current.nextCursor,
                family,
                search,
            })
            if (queryCache.peek<MediaLibraryPage>(key) !== current) return
            library.mutate({
                ...current,
                items: appendLibraryPage(current.items, next.media),
                nextCursor: next.nextCursor,
            })
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setLoadMoreFailed(true)
        } finally {
            setLoadingMore(false)
        }
    }, [client, projectId, key, family, search, library, expireSession])

    return {
        library,
        loadMore,
        loadingMore,
        loadMoreFailed,
        filter: { family, setFamily, typed, setTyped },
        filtered: family !== 'all' || search !== '',
    }
}

/** Finds a file by its name or its kind. */
function LibraryFilter({
    family,
    setFamily,
    typed,
    setTyped,
}: ReturnType<typeof useMediaLibrary>['filter']) {
    const { say } = useApp()
    const families: readonly (readonly [Family, string])[] = [
        ['all', say('media_filter_all_types')],
        ['image', say('media_filter_images')],
        ['video', say('media_filter_videos')],
    ]
    return (
        <View style={{ gap: 8 }}>
            <SearchField
                label={say('media_search_placeholder')}
                value={typed}
                onChangeText={setTyped}
            />
            <Segmented<Family>
                label={say('media_filter_type')}
                value={family}
                options={families.map(([value, label]) => ({ value, label }))}
                onChange={setFamily}
            />
        </View>
    )
}

function MediaCell({
    item,
    selected,
    selectable,
    onPress,
    onLongPress,
}: {
    readonly item: LibraryMediaItem
    readonly selected: boolean
    readonly selectable: boolean
    readonly onPress: (item: LibraryMediaItem) => void
    readonly onLongPress?: (item: LibraryMediaItem) => void
}) {
    const { t, theme, connection, projectId, locale } = useApp()
    const width = useWindowDimensions().width
    const cellSize = Math.floor((width - 32) / 3)
    const attachable = canAttachLibraryItem(item)
    const disabled = selectable && !attachable
    const thumbnail =
        connection !== null && projectId !== null && isLibraryImage(item)
            ? mediaThumbnailSource(
                  connection.serverUrl,
                  connection.credentials,
                  projectId,
                  item.assetId
              )
            : null
    const isVideo = item.family === 'video'

    return (
        <Pressable
            accessibilityRole="button"
            accessibilityLabel={item.fileName}
            accessibilityState={{ selected, disabled }}
            disabled={disabled}
            onPress={() => onPress(item)}
            {...(onLongPress === undefined
                ? {}
                : {
                      onLongPress: () => {
                          void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium).catch(
                              () => undefined
                          )
                          onLongPress(item)
                      },
                  })}
            style={({ pressed }) => ({
                width: cellSize,
                height: cellSize,
                padding: 3,
                opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
            })}>
            <View
                style={{
                    flex: 1,
                    borderRadius: RADIUS,
                    borderCurve: 'continuous',
                    borderWidth: selected ? 2 : 1,
                    borderColor: selected ? theme.accent : theme.border,
                    backgroundColor: theme.recessed,
                    overflow: 'hidden',
                    alignItems: 'center',
                    justifyContent: 'center',
                }}>
                {thumbnail !== null ? (
                    <Image
                        source={thumbnail}
                        accessibilityLabel={item.fileName}
                        cachePolicy="memory-disk"
                        contentFit="cover"
                        style={{ width: '100%', height: '100%' }}
                    />
                ) : (
                    <SolarIcon name="gallery" color={theme.muted} size={28} />
                )}
                {isVideo ? (
                    <View
                        style={{
                            position: 'absolute',
                            start: 6,
                            bottom: 6,
                            flexDirection: 'row',
                            alignItems: 'center',
                            gap: 4,
                            paddingHorizontal: 7,
                            paddingVertical: 3,
                            borderRadius: RADIUS,
                            backgroundColor: 'rgba(0, 0, 0, 0.65)',
                        }}>
                        <SolarIcon name="gallery" color="#ffffff" size={11} />
                        <Text
                            style={{
                                color: '#ffffff',
                                fontFamily: fontFor(600, locale),
                                fontSize: 10,
                            }}>
                            {t('compose_video_badge')}
                        </Text>
                    </View>
                ) : null}
                {selected ? (
                    <View
                        style={{
                            position: 'absolute',
                            top: 6,
                            start: 6,
                            width: 22,
                            height: 22,
                            borderRadius: RADIUS,
                            backgroundColor: theme.action,
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}>
                        <SolarIcon name="check" color={theme.actionInk} size={13} />
                    </View>
                ) : null}
            </View>
        </Pressable>
    )
}

function LibraryStates({
    onRetry,
    error,
    filtered,
}: {
    readonly onRetry: () => void
    readonly error: unknown
    readonly filtered: boolean
}) {
    const { say, t, theme, locale } = useApp()
    if (error !== null && error !== undefined) {
        return (
            <ErrorBanner
                message={isTimeoutError(error) ? t('request_timeout') : t('media_load_failed')}
                onRetry={onRetry}
            />
        )
    }
    return (
        <View style={{ alignItems: 'center', paddingVertical: 40, paddingHorizontal: 24, gap: 10 }}>
            <SolarIcon name="gallery" color={theme.muted} size={32} />
            <Text
                accessibilityRole="header"
                style={{
                    color: theme.ink,
                    fontFamily: fontFor(600, locale),
                    fontSize: 17,
                    textAlign: 'center',
                }}>
                {filtered ? say('media_no_results') : t('media_empty_title')}
            </Text>
            {filtered ? null : (
                <Text
                    style={{
                        color: theme.muted,
                        fontFamily: fontFor(400, locale),
                        fontSize: 14,
                        textAlign: 'center',
                    }}>
                    {t('media_library_empty_body')}
                </Text>
            )}
        </View>
    )
}

/**
 * The project media library as a three-column grid: find a file, add some
 * from the phone, open one, or choose several to post or delete.
 */
export function MediaScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, client, connection, projectId, expireSession } = useApp()
    const router = useRouter()
    const { library, loadMore, loadingMore, loadMoreFailed, filter, filtered } = useMediaLibrary()
    const [selected, setSelected] = useState<LibraryMediaItem | null>(null)
    const [chosen, setChosen] = useState<readonly LibraryMediaItem[] | null>(null)
    const [place, setPlace] = useState<'files' | 'designs'>('files')
    const [busy, setBusy] = useState(false)
    const [adding, setAdding] = useState<{ readonly at: number; readonly of: number } | null>(null)
    const [problem, setProblem] = useState<{
        readonly text: string
        /** The files still to send, or none when trying again would not help. */
        readonly left: readonly PickedMediaFile[]
        readonly settings?: boolean
    } | null>(null)
    const items = library.data?.items ?? null
    const nextCursor = library.data?.nextCursor ?? null
    const retentionMs = library.data?.retentionMs ?? 0
    const choosing = chosen !== null

    useEffect(() => {
        if (!choosing) return
        const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
            setChosen(null)
            return true
        })
        return () => subscription.remove()
    }, [choosing])

    async function send(files: readonly PickedMediaFile[]) {
        if (client === null || connection === null || projectId === null || adding !== null) return
        setProblem(null)
        let sent = 0
        try {
            for (const file of files) {
                setAdding({ at: sent + 1, of: files.length })
                await uploadPickedMedia(
                    connection.serverUrl,
                    client,
                    connection.credentials,
                    projectId,
                    file
                )
                sent += 1
            }
            showToast(t('media_added_message'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else {
                const refusal = uploadRefusal(caught)
                setProblem({
                    text: t(refusal ?? 'media_upload_failed'),
                    // A file refused for what it is would be refused again.
                    left: files.slice(refusal === null ? sent : sent + 1),
                })
            }
        } finally {
            setAdding(null)
            if (sent > 0) queryCache.invalidate(queryKeys.media(projectId))
        }
    }

    const fromUrl = useCachedQuery(
        client === null || projectId === null
            ? null
            : `${queryKeys.media(projectId)}:imports-from-url`,
        () => canImportFromUrl(client!, projectId!)
    )
    const fromDrive = useCachedQuery(
        client === null || projectId === null
            ? null
            : `${queryKeys.media(projectId)}:imports-from-drive`,
        () => canImportFromGoogleDrive(client!, projectId!)
    )
    const [importingDrive, setImportingDrive] = useState(false)
    const [driveState, setDriveState] = useState<GoogleDriveImportState | null>(null)
    const driveAliveRef = useRef(true)
    useEffect(() => {
        driveAliveRef.current = true
        return () => {
            driveAliveRef.current = false
        }
    }, [])
    const [importing, setImporting] = useState(false)
    async function importUrl(url: string) {
        if (client === null || projectId === null || importing) return
        setImporting(true)
        setProblem(null)
        try {
            await importFromUrl(client, projectId, url)
            showToast(t('media_added_message'))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else {
                const refusal = uploadRefusal(caught)
                setProblem({
                    text: refusal === null ? say(refusalWord(caught)) : t(refusal),
                    left: [],
                })
            }
        } finally {
            setImporting(false)
            queryCache.invalidate(queryKeys.media(projectId))
        }
    }
    const [opening, setOpening] = useState(false)
    async function openFile() {
        if (connection === null || projectId === null || opening) return
        setProblem(null)
        try {
            const file = await pickDesignFile()
            if (file === null) return
            setOpening(true)
            await openDesignFile(connection, projectId, file)
            setPlace('designs')
            showToast(say('image_design_opened_message'))
            queryCache.invalidate(queryKeys.imageDesigns(projectId))
            queryCache.invalidate(queryKeys.media(projectId))
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem({ text: say(openingRefusal(caught)), left: [] })
        } finally {
            setOpening(false)
        }
    }
    async function importFromDrive() {
        if (client === null || projectId === null || importingDrive) return
        setImportingDrive(true)
        setProblem(null)
        setDriveState(null)
        try {
            const started = await startGoogleDriveMediaImport(client, projectId)
            await Linking.openURL(started.authorizationUrl)
            const policy = await fetchUploadPolicy(client, projectId).catch(() => null)
            const limit =
                policy === null || policy.maxFileSize === null
                    ? null
                    : formatFileSize(policy.maxFileSize, locale)
            const settled = await followGoogleDriveMediaImport(
                client,
                projectId,
                started.importId,
                state => setDriveState(state),
                () => driveAliveRef.current
            )
            const failures = settled.files.filter(file => file.status === 'failed')
            if (failures.length > 0) {
                setProblem({
                    text: failures
                        .map(
                            file =>
                                `${file.title ?? file.id}: ${googleDriveProblemText(file.problem, say, limit)}`
                        )
                        .join('\n'),
                    left: [],
                })
            }
            if (settled.files.some(file => file.status === 'ready'))
                showToast(t('media_added_message'))
        } catch (caught) {
            if (caught instanceof Error && caught.message === 'google-drive-import-left') return
            if (isAuthenticationError(caught)) void expireSession()
            else if (caught instanceof MobileApiError && caught.code === 'not_configured')
                setProblem({
                    text: say('channel_platform_setup_missing', { platform: 'Google Drive' }),
                    left: [],
                })
            else if (caught instanceof MobileApiError && caught.code === 'not_found')
                setProblem({ text: say('media_drive_try_again_message'), left: [] })
            else if (caught instanceof Error && caught.message === 'google-drive-import-expired')
                setProblem({ text: say('media_drive_try_again_message'), left: [] })
            else setProblem({ text: t('pub_action_failed'), left: [] })
        } finally {
            setImportingDrive(false)
            setDriveState(null)
            queryCache.invalidate(queryKeys.media(projectId))
        }
    }

    const askForUrl = () =>
        askName(
            {
                title: say('media_url_import_title'),
                detail: say('media_source_url_hint'),
                value: '',
                placeholder: say('media_source_url_placeholder'),
                keyboardType: 'url',
                maxLength: 2048,
                yes: say('media_source_url_import'),
                no: t('common_cancel'),
                validate: typed => (isWebAddress(typed) ? null : say('identity_error_url')),
            },
            url => void importUrl(url)
        )

    async function add(from: () => Promise<PhoneMedia>) {
        const answer = await from()
        if (answer.kind === 'chosen') await send(appendPickedMedia([], answer.assets))
        else if (answer.kind === 'failed') setProblem({ text: t('media_pick_failed'), left: [] })
        else if (answer.kind === 'refused')
            setProblem({
                text:
                    answer.of === 'camera'
                        ? say('media_webcam_permission')
                        : t(mediaPermissionDeniedKey(answer.canAskAgain)),
                left: [],
                settings: !answer.canAskAgain,
            })
    }

    async function remove(targets: readonly LibraryMediaItem[]) {
        if (client === null || projectId === null || busy) return
        setBusy(true)
        try {
            const { deleted, kept } = await deleteMedia(
                client,
                projectId,
                targets.map(({ assetId }) => assetId)
            )
            queryCache.invalidate(queryKeys.media(projectId))
            setSelected(null)
            setChosen(null)
            if (kept.length > 0)
                setProblem({
                    text: `${say('media_bulk_delete_partial_error', { count: kept.length })} ${say('media_delete_used_description')}`,
                    left: [],
                })
            if (deleted.length > 0)
                showToast(
                    say('media_bulk_trash_delete_success', { count: deleted.length }),
                    retentionMs === 0
                        ? undefined
                        : {
                              label: say('common_undo'),
                              run: () =>
                                  void restoreMedia(client, projectId, deleted)
                                      .catch(() => showToast(say('media_trash_restore_failed')))
                                      .finally(() =>
                                          queryCache.invalidate(queryKeys.media(projectId))
                                      ),
                          }
                )
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setProblem({ text: t('pub_action_failed'), left: [] })
        } finally {
            setBusy(false)
        }
    }

    /** Where nothing can be brought back, deleting is asked about first. */
    const askToRemove = (targets: readonly LibraryMediaItem[]) => {
        if (retentionMs > 0) void remove(targets)
        else
            askBefore(
                {
                    title: say('media_bulk_delete_title', { count: targets.length }),
                    detail: say('media_delete_immediate'),
                    yes: say('common_delete'),
                    no: t('common_cancel'),
                },
                () => void remove(targets)
            )
    }

    function post(targets: readonly LibraryMediaItem[]) {
        setSelected(null)
        setChosen(null)
        seedComposer({ library: targets.map(({ assetId, fileName }) => ({ assetId, fileName })) })
        router.push({ pathname: '/compose', params: { shared: String(Date.now()) } })
    }

    function toggle(item: LibraryMediaItem) {
        setProblem(null)
        setChosen(current =>
            (current ?? []).some(({ assetId }) => assetId === item.assetId)
                ? (current ?? []).filter(({ assetId }) => assetId !== item.assetId)
                : [...(current ?? []), item]
        )
    }

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <ScreenHeader
                title={t('media_title')}
                onBack={onClose}
                action={{
                    icon: 'plus',
                    label: say('media_upload'),
                    groups: [
                        [
                            {
                                id: 'phone',
                                icon: 'gallery',
                                label: t('media_add'),
                                onPress: () => void add(chooseFromPhone),
                            },
                            {
                                id: 'camera',
                                icon: 'camera',
                                label: say('media_webcam_title'),
                                onPress: () => void add(takeWithCamera),
                            },
                            ...(fromUrl.data === true
                                ? [
                                      {
                                          id: 'url',
                                          icon: 'link' as const,
                                          label: say('media_url_import_title'),
                                          onPress: askForUrl,
                                      },
                                  ]
                                : []),
                            ...(fromDrive.data === true
                                ? [
                                      {
                                          id: 'google-drive',
                                          icon: 'folder' as const,
                                          label: say('media_source_google_drive_label'),
                                          onPress: () => void importFromDrive(),
                                      },
                                  ]
                                : []),
                        ],
                        [
                            {
                                id: 'blank',
                                icon: 'palette',
                                label: say('media_source_blank_image_label'),
                                onPress: () => void editImage({ kind: 'blank' }),
                            },
                            {
                                id: 'design-file',
                                icon: 'folder',
                                label: say('image_design_open_label'),
                                onPress: () => void openFile(),
                            },
                        ],
                    ],
                }}
            />
            <View style={{ paddingHorizontal: 16, paddingBottom: 12, gap: 12 }}>
                {choosing ? null : (
                    <Segmented<'files' | 'designs'>
                        label={t('media_title')}
                        value={place}
                        onChange={setPlace}
                        options={[
                            { value: 'files', label: say('media_files_tab') },
                            { value: 'designs', label: say('image_designs_title') },
                        ]}
                    />
                )}
                {place === 'files' ? <LibraryFilter {...filter} /> : null}
                {adding === null ? null : (
                    <LoadingRow
                        label={`${t('compose_uploading')} ${formatLocaleNumber(locale, adding.at)}/${formatLocaleNumber(locale, adding.of)}`}
                    />
                )}
                {importing ? <LoadingRow label={say('media_source_url_importing')} /> : null}
                {driveState?.status === 'waiting' ? (
                    <LoadingRow label={say('media_drive_waiting_message')} />
                ) : driveState?.status === 'copying' ? (
                    <LoadingRow label={say('media_drive_copying_label')} />
                ) : null}
                {opening ? <LoadingRow label={t('common_loading')} /> : null}
                {problem === null ? null : (
                    <ErrorBanner
                        message={problem.text}
                        {...(problem.left.length === 0
                            ? {}
                            : { onRetry: () => void send(problem.left) })}
                    />
                )}
                {problem?.settings === true ? (
                    <ActionButton
                        label={t('media_open_settings')}
                        variant="secondary"
                        onPress={() => void Linking.openSettings()}
                    />
                ) : null}
            </View>

            {place === 'designs' ? (
                <DesignsLibrary />
            ) : items === null ? (
                <View style={{ paddingHorizontal: 16, paddingTop: 12 }}>
                    {library.isLoading || library.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <LibraryStates
                            error={library.error}
                            filtered={filtered}
                            onRetry={() => void library.refresh()}
                        />
                    )}
                </View>
            ) : items.length === 0 ? (
                <LibraryStates
                    error={library.error}
                    filtered={filtered}
                    onRetry={() => void library.refresh()}
                />
            ) : (
                <FlatList
                    key={locale}
                    style={{ flex: 1 }}
                    data={items}
                    extraData={chosen}
                    keyExtractor={(item: LibraryMediaItem) => item.assetId}
                    numColumns={3}
                    keyboardShouldPersistTaps="handled"
                    contentContainerStyle={{ paddingHorizontal: 13, paddingBottom: 24 }}
                    renderItem={({ item }) => (
                        <MediaCell
                            item={item}
                            selected={
                                chosen?.some(({ assetId }) => assetId === item.assetId) ?? false
                            }
                            selectable={false}
                            onPress={choosing ? toggle : setSelected}
                            onLongPress={toggle}
                        />
                    )}
                    onEndReachedThreshold={0.6}
                    onEndReached={() => {
                        if (nextCursor !== null && !loadingMore && !loadMoreFailed) void loadMore()
                    }}
                    ListFooterComponent={
                        loadMoreFailed ? (
                            <View style={{ paddingTop: 16 }}>
                                <ErrorBanner
                                    message={t('media_load_failed')}
                                    onRetry={() => void loadMore()}
                                />
                            </View>
                        ) : loadingMore ? (
                            <LoadingRow label={t('common_loading')} />
                        ) : undefined
                    }
                    refreshControl={
                        <RefreshControl
                            refreshing={library.isRefreshing}
                            onRefresh={() => void library.refresh()}
                            tintColor={theme.action}
                        />
                    }
                />
            )}

            {chosen === null ? null : (
                <View
                    accessibilityRole="toolbar"
                    accessibilityLabel={say('media_bulk_actions')}
                    style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        gap: 4,
                        paddingHorizontal: 8,
                        paddingVertical: 6,
                        borderTopWidth: 1,
                        borderTopColor: theme.border,
                        backgroundColor: theme.surface,
                    }}>
                    <IconButton
                        icon="close"
                        label={say('media_bulk_clear_selection')}
                        onPress={() => setChosen(null)}
                    />
                    <Text
                        accessibilityLiveRegion="polite"
                        style={{
                            flex: 1,
                            paddingHorizontal: 8,
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 14,
                        }}>
                        {say('media_bulk_selected', { count: chosen.length })}
                    </Text>
                    <IconButton
                        icon="trash"
                        label={say('common_delete')}
                        disabled={busy || chosen.length === 0}
                        onPress={() => askToRemove(chosen)}
                    />
                    <ActionButton
                        label={say('nav_new_publication')}
                        disabled={
                            busy || chosen.length === 0 || !chosen.every(canAttachLibraryItem)
                        }
                        onPress={() => post(chosen)}
                    />
                </View>
            )}

            {selected === null ? null : (
                <MediaSheet
                    item={selected}
                    busy={busy}
                    onClose={() => setSelected(null)}
                    onPost={() => post([selected])}
                    onRemove={() => askToRemove([selected])}
                />
            )}
        </SafeAreaView>
    )
}

/** An app built before the player was in it shows the file without playing it. */
const playsVideo =
    process.env.EXPO_OS === 'web' || requireOptionalNativeModule('ExpoVideo') !== null
const LibraryVideo = lazy(() => import('../components/media/LibraryVideo'))

/** One file, whole, with what it is, where it serves, and what can be done with it. */
function MediaSheet({
    item,
    busy,
    onClose,
    onPost,
    onRemove,
}: {
    readonly item: LibraryMediaItem
    readonly busy: boolean
    readonly onClose: () => void
    readonly onPost: () => void
    readonly onRemove: () => void
}) {
    const { say, t, theme, locale, client, connection, projectId } = useApp()
    const [sharing, setSharing] = useState(false)
    const [inUse, setInUse] = useState<number | null>(null)
    const [drawnIn, setDrawnIn] = useState<readonly string[]>([])
    const ready = canAttachLibraryItem(item)

    useEffect(() => {
        if (client === null || projectId === null) return
        let live = true
        // Without an answer nothing is said: the server still refuses to delete a used file.
        void getMediaUsage(client, projectId, item.assetId)
            .then(({ active, designs }) => {
                if (!live) return
                setInUse(active.length)
                // A server older than the designs says nothing of them.
                setDrawnIn((designs ?? []).map(({ name }) => name))
            })
            .catch(() => undefined)
        return () => {
            live = false
        }
    }, [client, projectId, item.assetId])

    async function share() {
        if (client === null || connection === null || projectId === null || sharing) return
        setSharing(true)
        try {
            await shareOut({
                client,
                serverUrl: connection.serverUrl,
                credentials: connection.credentials,
                projectId,
                text: '',
                assetIds: [item.assetId],
            })
        } catch {
            showToast(t('pub_action_failed'))
        } finally {
            setSharing(false)
        }
    }

    const facts = [
        item.width === null || item.height === null
            ? null
            : `${formatLocaleNumber(locale, item.width)} × ${formatLocaleNumber(locale, item.height)}`,
        item.byteSize === null ? null : formatFileSize(item.byteSize, locale),
        inUse === null || inUse === 0 ? null : say('media_usage_active', { count: inUse }),
        ...drawnIn,
    ].flatMap(fact => fact ?? [])

    return (
        <SubPage visible onClose={onClose} title={item.fileName}>
            <View style={{ gap: 14 }}>
                {isLibraryImage(item) && connection !== null && projectId !== null ? (
                    <Image
                        source={mediaContentSource(
                            connection.serverUrl,
                            connection.credentials,
                            projectId,
                            item.assetId
                        )}
                        placeholder={mediaThumbnailSource(
                            connection.serverUrl,
                            connection.credentials,
                            projectId,
                            item.assetId
                        )}
                        placeholderContentFit="contain"
                        accessibilityLabel={item.accessibilityText || item.fileName}
                        cachePolicy="memory-disk"
                        contentFit="contain"
                        style={{
                            width: '100%',
                            maxHeight: 420,
                            aspectRatio:
                                item.width === null || item.height === null
                                    ? 4 / 3
                                    : item.width / item.height,
                            alignSelf: 'center',
                            borderRadius: RADIUS,
                        }}
                    />
                ) : item.family === 'video' &&
                  playsVideo &&
                  connection !== null &&
                  projectId !== null ? (
                    <Suspense fallback={<LoadingRow label={t('common_loading')} />}>
                        <LibraryVideo
                            source={mediaContentSource(
                                connection.serverUrl,
                                connection.credentials,
                                projectId,
                                item.assetId
                            )}
                            label={item.accessibilityText || item.fileName}
                            aspectRatio={
                                item.width === null || item.height === null
                                    ? 16 / 9
                                    : item.width / item.height
                            }
                        />
                    </Suspense>
                ) : (
                    <View
                        style={{
                            height: 160,
                            borderRadius: RADIUS,
                            backgroundColor: theme.recessed,
                            alignItems: 'center',
                            justifyContent: 'center',
                        }}>
                        <SolarIcon name="gallery" color={theme.muted} size={40} />
                    </View>
                )}
                {facts.length === 0 ? null : (
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 13,
                            fontVariant: ['tabular-nums'],
                        }}>
                        {formatList(locale, facts)}
                    </Text>
                )}
                {item.accessibilityText === null || item.accessibilityText === '' ? null : (
                    <Text
                        selectable
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(400, locale),
                            fontSize: 15,
                            lineHeight: 21,
                            ...contentTextStyle(item.accessibilityText),
                        }}>
                        {item.accessibilityText}
                    </Text>
                )}
                <ActionButton
                    label={say('nav_new_publication')}
                    icon="pen"
                    disabled={!ready || busy}
                    onPress={onPost}
                />
                <ButtonGroup>
                    {isLibraryImage(item) && ready ? (
                        <ActionButton
                            label={say('media_edit_image')}
                            variant="secondary"
                            disabled={busy}
                            onPress={() => {
                                onClose()
                                void editImage({ kind: 'asset', assetId: item.assetId })
                            }}
                            style={{ flex: 1 }}
                        />
                    ) : null}
                    {canShareOut() && ready ? (
                        <ActionButton
                            label={say('manual_kit_share')}
                            variant="secondary"
                            loading={sharing}
                            disabled={busy || sharing}
                            onPress={() => void share()}
                            style={{ flex: 1 }}
                        />
                    ) : null}
                </ButtonGroup>
                <ActionButton
                    label={say('common_delete')}
                    icon="trash"
                    variant="ghost"
                    loading={busy}
                    disabled={busy}
                    onPress={onRemove}
                />
            </View>
        </SubPage>
    )
}

/**
 * The Compose "From library" picker: the same library grid, tap to attach
 * or detach, Done hands the selection back to the composer. Assets that
 * are not ready cannot be attached and read as dimmed.
 */
export function MediaLibraryPickerSheet({
    visible,
    onClose,
    initialSelection,
    onConfirm,
}: {
    readonly visible: boolean
    readonly onClose: () => void
    readonly initialSelection: readonly LibraryAttachment[]
    readonly onConfirm: (selection: readonly LibraryAttachment[]) => void
}) {
    const { t } = useApp()
    const { library, loadMore, loadingMore, loadMoreFailed, filter, filtered } = useMediaLibrary()
    const [selection, setSelection] = useState<readonly LibraryAttachment[]>(initialSelection)

    useEffect(() => {
        if (visible) setSelection(initialSelection)
    }, [visible, initialSelection])

    const selectedIds = useMemo(
        () => new Set(selection.map(attachment => attachment.assetId)),
        [selection]
    )
    const items = library.data?.items ?? null

    function toggle(item: LibraryMediaItem) {
        setSelection(current =>
            current.some(attachment => attachment.assetId === item.assetId)
                ? removeLibraryAttachment(current, item.assetId)
                : [
                      ...current,
                      {
                          assetId: item.assetId,
                          fileName: item.fileName,
                          ...(item.accessibilityText?.trim()
                              ? { accessibilityText: item.accessibilityText.trim() }
                              : {}),
                      },
                  ]
        )
    }

    return (
        <BottomSheet visible={visible} onClose={onClose} title={t('media_from_library')}>
            <View style={{ gap: 14, paddingBottom: 8 }}>
                <LibraryFilter {...filter} />
                {items === null ? (
                    library.isLoading || library.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <LibraryStates
                            error={library.error}
                            filtered={filtered}
                            onRetry={() => void library.refresh()}
                        />
                    )
                ) : items.length === 0 ? (
                    <LibraryStates
                        error={library.error}
                        filtered={filtered}
                        onRetry={() => void library.refresh()}
                    />
                ) : (
                    <>
                        <View
                            style={{
                                flexDirection: 'row',
                                flexWrap: 'wrap',
                                marginHorizontal: -3,
                            }}>
                            {items.map(item => (
                                <MediaCell
                                    key={item.assetId}
                                    item={item}
                                    selected={selectedIds.has(item.assetId)}
                                    selectable
                                    onPress={toggle}
                                />
                            ))}
                        </View>
                        {library.data?.nextCursor != null || loadMoreFailed ? (
                            <View style={{ gap: 12 }}>
                                {loadMoreFailed ? (
                                    <ErrorBanner
                                        message={t('media_load_failed')}
                                        onRetry={() => void loadMore()}
                                    />
                                ) : null}
                                {library.data?.nextCursor != null ? (
                                    <ActionButton
                                        label={
                                            loadingMore
                                                ? t('common_loading')
                                                : t('common_load_more')
                                        }
                                        variant="secondary"
                                        loading={loadingMore}
                                        disabled={loadingMore}
                                        onPress={() => void loadMore()}
                                    />
                                ) : null}
                            </View>
                        ) : null}
                    </>
                )}
                <View style={{ flexDirection: 'row', gap: 10 }}>
                    <ActionButton
                        label={t('picker_done')}
                        onPress={() => {
                            onConfirm(selection)
                            onClose()
                        }}
                        style={{ flex: 1 }}
                    />
                    <ActionButton label={t('common_cancel')} variant="ghost" onPress={onClose} />
                </View>
            </View>
        </BottomSheet>
    )
}
