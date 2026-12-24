import { Image } from 'expo-image'
import { useCallback, useState } from 'react'
import { FlatList, RefreshControl, Text, View } from 'react-native'

import {
    isAuthenticationError,
    listMediaPage,
    MobileApiError,
    mediaThumbnailSource,
    purgeMedia,
    restoreMedia,
    type MediaReference,
} from '../lib/api'
import { formatDay } from '../lib/dates'
import { isLibraryImage, libraryMediaItem } from '../lib/media-library'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS_SM } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'
import { SolarIcon } from './Icon'
import { ActionButton } from './primitives/ActionButton'
import { BottomSheet } from './primitives/BottomSheet'
import { showToast } from './Toast'
import { ConfirmSubject, EmptyState, ErrorBanner, IconButton, LoadingRow } from './ui'

interface Discarded {
    readonly items: readonly MediaReference[]
    readonly restorable: ReadonlySet<string>
    readonly retentionMs: number
    readonly next: string | null
}

/** The files somebody deleted, until the installation forgets them. */
export function MediaTrash() {
    const { say, t, theme, locale, client, connection, projectId, projectTimeZone, expireSession } =
        useApp()
    const [older, setOlder] = useState<Discarded | null>(null)
    const [busyId, setBusyId] = useState<string | null>(null)
    const [doomed, setDoomed] = useState<MediaReference | null>(null)
    const [problem, setProblem] = useState<string | null>(null)
    const read = useCallback(
        async (cursor?: string, signal?: AbortSignal): Promise<Discarded | null> => {
            if (client === null || projectId === null) return null
            const page = await listMediaPage(client, projectId, {
                view: 'trash',
                ...(cursor === undefined ? {} : { cursor }),
                ...(signal === undefined ? {} : { signal }),
            })
            return {
                items: page.media,
                restorable: new Set(page.restorableAssetIds),
                retentionMs: page.retentionMs,
                next: page.nextCursor,
            }
        },
        [client, projectId]
    )
    const query = useCachedQuery(
        projectId === null ? null : queryKeys.mediaTrash(projectId),
        useCallback((signal: AbortSignal) => read(undefined, signal), [read])
    )
    const first = query.data
    if (first === undefined || first === null)
        return (
            <View style={{ padding: 20 }}>
                {query.error === null ? (
                    <LoadingRow label={t('common_loading')} />
                ) : (
                    <ErrorBanner
                        message={t('media_load_failed')}
                        onRetry={() => void query.refresh()}
                    />
                )}
            </View>
        )
    const items = [...first.items, ...(older?.items ?? [])]
    const next = older === null ? first.next : older.next
    const restorable = (id: string) =>
        first.restorable.has(id) || (older?.restorable.has(id) ?? false)

    async function act(assetId: string, work: () => Promise<string>, failure: string) {
        if (projectId === null || busyId !== null) return
        setBusyId(assetId)
        setProblem(null)
        try {
            showToast(await work())
            setDoomed(null)
            setOlder(null)
            invalidateProjectQueries(projectId)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            const code = caught instanceof MobileApiError ? caught.code : ''
            setProblem(
                code === 'media_in_use'
                    ? say('media_trash_delete_permanently_in_use')
                    : code === 'media_backup_in_progress'
                      ? say('media_trash_delete_permanently_backup')
                      : failure
            )
        } finally {
            setBusyId(null)
        }
    }

    async function more() {
        if (next === null) return
        const page = await read(next).catch(() => null)
        if (page !== null)
            setOlder(now => ({
                ...page,
                items: [...(now?.items ?? []), ...page.items],
                restorable: new Set([...(now?.restorable ?? []), ...page.restorable]),
            }))
    }

    return (
        <>
            {problem !== null && doomed === null ? (
                <View style={{ paddingHorizontal: 20, paddingBottom: 12 }}>
                    <ErrorBanner message={problem} />
                </View>
            ) : null}
            <FlatList
                data={items}
                keyExtractor={({ asset }) => asset.id}
                contentContainerStyle={{ paddingHorizontal: 20, paddingBottom: 40 }}
                refreshControl={
                    <RefreshControl
                        refreshing={query.isRefreshing}
                        onRefresh={() => {
                            setOlder(null)
                            void query.refresh()
                        }}
                        tintColor={theme.action}
                    />
                }
                onEndReachedThreshold={0.6}
                onEndReached={() => void more()}
                ListEmptyComponent={
                    <EmptyState icon="trash" title={say('media_trash_empty_title')} />
                }
                renderItem={({ item: reference }) => {
                    const item = libraryMediaItem(reference)
                    const since = reference.asset.deletionRequestedAt
                    return (
                        <View
                            style={{
                                flexDirection: 'row',
                                alignItems: 'center',
                                gap: 12,
                                minHeight: 72,
                            }}>
                            <View
                                style={{
                                    width: 52,
                                    height: 52,
                                    alignItems: 'center',
                                    justifyContent: 'center',
                                    overflow: 'hidden',
                                    borderRadius: RADIUS_SM,
                                    backgroundColor: theme.recessed,
                                }}>
                                {connection !== null &&
                                projectId !== null &&
                                isLibraryImage(item) ? (
                                    <Image
                                        source={mediaThumbnailSource(
                                            connection.serverUrl,
                                            connection.credentials,
                                            projectId,
                                            item.assetId
                                        )}
                                        contentFit="cover"
                                        style={{ width: 52, height: 52 }}
                                    />
                                ) : (
                                    <SolarIcon name="gallery" color={theme.muted} size={22} />
                                )}
                            </View>
                            <View style={{ flex: 1, gap: 2 }}>
                                <Text
                                    numberOfLines={1}
                                    ellipsizeMode="middle"
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 15,
                                        ...contentTextStyle(item.fileName),
                                    }}>
                                    {item.fileName}
                                </Text>
                                {since === null ? null : (
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 13,
                                        }}>
                                        {say('media_trash_expires_at', {
                                            date: formatDay(
                                                locale,
                                                since + first.retentionMs,
                                                projectTimeZone
                                            ),
                                        })}
                                    </Text>
                                )}
                            </View>
                            {restorable(item.assetId) ? (
                                <IconButton
                                    icon="restart"
                                    label={`${say('media_trash_restore')}, ${item.fileName}`}
                                    disabled={busyId !== null}
                                    onPress={() =>
                                        void act(
                                            item.assetId,
                                            async () => {
                                                if (client !== null && projectId !== null)
                                                    await restoreMedia(client, projectId, [
                                                        item.assetId,
                                                    ])
                                                return say('media_trash_restored')
                                            },
                                            say('media_trash_restore_failed')
                                        )
                                    }
                                />
                            ) : null}
                            <IconButton
                                icon="trash"
                                label={`${say('media_trash_delete_permanently')}, ${item.fileName}`}
                                disabled={busyId !== null}
                                onPress={() => {
                                    setProblem(null)
                                    setDoomed(reference)
                                }}
                            />
                        </View>
                    )
                }}
            />
            <BottomSheet
                visible={doomed !== null}
                onClose={() => setDoomed(null)}
                canDismiss={() => busyId === null}>
                {problem === null ? null : <ErrorBanner message={problem} />}
                <ConfirmSubject
                    title={say('media_trash_delete_permanently_title')}
                    detail={say('media_trash_delete_permanently_description')}
                />
                <ActionButton
                    label={say('media_trash_delete_permanently')}
                    variant="destructive"
                    loading={busyId !== null}
                    onPress={() => {
                        if (doomed === null) return
                        const { id } = doomed.asset
                        void act(
                            id,
                            async () =>
                                client !== null &&
                                projectId !== null &&
                                (await purgeMedia(client, projectId, id)) === 'cleanup_pending'
                                    ? say('media_trash_delete_permanently_pending')
                                    : say('media_trash_delete_permanently_success'),
                            say('media_trash_delete_permanently_failed')
                        )
                    }}
                />
            </BottomSheet>
        </>
    )
}
