import { queryOptions, useQueryClient, useSuspenseQueries } from '@tanstack/react-query'
import { useEffect, useRef, useState } from 'react'

import { api, formatApiError } from '@/lib/api'
import { projectQueryKeys } from '@/lib/project-realtime'
import { useActionError } from '@/lib/use-action-error'

/**
 * How long a project read stays fresh. A screen that suspends and re-mounts its subtree — the
 * calendar does, on every data change — otherwise re-reads the whole resource set each time, so
 * one Overview load asked for the publication list five times. Invalidation from the realtime
 * bridge still marks these stale and refetches them, which is how a change reaches the page.
 */
const projectResourceStaleTime = 30_000

export const projectResourceQueries = {
    channels: (projectId: string) =>
        queryOptions({
            queryKey: projectQueryKeys.channels(projectId),
            queryFn: () => api.listChannels(projectId),
            staleTime: projectResourceStaleTime,
        }),
    connections: (projectId: string) =>
        queryOptions({
            queryKey: projectQueryKeys.connections(projectId),
            queryFn: () => api.listPublisherConnections(projectId),
            staleTime: projectResourceStaleTime,
        }),
    membership: (projectId: string) =>
        queryOptions({
            queryKey: projectQueryKeys.membership(projectId),
            queryFn: () => api.getProjectMembership(projectId),
            staleTime: projectResourceStaleTime,
        }),
    due: (projectId: string) =>
        queryOptions({
            queryKey: projectQueryKeys.duePublications(projectId),
            queryFn: () => api.listDuePublications(projectId),
            staleTime: projectResourceStaleTime,
        }),
    publications: (projectId: string) =>
        queryOptions({
            queryKey: projectQueryKeys.publications(projectId),
            queryFn: () => api.listPublications(projectId),
            staleTime: projectResourceStaleTime,
        }),
}

/** Each feature observes only the resources it renders; the shared shell does not fetch them. */
export function useProjectPublicationData(projectId: string) {
    const queryClient = useQueryClient()
    const hasCommitted = useRef(false)
    useEffect(() => {
        hasCommitted.current = true
    }, [])
    // A newly opened feature must not present an invalidated empty snapshot as current.
    // Already visible pages keep their last known data during background refresh/refusal.
    const dueOptions = projectResourceQueries.due(projectId)
    const publicationOptions = projectResourceQueries.publications(projectId)
    // Only a snapshot can be outdated. Without one the queries below read it themselves, with their
    // own pauses between attempts; a failed read is marked invalidated too, and asking for it again
    // from here failed and suspended again at once, hundreds of times a second.
    const outdated = [dueOptions.queryKey, publicationOptions.queryKey].some(queryKey => {
        const state = queryClient.getQueryState(queryKey)
        return state?.isInvalidated && state.data !== undefined && state.status !== 'error'
    })
    if (!hasCommitted.current && outdated) {
        throw Promise.all([
            queryClient.fetchQuery(dueOptions),
            queryClient.fetchQuery(publicationOptions),
        ])
    }
    const [{ data: due }, { data: page }] = useSuspenseQueries({
        queries: [
            projectResourceQueries.due(projectId),
            projectResourceQueries.publications(projectId),
        ],
    })
    // The project publications query never passes includeSummary=false, so its
    // first page always carries the counts; a null here means the contract
    // broke, not that the project is empty.
    if (page.summary === null) {
        throw new Error('The project publications read returned no summary counts')
    }
    return {
        due: due.publications,
        publications: page.publications,
        publicationsNextCursor: page.nextCursor,
        publicationSummary: page.summary,
    }
}

export function useProjectPublicationPagination(projectId: string) {
    const queryClient = useQueryClient()
    const [loadingMorePublications, setLoadingMorePublications] = useState(false)
    const [error, setError] = useActionError()
    async function onLoadMorePublications() {
        if (loadingMorePublications) return
        const key = projectQueryKeys.publications(projectId)
        const current = queryClient.getQueryData(
            projectResourceQueries.publications(projectId).queryKey
        )
        if (current?.nextCursor == null) return
        setLoadingMorePublications(true)
        try {
            // The merged page keeps the first page's summary, so the cursor
            // page skips the counts read over the whole filtered set.
            const response = await api.listPublications(projectId, {
                cursor: current.nextCursor,
                includeSummary: false,
                limit: 100,
            })
            queryClient.setQueryData(key, (page: typeof current) => {
                if (page === undefined) return page
                const known = new Set(page.publications.map(item => item.id))
                return {
                    ...page,
                    publications: [
                        ...page.publications,
                        ...response.publications.filter(item => !known.has(item.id)),
                    ],
                    nextCursor: response.nextCursor,
                }
            })
        } catch (caughtError) {
            setError(formatApiError(caughtError))
        } finally {
            setLoadingMorePublications(false)
        }
    }
    return { loadingMorePublications, onLoadMorePublications, error }
}

export { refreshPublicationResources, refreshChannelResources } from './project-query-invalidation'
