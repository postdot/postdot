import { Button, buttonVariants } from '@postdot/ui/components/button'
import { Textarea } from '@postdot/ui/components/textarea'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useState } from 'react'

import { EmptyState } from '@/components/empty-state'
import { api } from '@/lib/api'
import { formatProjectDateTime } from '@/lib/date-time'
import { useLanguage } from '@/lib/i18n'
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
    const queryClient = useQueryClient()
    const [draft, setDraft] = useState('')
    const queryKey = ['project-ideas', projectId] as const

    const ideasQuery = useQuery({
        queryKey,
        queryFn: () => api.listIdeas(projectId),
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
    })

    const ideas = ideasQuery.data?.ideas ?? []

    return (
        <div className="mx-auto w-full max-w-3xl">
            <form
                className="flex flex-col gap-2"
                onSubmit={event => {
                    event.preventDefault()
                    const text = draft.trim()
                    if (text.length > 0) capture.mutate(text)
                }}>
                <label htmlFor="idea-capture" className="text-sm font-medium">
                    {m.ideas_capture_label()}
                </label>
                <Textarea
                    id="idea-capture"
                    value={draft}
                    onChange={event => setDraft(event.target.value)}
                    placeholder={m.ideas_capture_placeholder()}
                    rows={2}
                />
                <div>
                    <Button type="submit" disabled={draft.trim().length === 0 || capture.isPending}>
                        {m.ideas_capture_label()}
                    </Button>
                </div>
            </form>

            {ideasQuery.isPending ? (
                <p className="mt-8 text-sm text-muted-foreground">{m.common_loading()}</p>
            ) : ideas.length === 0 ? (
                <EmptyState className="mt-8" title={m.ideas_empty()} />
            ) : (
                <ul className="mt-8 divide-y divide-border">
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
                        return (
                            <li key={idea.post.id} className="flex items-start gap-4 py-4">
                                <div className="min-w-0 flex-1">
                                    <p className="font-medium" dir="auto">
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
                                    <p className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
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
                                                className="rounded-full bg-muted px-2 py-0.5"
                                                dir="auto">
                                                {tagNameById.get(tagId) ?? tagId}
                                            </span>
                                        ))}
                                    </p>
                                </div>
                                <Link
                                    className={buttonVariants({ variant: 'outline', size: 'sm' })}
                                    params={{ projectId, postId: idea.post.id }}
                                    to="/dashboard/projects/$projectId/posts/$postId">
                                    {m.ideas_turn_into_post_label()}
                                </Link>
                            </li>
                        )
                    })}
                </ul>
            )}
        </div>
    )
}
