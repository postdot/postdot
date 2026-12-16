import type { ProjectTag } from '@postdot/client'
import { Alert, AlertDescription, AlertTitle } from '@postdot/ui/components/alert'
import { Button } from '@postdot/ui/components/button'
import {
    DropdownMenu,
    DropdownMenuContent,
    DropdownMenuItem,
    DropdownMenuSeparator,
    DropdownMenuTrigger,
} from '@postdot/ui/components/dropdown-menu'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Skeleton, SkeletonRegion } from '@postdot/ui/components/skeleton'
import { toast } from '@postdot/ui/components/toast'
import { AddIcon } from '@solar-icons/react/linear/add'
import { ArchiveIcon } from '@solar-icons/react/linear/archive'
import { MenuDotsVerticalIcon } from '@solar-icons/react/linear/menu-dots-vertical'
import { Pen2Icon } from '@solar-icons/react/linear/pen-2'
import { RestartIcon } from '@solar-icons/react/linear/restart'
import { TagIcon } from '@solar-icons/react/linear/tag'
import { useQueries } from '@tanstack/react-query'
import { useState } from 'react'

import { AccessPageHeader } from '@/components/access-page-header'
import { EmptyState } from '@/components/empty-state'
import { PageColumn } from '@/components/page-column'
import { ProjectTagDialog } from '@/components/project-tag-create-dialog'
import { QueryErrorState } from '@/components/query-error-state'
import { StatusText } from '@/components/status-text'
import { api, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-query-keys'
import {
    formatProjectTagMutationError,
    sortProjectTags,
    useProjectTagCatalog,
    useProjectTagActions,
} from '@/lib/project-tags'
import * as m from '@/paraglide/messages.js'

export function ProjectTagsPage() {
    useLanguage()
    const { project, projectRole } = useProjectDashboard()
    const { onArchiveProjectTag, onCreateProjectTag, onRenameProjectTag, onRestoreProjectTag } =
        useProjectTagActions(project.id)
    const canManage = projectRole === 'owner' || projectRole === 'editor'
    const catalogQuery = useProjectTagCatalog(project.id)
    const [createOpen, setCreateOpen] = useState(false)
    const [renameTag, setRenameTag] = useState<ProjectTag | null>(null)
    const [pendingTagId, setPendingTagId] = useState<string | null>(null)
    const [actionError, setActionError] = useState<string | null>(null)

    async function handleCreate(name: string) {
        setActionError(null)
        await onCreateProjectTag(name)
    }

    async function handleRename(name: string) {
        if (renameTag === null) return
        setActionError(null)
        await onRenameProjectTag(renameTag.id, name)
    }

    async function restoreTag(tag: ProjectTag) {
        setActionError(null)
        setPendingTagId(tag.id)
        try {
            await onRestoreProjectTag(tag.id)
            toast.add({ title: m.project_tags_restore_done(), type: 'success' })
        } catch (error) {
            setActionError(formatProjectTagMutationError(error))
        } finally {
            setPendingTagId(null)
        }
    }

    async function handleLifecycle(tag: ProjectTag) {
        if (tag.state === 'archived') {
            await restoreTag(tag)
            return
        }
        setActionError(null)
        setPendingTagId(tag.id)
        try {
            await onArchiveProjectTag(tag.id)
            // ADR-103 §6: a one-click state change from a list offers undo, and the
            // restored tag comes back with its posts still carrying it.
            toast.add({
                actionProps: {
                    children: m.common_undo(),
                    onClick: () => void restoreTag(tag),
                },
                timeout: 10_000,
                title: m.project_tags_archive_done(),
                type: 'success',
            })
        } catch (error) {
            setActionError(formatProjectTagMutationError(error))
        } finally {
            setPendingTagId(null)
        }
    }

    const tags = catalogQuery.data?.tags ?? []
    const activeTags = sortProjectTags(tags.filter(tag => tag.state === 'active'))
    const archivedTags = sortProjectTags(tags.filter(tag => tag.state === 'archived'))
    // Each row states how much work it holds before it is archived, so the impact
    // of the choice is visible instead of discovered afterwards. The publication
    // list already counts posts for a tag filter, so one small read per tag answers
    // it without a new server field; the tag refresh scope reaches these keys too.
    const usageQueries = useQueries({
        queries: tags.map(tag => ({
            queryKey: [...projectQueryKeys.projectTagsCatalog(project.id), 'posts', tag.id],
            queryFn: () => api.listPublications(project.id, { limit: 1, tagIds: [tag.id] }),
            refetchOnMount: 'always' as const,
            retry: false,
        })),
    })
    const postCounts = new Map(
        tags.map((tag, index) => [tag.id, usageQueries[index]?.data?.summary.posts.total])
    )
    const loaded = catalogQuery.data !== undefined
    const refreshError =
        catalogQuery.error !== null && catalogQuery.error !== undefined
            ? formatApiError(catalogQuery.error)
            : null

    return (
        <main className="min-w-0 px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
            <div className="w-full">
                <AccessPageHeader
                    column="management"
                    action={
                        canManage && loaded ? (
                            <Button onClick={() => setCreateOpen(true)}>
                                <AddIcon aria-hidden="true" />
                                {m.project_tags_create()}
                            </Button>
                        ) : undefined
                    }
                    title={m.project_tags_title()}
                />
                <PageColumn variant="management">
                    <p className="text-sm text-muted-foreground">{m.project_tags_description()}</p>
                    {!canManage ? (
                        <p className="mt-1 text-xs text-muted-foreground">
                            {m.project_tags_read_only()}
                        </p>
                    ) : null}

                    {actionError ? (
                        <Alert
                            className="mt-6 rounded-md border-state-failed/35 bg-state-failed/10"
                            variant="destructive">
                            <AlertTitle>{m.project_tags_action_failed()}</AlertTitle>
                            <AlertDescription>{actionError}</AlertDescription>
                        </Alert>
                    ) : null}

                    {loaded && refreshError ? (
                        <Alert
                            className="mt-6 rounded-md border-state-failed/35 bg-state-failed/10"
                            variant="destructive">
                            <AlertTitle>{m.project_tags_refresh_failed()}</AlertTitle>
                            <AlertDescription className="flex flex-wrap items-center gap-3">
                                <span>{refreshError}</span>
                                <Button
                                    onClick={() => void catalogQuery.refetch()}
                                    size="sm"
                                    variant="ghost">
                                    {m.common_retry()}
                                </Button>
                            </AlertDescription>
                        </Alert>
                    ) : null}

                    {catalogQuery.isPending ? (
                        <SkeletonRegion
                            className="mt-8"
                            data-project-tags-loading="true"
                            label={m.common_loading()}>
                            <div
                                aria-hidden="true"
                                data-loading-panel="true"
                                className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised">
                                {[0, 1, 2].map(index => (
                                    <div
                                        key={index}
                                        data-loading-row="true"
                                        className="flex min-h-12 min-w-0 items-center gap-3 px-4 py-3">
                                        <div className="min-w-0 flex-1">
                                            <Skeleton className="h-3.5 w-32" />
                                        </div>
                                        <Skeleton className="size-7 shrink-0" />
                                    </div>
                                ))}
                            </div>
                        </SkeletonRegion>
                    ) : !loaded && catalogQuery.isError ? (
                        <QueryErrorState
                            className="mt-8"
                            onRetry={() => void catalogQuery.refetch()}
                        />
                    ) : tags.length === 0 ? (
                        <EmptyState
                            className="mt-8"
                            description={m.project_tags_empty_description()}
                            icon={<TagIcon aria-hidden="true" />}
                            layout="default"
                            illustration="data"
                            title={m.project_tags_empty_title()}
                        />
                    ) : (
                        <div className="mt-8 space-y-8">
                            <section
                                aria-label={
                                    archivedTags.length === 0 ? m.project_tags_title() : undefined
                                }
                                aria-labelledby={
                                    archivedTags.length > 0 ? 'project-active-tags' : undefined
                                }>
                                {archivedTags.length > 0 ? (
                                    <div className="mb-3 flex items-center justify-between gap-3">
                                        <h2
                                            className="text-sm font-semibold"
                                            id="project-active-tags">
                                            {m.project_tags_title()}
                                        </h2>
                                        <span className="text-xs text-muted-foreground tabular-nums">
                                            {activeTags.length}
                                        </span>
                                    </div>
                                ) : null}
                                {activeTags.length > 0 ? (
                                    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised">
                                        {activeTags.map(tag => (
                                            <ProjectTagRow
                                                key={tag.id}
                                                canManage={canManage}
                                                disabled={pendingTagId !== null}
                                                onLifecycle={() => void handleLifecycle(tag)}
                                                onRename={() => setRenameTag(tag)}
                                                pending={pendingTagId === tag.id}
                                                postCount={postCounts.get(tag.id)}
                                                tag={tag}
                                            />
                                        ))}
                                    </ul>
                                ) : (
                                    <EmptyState
                                        layout="compact"
                                        icon={<TagIcon aria-hidden="true" />}
                                        title={m.project_tags_no_active()}
                                    />
                                )}
                            </section>

                            {archivedTags.length > 0 ? (
                                <section aria-labelledby="project-archived-tags">
                                    <div className="mb-3 flex items-center justify-between gap-3">
                                        <h2
                                            className="text-sm font-semibold"
                                            id="project-archived-tags">
                                            {m.project_tags_archived()}
                                        </h2>
                                        <span className="text-xs text-muted-foreground tabular-nums">
                                            {archivedTags.length}
                                        </span>
                                    </div>
                                    <ul className="divide-y divide-border overflow-hidden rounded-lg border border-border bg-surface-raised">
                                        {archivedTags.map(tag => (
                                            <ProjectTagRow
                                                key={tag.id}
                                                canManage={canManage}
                                                disabled={pendingTagId !== null}
                                                onLifecycle={() => void handleLifecycle(tag)}
                                                onRename={() => setRenameTag(tag)}
                                                pending={pendingTagId === tag.id}
                                                postCount={postCounts.get(tag.id)}
                                                tag={tag}
                                            />
                                        ))}
                                    </ul>
                                </section>
                            ) : null}
                        </div>
                    )}
                </PageColumn>
            </div>

            {canManage ? (
                <>
                    <ProjectTagDialog
                        open={createOpen}
                        onOpenChange={setCreateOpen}
                        onSubmit={handleCreate}
                        submitIcon={<AddIcon aria-hidden="true" />}
                        submitLabel={m.project_tags_create()}
                        title={m.project_tags_create_title()}
                    />
                    <ProjectTagDialog
                        initialName={renameTag?.name ?? ''}
                        open={renameTag !== null}
                        onOpenChange={open => {
                            if (!open) setRenameTag(null)
                        }}
                        onSubmit={handleRename}
                        submitLabel={m.common_save()}
                        title={m.project_tags_rename_title()}
                    />
                </>
            ) : null}
        </main>
    )
}

function ProjectTagRow({
    canManage,
    disabled,
    onLifecycle,
    onRename,
    pending,
    postCount,
    tag,
}: {
    readonly canManage: boolean
    readonly disabled: boolean
    readonly onLifecycle: () => void
    readonly onRename: () => void
    readonly pending: boolean
    /** Posts carrying this tag, once the count read answers. */
    readonly postCount: number | undefined
    readonly tag: ProjectTag
}) {
    const archived = tag.state === 'archived'
    const manageLabel = m.project_tags_manage({ tag: tag.name })

    return (
        <li
            aria-busy={pending}
            className={
                canManage
                    ? 'flex min-w-0 items-center gap-3 px-4 py-3 transition-colors hover:bg-surface-hover'
                    : 'flex min-w-0 items-center gap-3 px-4 py-3'
            }>
            <div className="flex min-w-0 flex-1 items-center gap-2.5">
                <TagIcon
                    aria-hidden="true"
                    className={
                        archived
                            ? 'size-4 shrink-0 text-muted-foreground/60'
                            : 'size-4 shrink-0 text-muted-foreground'
                    }
                />
                <span
                    className={
                        archived
                            ? 'truncate text-sm text-muted-foreground'
                            : 'truncate text-sm font-medium'
                    }>
                    {tag.name}
                </span>
                {archived ? <StatusText tone="neutral">{m.common_archived()}</StatusText> : null}
            </div>
            {postCount === undefined ? null : (
                <span className="shrink-0 text-xs text-muted-foreground tabular-nums">
                    {m.project_tags_post_count({ count: postCount })}
                </span>
            )}
            {canManage ? (
                <DropdownMenu>
                    <DropdownMenuTrigger
                        render={
                            <IconButton
                                label={manageLabel}
                                className="shrink-0"
                                disabled={disabled}
                                size="icon-sm"
                                variant="ghost">
                                <MenuDotsVerticalIcon aria-hidden="true" />
                            </IconButton>
                        }
                    />

                    <DropdownMenuContent align="end" className="min-w-40">
                        <DropdownMenuItem disabled={disabled} onClick={onRename}>
                            <Pen2Icon aria-hidden="true" />
                            {m.project_tags_rename()}
                        </DropdownMenuItem>
                        <DropdownMenuSeparator />
                        <DropdownMenuItem disabled={disabled} onClick={onLifecycle}>
                            {archived ? (
                                <RestartIcon aria-hidden="true" />
                            ) : (
                                <ArchiveIcon aria-hidden="true" />
                            )}
                            {archived ? m.common_restore() : m.common_archive()}
                        </DropdownMenuItem>
                    </DropdownMenuContent>
                </DropdownMenu>
            ) : null}
        </li>
    )
}
