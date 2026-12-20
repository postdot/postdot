import { Button, buttonVariants } from '@postdot/ui/components/button'
import { AltArrowLeftIcon } from '@solar-icons/react/linear/alt-arrow-left'
import { useQuery } from '@tanstack/react-query'
import {
    createFileRoute,
    Link,
    redirect,
    useRouter,
    type ErrorComponentProps,
} from '@tanstack/react-router'
import { useId } from 'react'

import { EmptyState } from '@/components/empty-state'
import { ExistingPostPage } from '@/components/post-composer/existing-post-page'
import { loadExistingPost } from '@/components/post-composer/load-existing-post'
import { ApiError } from '@/lib/api-error'
import { authApi } from '@/lib/auth-api'
import { useLanguage } from '@/lib/i18n'
import { projectQueryKeys } from '@/lib/project-realtime'
import { isCalendarDateKey } from '@/lib/publication-calendar'
import {
    isPublicationCalendarView,
    type PublicationCalendarView,
} from '@/lib/publication-calendar-events'
import * as m from '@/paraglide/messages.js'

export interface PublicationEditorSearch {
    editor?: 'tiptap' | 'legacy'
    from?: 'calendar'
    date?: string
    view?: PublicationCalendarView
}
export const Route = createFileRoute('/dashboard/projects/$projectId/publications/$publicationId')({
    validateSearch: (search: Record<string, unknown>): PublicationEditorSearch => ({
        ...(import.meta.env.DEV && (search.editor === 'tiptap' || search.editor === 'legacy')
            ? { editor: search.editor as 'tiptap' | 'legacy' }
            : {}),
        ...(search.from === 'calendar' ? { from: 'calendar' as const } : {}),
        ...(isCalendarDateKey(search.date) ? { date: search.date } : {}),
        ...(isPublicationCalendarView(search.view) ? { view: search.view } : {}),
    }),
    loader: async ({ params }) => {
        if ((await authApi.getSession()) === null)
            throw redirect({ to: '/login', search: { continue: undefined } })
        // Loaders run in the application entry, so the authenticated client loads on demand.
        const { api } = await import('@/lib/api')
        const { editor } = await api.getPublicationEditor(params.projectId, params.publicationId)
        return loadExistingPost(params.projectId, editor.post.id, editor)
    },
    component: PublicationEditorRoute,
    errorComponent: PublicationUnavailable,
})

function PublicationEditorRoute() {
    const { projectId, publicationId } = Route.useParams()
    const { date, from, view, editor: editorEngine } = Route.useSearch()
    const initialData = Route.useLoaderData()
    const instanceId = useId()
    const query = useQuery({
        queryKey: [
            ...projectQueryKeys.publicationEditors(projectId),
            'post',
            initialData.post.id,
            instanceId,
        ],
        queryFn: () => loadExistingPost(projectId, initialData.post.id),
        initialData,
        staleTime: Number.POSITIVE_INFINITY,
        retry: false,
        refetchOnWindowFocus: false,
        refetchOnReconnect: false,
    })
    return (
        <ExistingPostPage
            key={initialData.post.id}
            initialData={query.data}
            activePublicationId={publicationId}
            queryError={query.error}
            backToCalendar={from === 'calendar' ? { date, view } : undefined}
            configuredEditor={!(import.meta.env.DEV && editorEngine === 'legacy')}
        />
    )
}

function PublicationUnavailable({ error, reset }: ErrorComponentProps) {
    useLanguage()
    const { projectId } = Route.useParams()
    const { from, date, view } = Route.useSearch()
    const router = useRouter()
    const unavailable = error instanceof ApiError && (error.status === 403 || error.status === 404)
    const inTrash = error instanceof ApiError && error.code === 'post_in_trash'
    return (
        <main className="min-w-0 px-4 py-8 page-sm:px-6 page-lg:px-8 page-lg:py-10">
            <EmptyState
                illustration="result"
                titleLevel={1}
                title={
                    inTrash
                        ? m.post_trash_notice_title()
                        : unavailable
                          ? m.notifications_subject_unavailable()
                          : m.common_error_title()
                }
                description={
                    inTrash
                        ? m.post_trash_notice_description()
                        : unavailable
                          ? m.detail_unavailable_description()
                          : m.common_error_description()
                }
                action={
                    <div className="flex flex-wrap justify-center gap-3">
                        <Link
                            className={buttonVariants({ variant: 'secondary' })}
                            to={
                                from === 'calendar'
                                    ? '/dashboard/projects/$projectId/overview'
                                    : '/dashboard/projects/$projectId/queue'
                            }
                            search={
                                from === 'calendar'
                                    ? { date, view }
                                    : { filter: undefined, sort: undefined, tagIds: undefined }
                            }
                            params={{ projectId }}>
                            <AltArrowLeftIcon aria-hidden="true" />
                            {from === 'calendar'
                                ? m.editor_back_to_calendar()
                                : m.editor_back_to_queue()}
                        </Link>
                        {inTrash ? (
                            <Link
                                className={buttonVariants({ variant: 'default' })}
                                to="/dashboard/projects/$projectId/queue"
                                search={{ filter: 'deleted', sort: undefined, tagIds: undefined }}
                                params={{ projectId }}>
                                {m.post_trash_open()}
                            </Link>
                        ) : null}
                        {unavailable ? null : (
                            <Button
                                onClick={() => {
                                    reset()
                                    void router.invalidate()
                                }}>
                                {m.common_retry()}
                            </Button>
                        )}
                    </div>
                }
            />
        </main>
    )
}
