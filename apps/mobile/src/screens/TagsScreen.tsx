import { useState } from 'react'
import { FlatList, RefreshControl, Text } from 'react-native'

import { Page } from '../components/PageState'
import { Menu } from '../components/primitives/Menu'
import { showToast } from '../components/Toast'
import { EmptyState } from '../components/ui'
import { isAuthenticationError, isUnanswered, listProjectTags, MobileApiError } from '../lib/api'
import { askName } from '../lib/ask'
import { createTag, renameTag, setTagArchived } from '../lib/project-care'
import { invalidateProjectQueries, queryKeys } from '../lib/query-cache'
import { useApp } from '../lib/state'
import { contentTextStyle } from '../lib/text-direction'
import { fontFor } from '../lib/theme'
import { useCachedQuery } from '../lib/use-query'

/** The words the project sorts its posts with. */
export function TagsScreen({ onClose }: { readonly onClose: () => void }) {
    const { say, t, theme, locale, client, projectId, expireSession } = useApp()
    const [busy, setBusy] = useState(false)
    const query = useCachedQuery(
        projectId === null ? null : queryKeys.projectTags(projectId),
        async signal =>
            client === null || projectId === null ? [] : listProjectTags(client, projectId, signal)
    )

    async function change(work: () => Promise<void>, done: string) {
        if (projectId === null || busy) return
        setBusy(true)
        try {
            await work()
            invalidateProjectQueries(projectId)
            showToast(done)
        } catch (caught) {
            if (isAuthenticationError(caught)) void expireSession()
            else if (isUnanswered(caught)) showToast(say('project_tags_error_network'))
            else if (caught instanceof MobileApiError && caught.status === 409)
                showToast(say('project_tags_error_duplicate'))
            else showToast(say('project_tags_action_failed'))
        } finally {
            setBusy(false)
        }
    }

    const askForName = (title: string, value: string, work: (name: string) => Promise<void>) =>
        askName(
            {
                title,
                value,
                placeholder: say('project_tags_name_placeholder'),
                maxLength: 60,
                yes: say('common_save'),
                no: t('common_cancel'),
            },
            name => {
                if (name !== value)
                    void change(() => work(name), say('automations_updated_message'))
            }
        )

    return (
        <>
            <Page
                title={say('project_tags_title')}
                onClose={onClose}
                query={query}
                action={{
                    icon: 'plus',
                    label: say('project_tags_create'),
                    onPress: () =>
                        askForName(say('project_tags_create_title'), '', name =>
                            createTag(client!, projectId!, name)
                        ),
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
                                <Menu
                                    row
                                    label={tag.name}
                                    disabled={busy}
                                    groups={[
                                        [
                                            {
                                                id: 'rename',
                                                icon: 'pen',
                                                label: say('project_tags_rename'),
                                                onPress: () =>
                                                    askForName(
                                                        say('project_tags_rename_title'),
                                                        tag.name,
                                                        name =>
                                                            renameTag(
                                                                client!,
                                                                projectId!,
                                                                tag.id,
                                                                name
                                                            )
                                                    ),
                                            },
                                            {
                                                id: 'archive',
                                                icon: archived ? 'restart' : 'folder',
                                                label: archived
                                                    ? t('trash_restore')
                                                    : say('channel_archive'),
                                                onPress: () =>
                                                    void change(
                                                        () =>
                                                            setTagArchived(
                                                                client!,
                                                                projectId!,
                                                                tag.id,
                                                                !archived
                                                            ),
                                                        archived
                                                            ? say('project_tags_restore_done')
                                                            : say('project_tags_archive_done')
                                                    ),
                                            },
                                        ],
                                    ]}
                                    style={{
                                        flexDirection: 'row',
                                        alignItems: 'center',
                                        gap: 12,
                                        minHeight: 56,
                                        paddingHorizontal: 20,
                                        opacity: archived ? 0.55 : 1,
                                    }}>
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
                                </Menu>
                            )
                        }}
                    />
                )}
            </Page>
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
