import { Button, buttonVariants } from '@postdot/ui/components/button'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, Link } from '@tanstack/react-router'

import { EmptyState } from '@/components/empty-state'
import { PageColumn } from '@/components/page-column'
import { PageLoadingSkeleton } from '@/components/page-loading-skeleton'
import { ExistingPostPage } from '@/components/post-composer/existing-post-page'
import { loadExistingPost } from '@/components/post-composer/load-existing-post'
import { QueryErrorState } from '@/components/query-error-state'
import { ApiError } from '@/lib/api-error'
import { useProjectDashboard } from '@/lib/dashboard-context'
import { useLanguage } from '@/lib/i18n'
import { useProjectPublicationActions } from '@/lib/project-publication-actions'
import { projectQueryKeys } from '@/lib/project-realtime'
import { isCalendarDateKey } from '@/lib/publication-calendar'
import {
    isPublicationCalendarView,
    type PublicationCalendarView,
} from '@/lib/publication-calendar-events'
import * as m from '@/paraglide/messages.js'

export interface PostPageSearch {
    readonly editor?: 'tiptap' | 'legacy'
    readonly publicationId?: string
    readonly from?: 'calendar'
    readonly date?: string
    readonly view?: PublicationCalendarView
}

export const Route = createFileRoute('/dashboard/projects/$projectId/posts/$postId')({
    validateSearch: (search: Record<string, unknown>): PostPageSearch => ({
        ...(import.meta.env.DEV && (search.editor === 'legacy' || search.editor === 'tiptap')
            ? { editor: search.editor }
            : {}),
        ...(typeof search.publicationId === 'string'
            ? { publicationId: search.publicationId }
            : {}),
        ...(search.from === 'calendar' ? { from: 'calendar' as const } : {}),
        ...(isCalendarDateKey(search.date) ? { date: search.date } : {}),
        ...(isPublicationCalendarView(search.view) ? { view: search.view } : {}),
    }),
    component: PostRoute,
})

function PostRoute() {
    useLanguage()
    const { editor, publicationId, from, date, view } = Route.useSearch()
    const { projectId, postId } = Route.useParams()
    const query = useQuery({
        queryKey: projectQueryKeys.postEditor(projectId, postId),
        queryFn: () => loadExistingPost(projectId, postId),
        // A confirmation or a save changes the versions this page reads, and the queue reads
        // the same change from the server. Reopening the post reads it again, so the page never
        // shows a state the person already left (QA N4).
        staleTime: 0,
        retry: false,
    })
    // Deleted meanwhile, here or elsewhere: say where the post went rather than refuse access.
    const inTrash = query.error instanceof ApiError && query.error.code === 'post_in_trash'
    if (query.data && !inTrash)
        return (
            <ExistingPostPage
                key={postId}
                initialData={query.data}
                activePublicationId={publicationId}
                queryError={query.error}
                backToCalendar={from === 'calendar' ? { date, view } : undefined}
                configuredEditor={!(import.meta.env.DEV && editor === 'legacy')}
            />
        )
    return (
        <main className="min-w-0 px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
            <PageColumn variant="management">
                <Link
                    className={buttonVariants({ variant: 'ghost', size: 'sm' })}
                    to="/dashboard/projects/$projectId/queue"
                    params={{ projectId }}
                    search={{ filter: undefined, sort: undefined, tagIds: undefined }}>
                    {m.editor_back_to_queue()}
                </Link>
                {query.isError ? (
                    inTrash ? (
                        <PostInTrash postId={postId} onRestored={() => void query.refetch()} />
                    ) : query.error instanceof ApiError && query.error.status === 404 ? (
                        <EmptyState
                            title={m.post_unavailable_title()}
                            description={m.detail_unavailable_description()}
                            illustration="result"
                            layout="compact"
                        />
                    ) : (
                        <QueryErrorState onRetry={() => void query.refetch()} />
                    )
                ) : (
                    <div className="mt-2">
                        <PageLoadingSkeleton rows={4} />
                    </div>
                )}
            </PageColumn>
        </main>
    )
}

/** A link to a deleted post says where it went and offers Restore (ADR-107). */
function PostInTrash({
    onRestored,
    postId,
}: {
    readonly onRestored: () => void
    readonly postId: string
}) {
    const { project, projectRole } = useProjectDashboard()
    const actions = useProjectPublicationActions({ showsErrors: true })
    const canRestore = projectRole === 'owner' || projectRole === 'editor'
    return (
        <EmptyState
            title={m.post_trash_notice_title()}
            description={actions.error ?? m.post_trash_notice_description()}
            illustration="result"
            data-post-in-trash="true"
            action={
                <div className="flex flex-wrap gap-2">
                    {canRestore ? (
                        <Button
                            data-post-in-trash-restore="true"
                            disabled={actions.pending}
                            onClick={() =>
                                void actions.onRestorePost(postId).then(restored => {
                                    if (restored) onRestored()
                                })
                            }>
                            {m.post_restore()}
                        </Button>
                    ) : null}
                    <Link
                        className={buttonVariants({ variant: 'secondary' })}
                        to="/dashboard/projects/$projectId/queue"
                        params={{ projectId: project.id }}
                        search={{ filter: 'deleted', sort: undefined, tagIds: undefined }}>
                        {m.post_trash_open()}
                    </Link>
                </div>
            }
        />
    )
}
