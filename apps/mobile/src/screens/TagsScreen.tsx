import { useState } from 'react'
import { FlatList, Pressable, RefreshControl, Text, View } from 'react-native'

import { SolarIcon } from '../components/Icon'
import { Page } from '../components/PageState'
import { ActionButton } from '../components/primitives/ActionButton'
import { BottomSheet } from '../components/primitives/BottomSheet'
import { SettingsRow } from '../components/primitives/SettingsRow'
import { TextField } from '../components/primitives/TextField'
import { showToast } from '../components/Toast'
import { EmptyState, ErrorBanner } from '../components/ui'
import { isAuthenticationError, isUnanswered, listProjectTags, MobileApiError } from '../lib/api'
import { createTag, renameTag, setTagArchived } from '../lib/project-care'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

type Opened =
    | { readonly kind: 'new' }
    | {
          readonly kind: 'tag' | 'rename'
          readonly id: string
          readonly name: string
          readonly archived: boolean
      }

/** The words the project sorts its posts with. */
export function TagsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, client, projectId, expireSession } = useApp()
    const [opened, setOpened] = useState<Opened | null>(null)
    const [name, setName] = useState('')
    const [busy, setBusy] = useState(false)
    const [error, setError] = useState<string | null>(null)
    const query = useCachedQuery(
        projectId === null ? null : queryKeys.projectTags(projectId),
        async signal =>
            client === null || projectId === null ? [] : listProjectTags(client, projectId, signal)
    )

    async function change(work: () => Promise<void>, done: string) {
        if (projectId === null || busy) return
        setBusy(true)
        setError(null)
        try {
            await work()
            invalidateProjectQueries(projectId)
            setOpened(null)
            showToast(done)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else if (isUnanswered(caught)) setError(say('project_tags_error_network'))
            else if (caught instanceof MobileApiError && caught.status === 409)
                setError(say('project_tags_error_duplicate'))
            else setError(say('project_tags_action_failed'))
        } finally {
            setBusy(false)
        }
    }

    function open(next: Opened) {
        setError(null)
        setName(next.kind === 'new' ? '' : next.name)
        setOpened(next)
    }

    function save() {
        if (client === null || projectId === null || opened === null) return
        const typed = name.trim()
        void change(
            () =>
                opened.kind === 'new'
                    ? createTag(client, projectId, typed)
                    : renameTag(client, projectId, opened.id, typed),
            say('automations_updated_message')
        )
    }

    function archive(tag: Extract<Opened, { id: string }>) {
        if (client === null || projectId === null) return
        void change(
            () => setTagArchived(client, projectId, tag.id, !tag.archived),
            tag.archived ? say('project_tags_restore_done') : say('project_tags_archive_done')
        )
    }

    const naming = opened?.kind === 'new' || opened?.kind === 'rename'
    return (
        <>
            <Page
                title={say('project_tags_title')}
                onClose={onClose}
                query={query}
                action={{
                    icon: 'plus',
                    label: say('project_tags_create'),
                    onPress: () => open({ kind: 'new' }),
                }}>
                {tags => (
                    <FlatList
                        data={activeFirst(tags)}
                        keyExtractor={tag => tag.id}
                        contentContainerStyle={{ paddingBottom: 48 }}
                        refreshControl={
                            <RefreshControl
                                refreshing={query.isRefreshing}
                                onRefresh={() => void query.refresh()}
                                tintColor={theme.action}
                            />
                        }
                        ListEmptyComponent={
                            <EmptyState
                                icon="tag"
                                title={say('project_tags_empty_title')}
                                description={say('project_tags_empty_description')}
                            />
                        }
                        renderItem={({ item: tag }) => {
                            const archived = tag.archivedAt !== null
                            const posts = (tag as { readonly postCount?: number }).postCount ?? 0
                            return (
                                <Pressable
                                    accessibilityRole="button"
                                    onPress={() =>
                                        open({ kind: 'tag', id: tag.id, name: tag.name, archived })
                                    }
                                    style={({ pressed }) => ({
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 56,
                                        paddingHorizontal: 20,
                                        backgroundColor: pressed ? theme.recessed : 'transparent',
                                        opacity: archived ? 0.55 : 1,
                                    })}>
                                    <Text
                                        numberOfLines={1}
                                        style={{
                                            flex: 1,
                                            color: theme.ink,
                                            fontFamily: fontFor(500, locale),
                                            fontSize: 15,
                                            ...contentTextStyle(tag.name),
                                        }}>
                                        {tag.name}
                                    </Text>
                                    <Text
                                        style={{
                                            color: theme.muted,
                                            fontFamily: fontFor(400, locale),
                                            fontSize: 13,
                                        }}>
                                        {archived
                                            ? say('project_tags_archived')
                                            : say('project_tags_post_count', { count: posts })}
                                    </Text>
                                </Pressable>
                            )
                        }}
                    />
                )}
            </Page>
            <BottomSheet
                visible={opened !== null}
                onClose={() => setOpened(null)}
                canDismiss={() => !busy}
                title={
                    opened?.kind === 'new'
                        ? say('project_tags_create_title')
                        : opened?.kind === 'rename'
                          ? say('project_tags_rename_title')
                          : (opened?.name ?? '')
                }>
                {error === null ? null : <ErrorBanner message={error} />}
                {naming ? (
                    <View style={{ gap: 12 }}>
                        <TextField
                            label={say('project_tags_name')}
                            value={name}
                            onChangeText={setName}
                            placeholder={say('project_tags_name_placeholder')}
                            autoCapitalize="sentences"
                            editable={!busy}
                        />
                        <ActionButton
                            label={say('common_save')}
                            loading={busy}
                            disabled={
                                busy ||
                                name.trim() === '' ||
                                (opened?.kind === 'rename' && name.trim() === opened.name)
                            }
                            onPress={save}
                        />
                    </View>
                ) : opened?.kind === 'tag' ? (
                    <View>
                        <SettingsRow
                            icon={<SolarIcon name="pen" color={theme.muted} size={22} />}
                            label={say('project_tags_rename')}
                            onPress={() => open({ ...opened, kind: 'rename' })}
                        />
                        <SettingsRow
                            icon={
                                <SolarIcon
                                    name={opened.archived ? 'restart' : 'folder'}
                                    color={theme.muted}
                                    size={22}
                                />
                            }
                            label={opened.archived ? t('trash_restore') : say('channel_archive')}
                            showChevron={false}
                            onPress={() => archive(opened)}
                        />
                    </View>
                ) : null}
            </BottomSheet>
        </>
    )
}

/** Archived tags wait at the end. */
function activeFirst<T extends { readonly archivedAt: number | null; readonly name: string }>(
    tags: readonly T[]
): readonly T[] {
    return [...tags].sort(
        (one, other) =>
            Number(one.archivedAt !== null) - Number(other.archivedAt !== null) ||
            one.name.localeCompare(other.name)
    )
}
