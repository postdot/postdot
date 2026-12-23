import { Image } from 'expo-image'
import { useCallback, useEffect, useMemo, useState } from 'react'
import { FlatList, Pressable, RefreshControl, Text, View, useWindowDimensions } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { SolarIcon } from '../components/Icon'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { ErrorBanner, LoadingRow } from '../components/ui'
import {
    isAuthenticationError,
    isTimeoutError,
    listMediaPage,
    mediaContentSource,
    mediaThumbnailSource,
    type MediaReference,
} from '../lib/api'
import { formatLocaleNumber } from '../lib/dates'
import { editImage } from '../lib/image-editing'
import {
    appendLibraryPage,
    canAttachLibraryItem,
    isLibraryImage,
    libraryMediaItem,
    removeLibraryAttachment,
    type LibraryAttachment,
    type LibraryMediaItem,
} from '../lib/media-library'
import { queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

const PAGE_LIMIT = 60

interface MediaLibraryPage {
    readonly items: readonly LibraryMediaItem[]
    readonly nextCursor: string | null
}

function toPage(
    references: readonly MediaReference[],
    nextCursor: string | null
): MediaLibraryPage {
    return { items: references.map(libraryMediaItem), nextCursor }
}

/**
 * The project media library through the shared cache: the browse screen
 * and the Compose picker read the same first page, and Load more merges
 * cursor pages without repeating an asset.
 */
function useMediaLibrary() {
    const { client, projectId, expireSession } = useApp()
    const loadFirst = useCallback(
        async (signal: AbortSignal): Promise<MediaLibraryPage> => {
            if (client === null || projectId === null) return { items: [], nextCursor: null }
            const page = await listMediaPage(client, projectId, { limit: PAGE_LIMIT, signal })
            return toPage(page.media, page.nextCursor)
        },
        [client, projectId]
    )
    const library = useCachedQuery(
        projectId === null ? null : queryKeys.media(projectId),
        loadFirst
    )
    const [loadingMore, setLoadingMore] = useState(false)
    const [loadMoreFailed, setLoadMoreFailed] = useState(false)

    useEffect(() => {
        if (isAuthenticationError(library.error)) void expireSession()
    }, [library.error, expireSession])

    const loadMore = useCallback(async () => {
        if (client === null || projectId === null) return
        const current = library.data
        if (current === undefined || current.nextCursor === null) return
        setLoadingMore(true)
        setLoadMoreFailed(false)
        try {
            const next = await listMediaPage(client, projectId, {
                limit: PAGE_LIMIT,
                cursor: current.nextCursor,
            })
            if (queryCache.peek<MediaLibraryPage>(queryKeys.media(projectId)) !== current) return
            library.mutate({
                items: appendLibraryPage(current.items, next.media),
                nextCursor: next.nextCursor,
            })
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setLoadMoreFailed(true)
        } finally {
            setLoadingMore(false)
        }
    }, [client, projectId, library, expireSession])

    return { library, loadMore, loadingMore, loadMoreFailed }
}

function MediaCell({
    item,
    selected,
    selectable,
    onPress,
}: {
    readonly item: LibraryMediaItem
    readonly selected: boolean
    readonly selectable: boolean
    readonly onPress: (item: LibraryMediaItem) => void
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
            style={({ pressed }) => ({
                width: cellSize,
                height: cellSize,
                padding: 3,
                opacity: disabled ? 0.45 : pressed ? 0.75 : 1,
            })}>
            <View
                style={{
                    flex: 1,
                    borderRadius: RADIUS_SM,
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
                            borderRadius: 2,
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
                            borderRadius: RADIUS_SM,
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
}: {
    readonly onRetry: () => void
    readonly error: unknown
}) {
    const { t, theme, locale } = useApp()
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
                {t('media_empty_title')}
            </Text>
            <Text
                style={{
                    color: theme.muted,
                    fontFamily: fontFor(400, locale),
                    fontSize: 14,
                    textAlign: 'center',
                }}>
                {t('media_library_empty_body')}
            </Text>
        </View>
    )
}

/**
 * The project media library as a three-column grid. Tapping an asset opens
 * its detail: the image itself, its size on screen, dimensions and any
 * accessibility text stored with it.
 */
export function MediaScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, rtl, connection, projectId } = useApp()
    const { library, loadMore, loadingMore, loadMoreFailed } = useMediaLibrary()
    const [selected, setSelected] = useState<LibraryMediaItem | null>(null)
    const items = library.data?.items ?? null
    const nextCursor = library.data?.nextCursor ?? null

    const detailSource =
        selected !== null && connection !== null && projectId !== null && isLibraryImage(selected)
            ? mediaContentSource(
                  connection.serverUrl,
                  connection.credentials,
                  projectId,
                  selected.assetId
              )
            : null

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <View
                style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    gap: 4,
                    paddingHorizontal: 8,
                    paddingVertical: 6,
                    borderBottomWidth: 1,
                    borderBottomColor: theme.border,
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
                        fontSize: 22,
                    }}>
                    {t('media_title')}
                </Text>
            </View>

            {items === null ? (
                <View style={{ paddingHorizontal: 16, paddingTop: 24 }}>
                    {library.isLoading || library.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <LibraryStates
                            error={library.error}
                            onRetry={() => void library.refresh()}
                        />
                    )}
                </View>
            ) : items.length === 0 ? (
                <LibraryStates error={library.error} onRetry={() => void library.refresh()} />
            ) : (
                <FlatList
                    key={locale}
                    data={items}
                    keyExtractor={(item: LibraryMediaItem) => item.assetId}
                    numColumns={3}
                    contentContainerStyle={{ padding: 13, paddingBottom: 24 }}
                    renderItem={({ item }) => (
                        <MediaCell
                            item={item}
                            selected={false}
                            selectable={false}
                            onPress={setSelected}
                        />
                    )}
                    ListFooterComponent={
                        nextCursor !== null || loadMoreFailed ? (
                            <View style={{ paddingTop: 16, gap: 12 }}>
                                {loadMoreFailed ? (
                                    <ErrorBanner
                                        message={t('media_load_failed')}
                                        onRetry={() => void loadMore()}
                                    />
                                ) : null}
                                {nextCursor !== null ? (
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

            {selected !== null ? (
                <BottomSheet visible onClose={() => setSelected(null)} title={selected.fileName}>
                    <View style={{ gap: 14, paddingBottom: 8 }}>
                        {detailSource !== null ? (
                            <Image
                                source={detailSource}
                                accessibilityLabel={selected.fileName}
                                cachePolicy="memory-disk"
                                contentFit="cover"
                                style={{
                                    width: '100%',
                                    height: 260,
                                    borderRadius: RADIUS_SM,
                                    backgroundColor: theme.recessed,
                                }}
                            />
                        ) : (
                            <View
                                style={{
                                    height: 160,
                                    borderRadius: RADIUS_SM,
                                    backgroundColor: theme.recessed,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                }}>
                                <SolarIcon name="gallery" color={theme.muted} size={40} />
                            </View>
                        )}
                        {isLibraryImage(selected) && canAttachLibraryItem(selected) ? (
                            <ActionButton
                                label={say('media_edit_image')}
                                icon="pen"
                                variant="secondary"
                                onPress={() => {
                                    const { assetId } = selected
                                    setSelected(null)
                                    void editImage({ kind: 'asset', assetId })
                                }}
                            />
                        ) : null}
                        {selected.width !== null && selected.height !== null ? (
                            <Text
                                style={{
                                    color: theme.muted,
                                    fontFamily: fontFor(400, locale),
                                    fontSize: 13,
                                    fontVariant: ['tabular-nums'],
                                }}>
                                {`${formatLocaleNumber(locale, selected.width)} × ${formatLocaleNumber(locale, selected.height)}`}
                            </Text>
                        ) : null}
                        {selected.accessibilityText !== null &&
                        selected.accessibilityText.length > 0 ? (
                            <View style={{ gap: 4 }}>
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(600, locale),
                                        fontSize: 12,
                                    }}>
                                    {t('media_accessibility_text')}
                                </Text>
                                <Text
                                    selectable
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 15,
                                        lineHeight: 21,
                                        ...contentTextStyle(selected.accessibilityText),
                                    }}>
                                    {selected.accessibilityText}
                                </Text>
                            </View>
                        ) : null}
                    </View>
                </BottomSheet>
            ) : null}
        </SafeAreaView>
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
    const { library, loadMore, loadingMore, loadMoreFailed } = useMediaLibrary()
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
                : [...current, { assetId: item.assetId, fileName: item.fileName }]
        )
    }

    return (
        <BottomSheet visible={visible} onClose={onClose} title={t('media_from_library')}>
            <View style={{ gap: 14, paddingBottom: 8 }}>
                {items === null ? (
                    library.isLoading || library.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <LibraryStates
                            error={library.error}
                            onRetry={() => void library.refresh()}
                        />
                    )
                ) : items.length === 0 ? (
                    <LibraryStates error={library.error} onRetry={() => void library.refresh()} />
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
