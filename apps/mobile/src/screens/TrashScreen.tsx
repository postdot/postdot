import { useCallback, useEffect, useState } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'
import { SafeAreaView } from 'react-native-safe-area-context'

import { MediaTrash } from '../components/media-trash'
import { ScreenHeader } from '../components/ScreenHeader'
import { ErrorBanner, LoadingRow, Segmented } from '../components/ui'
import {
    isInsufficientApiKeyError,
    getProjectPostPolicy,
    isAuthenticationError,
    listTrashedPosts,
    purgePost,
    restorePost,
} from '../lib/api'
import { askBefore } from '../lib/ask'
import { formatDateTime } from '../lib/dates'
import { formatList } from '../lib/list-format'
import { invalidateProjectQueries, queryCache, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor, RADIUS } from '../lib/theme'
import {
    canRestoreTrashedPost,
    fillTrashTemplate,
    trashedPostTitle,
    type ProjectPostPolicy,
    type TrashedPost,
} from '../lib/trash'
import { useCachedQuery } from '../lib/use-query'

interface TrashData {
    readonly posts: readonly TrashedPost[]
    readonly permissions: ProjectPostPolicy['permissions']
}

/**
 * The project trash: deleted posts with who deleted them and when they go
 * permanently. Restore brings a post back as it was; deleting permanently
 * is owner-only on the server and confirmed in a sheet, mirroring Studio.
 */
export function TrashScreen({ onClose }: { readonly onClose: () => void }) {
    const { t, say, theme, client, projectId, projectTimeZone, locale, expireSession } = useApp()
    const [kind, setKind] = useState<'posts' | 'media'>('posts')
    const [busyId, setBusyId] = useState<string | null>(null)
    const [actionFailed, setActionFailed] = useState<'failed' | 'capability' | null>(null)

    const load = useCallback(
        async (signal: AbortSignal) => {
            if (client === null || projectId === null) return null
            const [trash, policy] = await Promise.all([
                listTrashedPosts(client, projectId, signal),
                getProjectPostPolicy(client, projectId, signal),
            ])
            return { posts: trash.posts, permissions: policy.permissions } satisfies TrashData
        },
        [client, projectId]
    )
    const query = useCachedQuery(projectId === null ? null : queryKeys.trash(projectId), load)
    const data = query.data ?? null

    useEffect(() => {
        if (isAuthenticationError(query.error)) void expireSession()
    }, [query.error, expireSession])

    async function act(post: TrashedPost, action: 'restore' | 'purge') {
        if (client === null || projectId === null || busyId !== null) return
        setBusyId(post.id)
        setActionFailed(null)
        try {
            if (action === 'restore') await restorePost(client, projectId, post.id)
            else await purgePost(client, projectId, post.id)
            if (projectId !== null) {
                queryCache.invalidate(queryKeys.trash(projectId))
                invalidateProjectQueries(projectId)
            }
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else setActionFailed(isInsufficientApiKeyError(caught) ? 'capability' : 'failed')
        } finally {
            setBusyId(null)
        }
    }

    const untitled = t('trash_untitled')

    return (
        <SafeAreaView
            style={{ flex: 1, backgroundColor: theme.background }}
            edges={['top', 'bottom', 'left', 'right']}>
            <ScreenHeader title={t('trash_title')} onBack={onClose} />
            <View style={{ paddingHorizontal: 20, paddingBottom: 12 }}>
                <Segmented
                    label={t('trash_title')}
                    value={kind}
                    onChange={setKind}
                    options={[
                        { value: 'posts', label: say('performance_posts') },
                        { value: 'media', label: t('media_title') },
                    ]}
                />
            </View>

            {actionFailed !== null && kind === 'posts' ? (
                <View style={{ paddingHorizontal: 20, paddingBottom: 12 }}>
                    <ErrorBanner
                        message={t(
                            actionFailed === 'capability'
                                ? 'trash_missing_capability'
                                : 'pub_action_failed'
                        )}
                    />
                </View>
            ) : null}

            {kind === 'media' ? (
                <MediaTrash />
            ) : data === null ? (
                <View style={{ padding: 20 }}>
                    {query.isLoading || query.error === null ? (
                        <LoadingRow label={t('common_loading')} />
                    ) : (
                        <ErrorBanner
                            message={t('trash_load_failed')}
                            onRetry={() => void query.refresh()}
                        />
                    )}
                </View>
            ) : data.posts.length === 0 ? (
                <View style={{ padding: 20, gap: 6 }}>
                    <Text
                        style={{
                            color: theme.ink,
                            fontFamily: fontFor(600, locale),
                            fontSize: 16,
                            ...contentTextStyle(t('trash_empty_title')),
                        }}>
                        {t('trash_empty_title')}
                    </Text>
                    <Text
                        style={{
                            color: theme.muted,
                            fontFamily: fontFor(400, locale),
                            fontSize: 14,
                            lineHeight: 20,
                            ...contentTextStyle(t('trash_empty_body')),
                        }}>
                        {t('trash_empty_body')}
                    </Text>
                </View>
            ) : (
                <ScrollView
                    style={{ flex: 1 }}
                    contentInsetAdjustmentBehavior="automatic"
                    contentContainerStyle={{ padding: 20, gap: 12, paddingBottom: 40 }}>
                    {data.posts.map(post => {
                        const channelNames = [
                            ...new Set(post.publications.map(item => item.channelName)),
                        ]
                        const deletedLine =
                            post.deletedBy !== null
                                ? fillTrashTemplate(t('trash_deleted_by'), {
                                      name: post.deletedBy.displayName,
                                      date: formatDateTime(locale, post.deletedAt, projectTimeZone),
                                  })
                                : fillTrashTemplate(t('trash_deleted_at'), {
                                      date: formatDateTime(locale, post.deletedAt, projectTimeZone),
                                  })
                        const busy = busyId === post.id
                        return (
                            <View
                                key={post.id}
                                style={{
                                    backgroundColor: theme.surface,
                                    borderRadius: RADIUS,
                                    padding: 14,
                                    gap: 8,
                                }}>
                                <Text
                                    numberOfLines={2}
                                    style={{
                                        color: theme.ink,
                                        fontFamily: fontFor(500, locale),
                                        fontSize: 15,
                                        ...contentTextStyle(trashedPostTitle(post, untitled)),
                                    }}>
                                    {trashedPostTitle(post, untitled)}
                                </Text>
                                {channelNames.length > 0 ? (
                                    <Text
                                        numberOfLines={1}
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 13,
                                            ...contentTextStyle(formatList(locale, channelNames)),
                                        }}>
                                        {formatList(locale, channelNames)}
                                    </Text>
                                ) : null}
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        ...contentTextStyle(deletedLine),
                                    }}>
                                    {deletedLine}
                                </Text>
                                <Text
                                    style={{
                                        color: theme.muted,
                                        fontFamily: fontFor(400, locale),
                                        fontSize: 13,
                                        ...contentTextStyle(
                                            fillTrashTemplate(t('trash_purge_at'), {
                                                date: formatDateTime(
                                                    locale,
                                                    post.purgeAt,
                                                    projectTimeZone
                                                ),
                                            })
                                        ),
                                    }}>
                                    {fillTrashTemplate(t('trash_purge_at'), {
                                        date: formatDateTime(locale, post.purgeAt, projectTimeZone),
                                    })}
                                </Text>
                                <View style={{ flexDirection: 'row', gap: 8 }}>
                                    {canRestoreTrashedPost(post, data.permissions) ? (
                                        <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={t('trash_restore')}
                                            disabled={busy}
                                            onPress={() => void act(post, 'restore')}
                                            style={({ pressed }) => ({
                                                minHeight: 44,
                                                justifyContent: 'center',
                                                paddingHorizontal: 14,
                                                backgroundColor: theme.recessed,
                                                borderRadius: RADIUS,
                                                opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                                            })}>
                                            <Text
                                                style={{
                                                    color: theme.ink,
                                                    fontFamily: fontFor(500, locale),
                                                    fontSize: 15,
                                                }}>
                                                {t('trash_restore')}
                                            </Text>
                                        </Pressable>
                                    ) : null}
                                    {data.permissions.canPurgePosts ? (
                                        <Pressable
                                            accessibilityRole="button"
                                            accessibilityLabel={t('trash_purge')}
                                            disabled={busy}
                                            onPress={() =>
                                                askBefore(
                                                    {
                                                        title: t('trash_purge_title'),
                                                        detail: t('trash_purge_body'),
                                                        yes: t('trash_purge'),
                                                        no: t('common_cancel'),
                                                    },
                                                    () => void act(post, 'purge')
                                                )
                                            }
                                            style={({ pressed }) => ({
                                                minHeight: 44,
                                                justifyContent: 'center',
                                                paddingHorizontal: 14,
                                                borderRadius: RADIUS,
                                                opacity: busy ? 0.45 : pressed ? 0.75 : 1,
                                            })}>
                                            <Text
                                                style={{
                                                    color: theme.danger,
                                                    fontFamily: fontFor(500, locale),
                                                    fontSize: 15,
                                                }}>
                                                {t('trash_purge')}
                                            </Text>
                                        </Pressable>
                                    ) : null}
                                </View>
                            </View>
                        )
                    })}
                </ScrollView>
            )}
        </SafeAreaView>
    )
}
