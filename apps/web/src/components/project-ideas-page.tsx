import { Button, buttonVariants } from '@postdot/ui/components/button'
import {
    Dialog,
    DialogContent,
    DialogFooter,
    DialogHeader,
    DialogTitle,
} from '@postdot/ui/components/dialog'
import { IconButton } from '@postdot/ui/components/icon-button'
import { Textarea } from '@postdot/ui/components/textarea'
import { toast } from '@postdot/ui/components/toast'
import { AddIcon } from '@solar-icons/react/linear/add'
import { TrashBinMinimalisticIcon } from '@solar-icons/react/linear/trash-bin-minimalistic'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import { EmptyState } from '@/components/empty-state'
import { QueryErrorState } from '@/components/query-error-state'
import { SettingsLoadingState } from '@/components/settings-layout'
import { api, formatApiError } from '@/lib/api'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-query-keys'
import { useProjectTagCatalog } from '@/lib/project-tags'
import * as m from '@/paraglide/messages.js'

/**
 * The Ideas backlog: posts with no publications yet. Capturing takes one
 * line; turning an idea into a post opens it in the composer, where channels
 * and a time are added like any other post. No board, no columns: a quiet
 * list with its tags.
 */

interface ProjectIdeasPageProps {
    readonly projectId: string
    readonly timeZone: string
}

export function ProjectIdeasPage({ projectId, timeZone }: ProjectIdeasPageProps) {
    const { locale } = useLanguage()
    const { access } = useProjectDashboard()
    const queryClient = useQueryClient()
    const [draft, setDraft] = useState('')
    const [deletingId, setDeletingId] = useState<string | null>(null)
    const [selectedIdeaId, setSelectedIdeaId] = useState<string | null>(null)
    const queryKey = projectQueryKeys.ideas(projectId)
    const canWrite = access.canWrite()

    const ideasQuery = useQuery({
        queryKey,
        queryFn: () => api.listIdeas(projectId),
        staleTime: 0,
    })
    const tagsQuery = useProjectTagCatalog(projectId)
    const tagNameById = new Map((tagsQuery.data?.tags ?? []).map(tag => [tag.id, tag.name]))
    const membersQuery = useQuery({
        queryKey: ['post-assignee-members', projectId],
        queryFn: () => api.listProjectMembers(projectId),
    })
    const memberNameById = new Map(
        (membersQuery.data?.members ?? []).map(member => [member.userId, member.name])
    )

    const capture = useMutation({
        mutationFn: (text: string) =>
            api.createIdea(projectId, {
                sourceContent: { body: { text, format: 'plain_text' }, media: [] },
            }),
        onSuccess: async () => {
            setDraft('')
            await queryClient.invalidateQueries({ queryKey })
        },
        onError: caught => {
            access.reportRefusal(caught)
            toast.add({ title: formatApiError(caught), type: 'error' })
        },
    })

    const removeIdea = useMutation({
        mutationFn: (postId: string) => api.deletePost(projectId, postId, []),
        onMutate: postId => {
            setDeletingId(postId)
        },
        onSuccess: async () => {
            await queryClient.invalidateQueries({ queryKey })
        },
        onError: caught => {
            access.reportRefusal(caught)
            toast.add({ title: formatApiError(caught), type: 'error' })
        },
        onSettled: () => {
            setDeletingId(null)
        },
    })

    const ideas = ideasQuery.data?.ideas ?? []
    const selectedIdea = ideas.find(item => item.post.id === selectedIdeaId) ?? null
    const selectedSource = selectedIdea
        ? (selectedIdea.post.sourceContent as { body?: { text?: string } })
        : null
    const selectedBody = selectedSource?.body?.text?.trim() ?? ''
    const selectedAssigneeName =
        selectedIdea === null || selectedIdea.post.assigneeUserId === null
            ? null
            : (memberNameById.get(selectedIdea.post.assigneeUserId) ??
              selectedIdea.post.assigneeUserId)

    return (
        <div className="w-full">
            {canWrite ? (
                <form
                    className="rounded-lg border border-border/70 bg-surface-raised p-3.5 shadow-surface"
                    onSubmit={event => {
                        event.preventDefault()
                        const text = draft.trim()
                        if (text.length > 0) capture.mutate(text)
                    }}>
                    <label htmlFor="idea-capture" className="sr-only">
                        {m.ideas_capture_label()}
                    </label>
                    <Textarea
                        id="idea-capture"
                        value={draft}
                        onChange={event => setDraft(event.target.value)}
                        placeholder={m.ideas_capture_placeholder()}
                        rows={2}
                        className="resize-none border-0 bg-transparent px-1 shadow-none focus-visible:ring-0"
                    />
                    <div className="mt-2 flex justify-end border-t border-border/50 pt-2.5">
                        <Button
                            size="sm"
                            type="submit"
                            disabled={draft.trim().length === 0 || capture.isPending}>
                            <AddIcon aria-hidden="true" />
                            {m.common_add()}
                        </Button>
                    </div>
                </form>
            ) : null}

            {ideasQuery.isPending ? (
                <div className="mt-6">
                    <SettingsLoadingState label={m.common_loading()} rows={3} />
                </div>
            ) : ideasQuery.data === undefined ? (
                <QueryErrorState className="mt-6" onRetry={() => void ideasQuery.refetch()} />
            ) : ideas.length === 0 ? (
                <EmptyState className="mt-6" illustration="task" title={m.ideas_empty()} />
            ) : (
                <ul className="mt-6 divide-y divide-border rounded-lg border border-border/70 bg-surface-raised shadow-surface">
                    {ideas.map(idea => {
                        const source = idea.post.sourceContent as {
                            body?: { text?: string }
                        }
                        const excerpt = source.body?.text?.trim() ?? ''
                        const heading =
                            idea.post.title ??
                            (excerpt.length > 120 ? `${excerpt.slice(0, 120)}…` : excerpt)
                        const assigneeName =
                            idea.post.assigneeUserId === null
                                ? null
                                : (memberNameById.get(idea.post.assigneeUserId) ??
                                  idea.post.assigneeUserId)
                        const isDeleting = deletingId === idea.post.id
                        return (
                            <li
                                key={idea.post.id}
                                className="flex items-start gap-4 px-4 py-3.5 transition-colors duration-(--duration-fast) hover:bg-surface-hover/40">
                                <button
                                    type="button"
                                    aria-haspopup="dialog"
                                    className="min-w-0 flex-1 cursor-pointer rounded-md text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2 focus-visible:ring-offset-surface-raised"
                                    onClick={() => setSelectedIdeaId(idea.post.id)}>
                                    <p className="text-sm font-medium" dir="auto">
                                        {heading || m.ideas_title()}
                                    </p>
                                    {idea.post.title !== null && excerpt.length > 0 ? (
                                        <p
                                            className="mt-1 text-sm text-muted-foreground"
                                            dir="auto">
                                            {excerpt.length > 200
                                                ? `${excerpt.slice(0, 200)}…`
                                                : excerpt}
                                        </p>
                                    ) : null}
                                    <p className="mt-1.5 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                        <span>
                                            {formatProjectDateTime(
                                                idea.post.updatedAt,
                                                timeZone,
                                                locale
                                            )}
                                        </span>
                                        {assigneeName !== null ? (
                                            <span dir="auto">
                                                {m.post_assignee_label()}: {assigneeName}
                                            </span>
                                        ) : null}
                                        {idea.tagIds.map(tagId => (
                                            <span
                                                key={tagId}
                                                className="rounded-full bg-surface-control px-2 py-0.5"
                                                dir="auto">
                                                {tagNameById.get(tagId) ?? tagId}
                                            </span>
                                        ))}
                                    </p>
                                </button>
                                <div className="flex shrink-0 items-center gap-1.5">
                                    <Link
                                        className={buttonVariants({
                                            variant: 'outline',
                                            size: 'sm',
                                        })}
                                        params={{ projectId, postId: idea.post.id }}
                                        to="/dashboard/projects/$projectId/posts/$postId">
                                        {m.ideas_turn_into_post_label()}
                                    </Link>
                                    {canWrite ? (
                                        <IconButton
                                            disabled={isDeleting || removeIdea.isPending}
                                            label={m.common_delete()}
                                            size="icon-sm"
                                            type="button"
                                            variant="ghost"
                                            className="text-muted-foreground hover:text-destructive-foreground"
                                            onClick={() => removeIdea.mutate(idea.post.id)}>
                                            <TrashBinMinimalisticIcon aria-hidden="true" />
                                        </IconButton>
                                    ) : null}
                                </div>
                            </li>
                        )
                    })}
                </ul>
            )}
            <Dialog
                open={selectedIdea !== null}
                onOpenChange={open => {
                    if (!open) setSelectedIdeaId(null)
                }}>
                <DialogContent
                    aria-describedby={undefined}
                    className="flex max-h-[calc(100dvh-2rem)] min-h-0 flex-col overflow-hidden"
                    size="form">
                    {selectedIdea !== null ? (
                        <>
                            <DialogHeader className="shrink-0">
                                <DialogTitle className="pe-6">
                                    <bdi>{selectedIdea.post.title ?? m.ideas_title()}</bdi>
                                </DialogTitle>
                            </DialogHeader>
                            <div className="min-h-0 space-y-4 overflow-y-auto overscroll-contain pe-1 pb-2">
                                {selectedBody.length > 0 ? (
                                    <p
                                        className="whitespace-pre-wrap break-words text-sm leading-relaxed text-foreground"
                                        dir="auto">
                                        {selectedBody}
                                    </p>
                                ) : null}
                                <p className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
                                    <span>
                                        {formatProjectDateTime(
                                            selectedIdea.post.updatedAt,
                                            timeZone,
                                            locale
                                        )}
                                    </span>
                                    {selectedAssigneeName !== null ? (
                                        <span dir="auto">
                                            {m.post_assignee_label()}: {selectedAssigneeName}
                                        </span>
                                    ) : null}
                                    {selectedIdea.tagIds.map(tagId => (
                                        <span
                                            key={tagId}
                                            className="rounded-full bg-surface-control px-2 py-0.5"
                                            dir="auto">
                                            {tagNameById.get(tagId) ?? tagId}
                                        </span>
                                    ))}
                                </p>
                            </div>
                            <DialogFooter className="shrink-0">
                                <Button
                                    type="button"
                                    variant="outline"
                                    size="sm"
                                    onClick={() => setSelectedIdeaId(null)}>
                                    {m.common_close()}
                                </Button>
                                <Link
                                    className={buttonVariants({
                                        variant: 'default',
                                        size: 'sm',
                                    })}
                                    params={{ projectId, postId: selectedIdea.post.id }}
                                    to="/dashboard/projects/$projectId/posts/$postId">
                                    {m.ideas_turn_into_post_label()}
                                </Link>
                            </DialogFooter>
                        </>
                    ) : null}
                </DialogContent>
            </Dialog>
        </div>
    )
}
