import type { PublicationEditorState } from '@postdot/client'
import { projectRealtimeEventSubject } from '@postdot/core'
import {
    QueryClient,
    QueryClientProvider,
    useQueryClient,
    type QueryKey,
} from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { projectRefreshKeys, projectEventRefreshScope } from './project-query-invalidation'
import { notificationQueryKeys, projectQueryKeys } from './project-query-keys'
import { createRealtimeRefreshQueue } from './realtime-refresh'
import { openEventSource } from './shared-event-source'
import { usePageVisible } from './use-page-visible'
export { projectQueryKeys } from './project-query-keys'

export interface ProjectRealtimeEvent {
    readonly id: string
    readonly cursor: string
    readonly projectId: string
    readonly version: 1
    /** The recorded name of the change, such as `post.deleted`. */
    readonly type: string
    readonly entity: {
        readonly type: string
        readonly id: string
    }
    readonly occurredAt: number
    readonly payload: Record<string, never>
}

export interface DraftChangeSignal {
    readonly projectId: string
    readonly postId: string
    readonly publicationId: string
    readonly sourceChanged: boolean
}

export type ProjectRealtimeSignal =
    | { readonly kind: 'draft-changed'; readonly change: DraftChangeSignal }
    | { readonly kind: 'update'; readonly event: ProjectRealtimeEvent }
    | { readonly kind: 'resync-required'; readonly reason: string }
    | { readonly kind: 'access-revoked' }
    | { readonly kind: 'access-changed' }

export type ProjectRealtimeStatus = 'connected' | 'disconnected'

export interface ProjectRealtimeEventSource {
    subscribe(
        listener: (signal: ProjectRealtimeSignal) => void,
        statusListener?: (status: ProjectRealtimeStatus) => void
    ): () => void
    close(): void
}

export interface ProjectRealtimeEventSourceLike {
    addEventListener(type: string, listener: (event: MessageEvent<string>) => void): void
    close(): void
}

export type UserRealtimeEvent = ProjectRealtimeEvent

/** A key's first authenticated call, confirmed live while the person waits in Studio. */
export interface ApiKeyUsedSignal {
    readonly userId: string
    readonly keyId: string
    readonly clientName: string
    readonly firstUsedAt: number
    readonly lastUsedAt: number
}

export type UserRealtimeSignal =
    | { readonly kind: 'update'; readonly event: UserRealtimeEvent }
    | { readonly kind: 'api-key-used'; readonly use: ApiKeyUsedSignal }
    | { readonly kind: 'mentions-changed' }
    | { readonly kind: 'projects-changed' }
    | { readonly kind: 'resync-required'; readonly reason: string }
    | { readonly kind: 'access-revoked' }

export interface UserRealtimeEventSource {
    subscribe(
        listener: (signal: UserRealtimeSignal) => void,
        statusListener?: (status: ProjectRealtimeStatus) => void
    ): () => void
    close(): void
}

export type ProjectRealtimeEventSourceFactory = (
    url: string,
    init: { readonly withCredentials: boolean; readonly channelKey?: string }
) => ProjectRealtimeEventSourceLike

export interface ProjectRealtimeResume {
    readonly after?: string
    readonly since?: number
}

/**
 * An event leaves with the change it announces already committed, so one read shows it. The pause
 * after that read gathers a burst (fifty posts moved at once) into one more read, not fifty.
 */
const refreshPauseMs = 250
/** What changes the project's own line, which the route loads: anything else leaves it alone. */
const projectLineEvents: ReadonlySet<string> = new Set([
    'project.category_assigned',
    'project.category_cleared',
    'project.client_assigned',
    'project.client_cleared',
    'project.marketing_updated',
    'project.renamed',
    'project.timezone_updated',
])
/** The server writes a notification just after the event it comes from: a second look finds it. */
const notificationSecondLookMs = 800

/**
 * A stream that connects without a cursor replays the last 60 seconds. What was read within
 * half of that needs no second reading once the stream opens.
 */
const replayCoversMs = 30_000

function readBeforeReplay(queryClient: QueryClient, queryKeys: readonly QueryKey[]): boolean {
    const oldest = Date.now() - replayCoversMs
    return queryKeys.some(queryKey =>
        queryClient
            .getQueryCache()
            .findAll({ queryKey })
            .some(({ state }) => state.data !== undefined && state.dataUpdatedAt < oldest)
    )
}

export class BrowserProjectRealtimeEventSource implements ProjectRealtimeEventSource {
    private readonly listeners = new Set<(signal: ProjectRealtimeSignal) => void>()
    private readonly statusListeners = new Set<(status: ProjectRealtimeStatus) => void>()
    private readonly eventSource: ProjectRealtimeEventSourceLike
    private closed = false
    private status: ProjectRealtimeStatus = 'disconnected'

    constructor(
        private readonly projectId: string,
        eventSourceFactory: ProjectRealtimeEventSourceFactory = openEventSource,
        resume?: ProjectRealtimeResume
    ) {
        const basePath = `/api/projects/${encodeURIComponent(projectId)}/events`
        const query =
            resume?.after !== undefined
                ? `?after=${encodeURIComponent(resume.after)}`
                : resume?.since !== undefined
                  ? `?since=${resume.since}`
                  : ''
        this.eventSource = eventSourceFactory(
            `${basePath}${query}`,
            query.length > 0
                ? { withCredentials: true, channelKey: basePath }
                : { withCredentials: true }
        )
        this.eventSource.addEventListener('open', () => this.setStatus('connected'))
        this.eventSource.addEventListener('error', () => this.setStatus('disconnected'))
        this.eventSource.addEventListener('project.update', event => {
            const parsed = parseProjectRealtimeEvent(event.data, this.projectId)
            if (parsed === null) return
            for (const listener of this.listeners) listener({ kind: 'update', event: parsed })
        })
        this.eventSource.addEventListener('project.draft-changed', event => {
            const value = parseJsonObject(event.data)
            if (
                value?.projectId !== this.projectId ||
                typeof value.postId !== 'string' ||
                value.postId.length === 0 ||
                typeof value.publicationId !== 'string' ||
                value.publicationId.length === 0 ||
                typeof value.sourceChanged !== 'boolean'
            )
                return
            const change = {
                projectId: this.projectId,
                postId: value.postId,
                publicationId: value.publicationId,
                sourceChanged: value.sourceChanged,
            }
            for (const listener of this.listeners) listener({ kind: 'draft-changed', change })
        })
        this.eventSource.addEventListener('joined', () => {
            for (const listener of this.listeners)
                listener({ kind: 'resync-required', reason: 'joined' })
        })
        this.eventSource.addEventListener('project.resync-required', event => {
            const value = parseJsonObject(event.data)
            const reason = typeof value?.reason === 'string' ? value.reason : 'unknown'
            for (const listener of this.listeners) listener({ kind: 'resync-required', reason })
        })
        this.eventSource.addEventListener('project.access-changed', event => {
            const value = parseJsonObject(event.data)
            if (value?.projectId !== this.projectId) return
            for (const listener of this.listeners) listener({ kind: 'access-changed' })
        })
        this.eventSource.addEventListener('project.access-revoked', event => {
            const value = parseJsonObject(event.data)
            if (value?.projectId !== this.projectId) return
            for (const listener of this.listeners) listener({ kind: 'access-revoked' })
            this.close()
        })
    }

    subscribe(
        listener: (signal: ProjectRealtimeSignal) => void,
        statusListener?: (status: ProjectRealtimeStatus) => void
    ): () => void {
        this.listeners.add(listener)
        if (statusListener !== undefined) this.statusListeners.add(statusListener)
        if (statusListener !== undefined) statusListener(this.status)

        return () => {
            this.listeners.delete(listener)
            if (statusListener !== undefined) this.statusListeners.delete(statusListener)
        }
    }

    close(): void {
        if (this.closed) return
        this.closed = true
        this.eventSource.close()
        this.setStatus('disconnected')
        this.listeners.clear()
        this.statusListeners.clear()
    }

    private setStatus(status: ProjectRealtimeStatus): void {
        if (this.closed || this.status === status) return
        this.status = status
        for (const listener of this.statusListeners) listener(status)
    }
}

export function createProjectRealtimeClient(
    projectId: string,
    eventSourceFactory?: ProjectRealtimeEventSourceFactory,
    resume?: ProjectRealtimeResume
): ProjectRealtimeEventSource {
    return new BrowserProjectRealtimeEventSource(projectId, eventSourceFactory, resume)
}

export function createUserRealtimeClient(
    eventSourceFactory: ProjectRealtimeEventSourceFactory = openEventSource
): UserRealtimeEventSource {
    return new BrowserUserRealtimeEventSource(eventSourceFactory)
}

const mediaPreviewListeners = new Map<string, Set<() => void>>()
export function subscribeMediaPreviewUpdates(projectId: string, listener: () => void) {
    const listeners = mediaPreviewListeners.get(projectId) ?? new Set<() => void>()
    mediaPreviewListeners.set(projectId, listeners)
    listeners.add(listener)
    return () => {
        listeners.delete(listener)
        if (listeners.size === 0) mediaPreviewListeners.delete(projectId)
    }
}

type ProjectAccessRevocationListener = () => void

const projectAccessRevocationListeners = new Map<string, Set<ProjectAccessRevocationListener>>()

/**
 * Local request to verify project access after either an ambiguous revocation
 * signal or an effective-role change. Neither signal itself establishes that
 * the project must be removed from the interface.
 */
export function subscribeProjectAccessRevocation(
    projectId: string,
    listener: ProjectAccessRevocationListener
): () => void {
    const listeners = projectAccessRevocationListeners.get(projectId) ?? new Set()
    listeners.add(listener)
    projectAccessRevocationListeners.set(projectId, listeners)
    return () => {
        listeners.delete(listener)
        if (listeners.size === 0) projectAccessRevocationListeners.delete(projectId)
    }
}

/** Test and bridge entry point for the local revocation fan-out. */
export function notifyProjectAccessRevocation(projectId: string): void {
    for (const listener of projectAccessRevocationListeners.get(projectId) ?? []) {
        try {
            listener()
        } catch {
            // A subscriber must never break the bridge refresh path.
        }
    }
}

const projectAccessRestorationListeners = new Map<string, Set<() => void>>()
function subscribeProjectAccessRestoration(projectId: string, listener: () => void) {
    const listeners = projectAccessRestorationListeners.get(projectId) ?? new Set()
    listeners.add(listener)
    projectAccessRestorationListeners.set(projectId, listeners)
    return () => {
        listeners.delete(listener)
        if (listeners.size === 0) projectAccessRestorationListeners.delete(projectId)
    }
}
export function restartProjectRealtime(projectId: string) {
    for (const listener of projectAccessRestorationListeners.get(projectId) ?? []) listener()
}

export function ProjectRealtimeProvider({
    children,
    onProjectUpdated,
    projectId,
}: {
    readonly children: ReactNode
    readonly onProjectUpdated?: () => void
    readonly projectId: string | null
}) {
    const [queryClient] = useState(
        () =>
            new QueryClient({
                defaultOptions: {
                    queries: {
                        staleTime: Number.POSITIVE_INFINITY,
                        refetchOnWindowFocus: false,
                        refetchOnReconnect: false,
                    },
                    mutations: { retry: false },
                },
            })
    )

    useEffect(() => {
        return () => queryClient.clear()
    }, [queryClient])

    return (
        <QueryClientProvider client={queryClient}>
            <UserRealtimeBridge />
            {projectId === null ? null : (
                <ProjectRealtimeBridge onProjectUpdated={onProjectUpdated} projectId={projectId} />
            )}
            {children}
        </QueryClientProvider>
    )
}

class BrowserUserRealtimeEventSource implements UserRealtimeEventSource {
    private readonly listeners = new Set<(signal: UserRealtimeSignal) => void>()
    private readonly statusListeners = new Set<(status: ProjectRealtimeStatus) => void>()
    private readonly eventSource: ProjectRealtimeEventSourceLike
    private closed = false
    private status: ProjectRealtimeStatus = 'disconnected'

    constructor(eventSourceFactory: ProjectRealtimeEventSourceFactory) {
        this.eventSource = eventSourceFactory('/api/notifications/events', {
            withCredentials: true,
        })
        this.eventSource.addEventListener('open', () => this.setStatus('connected'))
        this.eventSource.addEventListener('error', () => this.setStatus('disconnected'))
        this.eventSource.addEventListener('user.update', event => {
            const parsed = parseProjectRealtimeEvent(event.data, null)
            if (parsed === null) return
            for (const listener of this.listeners) listener({ kind: 'update', event: parsed })
        })
        this.eventSource.addEventListener('user.api-key-used', event => {
            const value = parseJsonObject(event.data)
            if (
                typeof value?.keyId !== 'string' ||
                value.keyId.length === 0 ||
                typeof value.clientName !== 'string' ||
                value.clientName.length === 0 ||
                typeof value.firstUsedAt !== 'number' ||
                typeof value.lastUsedAt !== 'number'
            )
                return
            const use: ApiKeyUsedSignal = {
                userId: typeof value.userId === 'string' ? value.userId : '',
                keyId: value.keyId,
                clientName: value.clientName,
                firstUsedAt: value.firstUsedAt,
                lastUsedAt: value.lastUsedAt,
            }
            for (const listener of this.listeners) listener({ kind: 'api-key-used', use })
        })
        this.eventSource.addEventListener('user.projects-changed', () => {
            for (const listener of this.listeners) listener({ kind: 'projects-changed' })
        })
        this.eventSource.addEventListener('user.mentions-changed', () => {
            for (const listener of this.listeners) listener({ kind: 'mentions-changed' })
        })
        this.eventSource.addEventListener('joined', () => {
            for (const listener of this.listeners)
                listener({ kind: 'resync-required', reason: 'joined' })
        })
        this.eventSource.addEventListener('user.resync-required', event => {
            const value = parseJsonObject(event.data)
            const reason = typeof value?.reason === 'string' ? value.reason : 'unknown'
            for (const listener of this.listeners) listener({ kind: 'resync-required', reason })
        })
        this.eventSource.addEventListener('user.access-revoked', event => {
            const value = parseJsonObject(event.data)
            if (value?.reason !== 'access_revoked') return
            for (const listener of this.listeners) listener({ kind: 'access-revoked' })
            this.close()
        })
    }

    subscribe(
        listener: (signal: UserRealtimeSignal) => void,
        statusListener?: (status: ProjectRealtimeStatus) => void
    ): () => void {
        this.listeners.add(listener)
        if (statusListener !== undefined) this.statusListeners.add(statusListener)
        if (statusListener !== undefined) statusListener(this.status)

        return () => {
            this.listeners.delete(listener)
            if (statusListener !== undefined) this.statusListeners.delete(statusListener)
        }
    }

    close(): void {
        if (this.closed) return
        this.closed = true
        this.eventSource.close()
        this.setStatus('disconnected')
        this.listeners.clear()
        this.statusListeners.clear()
    }

    private setStatus(status: ProjectRealtimeStatus): void {
        if (this.closed || this.status === status) return
        this.status = status
        for (const listener of this.statusListeners) listener(status)
    }
}

let currentUserRealtimeStatus: ProjectRealtimeStatus = 'disconnected'
const userRealtimeStatusListeners = new Set<(status: ProjectRealtimeStatus) => void>()

/** Subscribes to the one user realtime connection's status, owned by the bridge. */
export function subscribeUserRealtimeStatus(
    listener: (status: ProjectRealtimeStatus) => void
): () => void {
    userRealtimeStatusListeners.add(listener)
    listener(currentUserRealtimeStatus)
    return () => {
        userRealtimeStatusListeners.delete(listener)
    }
}

function setUserRealtimeStatus(status: ProjectRealtimeStatus): void {
    if (currentUserRealtimeStatus === status) return
    currentUserRealtimeStatus = status
    for (const listener of userRealtimeStatusListeners) listener(status)
}

const projectsChangedListeners = new Set<() => void>()

/** Told when a project came, left or changed its name, whoever did it and wherever. */
export function subscribeProjectsChanged(listener: () => void): () => void {
    projectsChangedListeners.add(listener)
    return () => {
        projectsChangedListeners.delete(listener)
    }
}

function UserRealtimeBridge() {
    const queryClient = useQueryClient()

    useEffect(() => {
        const source = createUserRealtimeClient()
        let stopped = false
        let connectedBefore = false
        let wasDisconnected = false
        const queue = createRealtimeRefreshQueue(async (_key, { full }) => {
            const read = () =>
                queryClient.invalidateQueries({
                    queryKey: notificationQueryKeys.inboxAll(),
                    refetchType: full ? 'all' : 'active',
                })
            if (stopped) return
            await read()
            await wait(notificationSecondLookMs)
            if (!stopped) await read()
        })
        const refresh = (full = false) => queue('notifications', full)

        const unsubscribe = source.subscribe(
            signal => {
                if (signal.kind === 'projects-changed') {
                    for (const listener of projectsChangedListeners) listener()
                    return
                }
                if (signal.kind === 'mentions-changed') {
                    void queryClient.invalidateQueries({
                        queryKey: ['shared-assistant', 'inbox'],
                    })
                    return
                }
                if (signal.kind === 'resync-required') {
                    void refresh(true)
                    return
                }
                void refresh()
            },
            status => {
                setUserRealtimeStatus(status)
                if (status === 'disconnected') {
                    wasDisconnected = true
                    return
                }
                if (!wasDisconnected) return
                wasDisconnected = false
                const first = !connectedBefore
                connectedBefore = true
                if (first && !readBeforeReplay(queryClient, [notificationQueryKeys.inboxAll()]))
                    return
                void refresh(true)
            }
        )

        return () => {
            stopped = true
            unsubscribe()
            source.close()
        }
    }, [queryClient])

    return null
}

function ProjectRealtimeBridge({
    onProjectUpdated,
    projectId,
}: {
    readonly onProjectUpdated?: () => void
    readonly projectId: string
}) {
    const queryClient = useQueryClient()
    // Release hidden project streams immediately (0ms delay) so rapid tab
    // switching across many projects never transiently stacks 6+ streams.
    const visible = usePageVisible(0)
    const [restart, setRestart] = useState(0)
    const onProjectUpdatedRef = useRef(onProjectUpdated)
    onProjectUpdatedRef.current = onProjectUpdated
    const lastCursorRef = useRef<{ projectId: string; cursor: string | null }>({
        projectId,
        cursor: null,
    })
    const hiddenAtRef = useRef<{ projectId: string; at: number | null }>({
        projectId,
        at: null,
    })
    const wasHiddenRef = useRef(false)
    if (lastCursorRef.current.projectId !== projectId) {
        lastCursorRef.current = { projectId, cursor: null }
        hiddenAtRef.current = { projectId, at: null }
        wasHiddenRef.current = false
    }
    useEffect(
        () => subscribeProjectAccessRestoration(projectId, () => setRestart(value => value + 1)),
        [projectId]
    )

    useEffect(() => {
        // Release the project stream while this tab is hidden so tabs on different
        // projects never exhaust the browser's six HTTP/1.1 connections per origin.
        // When the tab returns, it resumes from its last cursor (or hide timestamp)
        // so missed events replay without refetching anything on a quiet tab.
        if (!visible) {
            if (hiddenAtRef.current.at === null) {
                hiddenAtRef.current = { projectId, at: Date.now() }
            }
            wasHiddenRef.current = true
            return
        }
        const resumingFromHidden = wasHiddenRef.current
        wasHiddenRef.current = false
        const resume: ProjectRealtimeResume | undefined = resumingFromHidden
            ? lastCursorRef.current.cursor !== null
                ? { after: lastCursorRef.current.cursor }
                : hiddenAtRef.current.at !== null
                  ? { since: hiddenAtRef.current.at }
                  : undefined
            : undefined
        hiddenAtRef.current = { projectId, at: null }

        const source = createProjectRealtimeClient(projectId, undefined, resume)
        let stopped = false
        let sawInitialStatus = false
        let openedOnce = false
        // Access given back restarts the stream: what was refused must be read again.
        let connectedBefore = restart > 0
        let wasDisconnected = false
        const refresh = createRealtimeRefreshQueue(
            async (key, { full, includePublicationEditors }) => {
                if (stopped) return
                if (key === 'notifications') {
                    // One key per inbox dataset: the panel reads `inbox(projectId)` and the
                    // sidebar bell reads `inbox(null)`, so both are named here through the same
                    // helper instead of two hand-written key arrays.
                    const read = () =>
                        Promise.all(
                            [
                                notificationQueryKeys.inbox(projectId),
                                notificationQueryKeys.inbox(null),
                            ].map(queryKey =>
                                queryClient.invalidateQueries({ queryKey, refetchType: 'active' })
                            )
                        )
                    await read()
                    await wait(notificationSecondLookMs)
                    if (!stopped) await read()
                    return
                }
                const keys: QueryKey[] = projectRefreshKeys(projectId, full ? 'project' : key)
                if (includePublicationEditors)
                    keys.push(projectQueryKeys.publicationEditors(projectId))
                await Promise.all(
                    keys.map(queryKey =>
                        queryClient.invalidateQueries({ queryKey, refetchType: 'active' })
                    )
                )
                await wait(refreshPauseMs)
            }
        )

        const draftChanges = new Map<string, DraftChangeSignal>()
        let draftRefreshTimer: ReturnType<typeof setTimeout> | undefined
        let refreshingDrafts = false
        const refreshDrafts = async () => {
            draftRefreshTimer = undefined
            if (refreshingDrafts || stopped || document.visibilityState === 'hidden') return
            refreshingDrafts = true
            const changes = [...draftChanges.values()]
            draftChanges.clear()
            try {
                await queryClient.invalidateQueries({
                    queryKey: projectQueryKeys.publicationEditors(projectId),
                    predicate: query => {
                        const data = query.state.data as
                            | {
                                  editor?: PublicationEditorState
                                  post?: { id: string }
                                  editors?: readonly PublicationEditorState[]
                              }
                            | undefined
                        return changes.some(
                            change =>
                                query.queryKey[3] === change.publicationId ||
                                (change.sourceChanged && data?.editor?.post.id === change.postId) ||
                                // The post editor (SPEC-013) holds every channel of its post.
                                data?.post?.id === change.postId ||
                                data?.editors?.some(
                                    editor => editor.publication.id === change.publicationId
                                ) === true
                        )
                    },
                })
            } finally {
                refreshingDrafts = false
                if (draftChanges.size > 0 && !stopped) scheduleDraftRefresh()
            }
        }
        const scheduleDraftRefresh = () => {
            if (
                draftRefreshTimer !== undefined ||
                refreshingDrafts ||
                document.visibilityState === 'hidden'
            )
                return
            draftRefreshTimer = setTimeout(() => {
                void refreshDrafts()
            }, 100)
        }
        // Ephemeral `project.draft-changed` signals are not journaled, so an open
        // publication editor must catch up on visibility return. Tabs without an
        // active publication editor query trigger zero reads.
        const refreshActiveEditors = () => {
            const activeEditors = queryClient.getQueryCache().findAll({
                queryKey: projectQueryKeys.publicationEditors(projectId),
                type: 'active',
            })
            if (activeEditors.length === 0) return
            draftChanges.clear()
            void queryClient.invalidateQueries({
                queryKey: projectQueryKeys.publicationEditors(projectId),
                refetchType: 'active',
            })
        }
        if (resumingFromHidden) refreshActiveEditors()

        const unsubscribe = source.subscribe(
            signal => {
                if (signal.kind === 'draft-changed') {
                    const previous = draftChanges.get(signal.change.publicationId)
                    draftChanges.set(signal.change.publicationId, {
                        ...signal.change,
                        sourceChanged:
                            signal.change.sourceChanged || previous?.sourceChanged === true,
                    })
                    scheduleDraftRefresh()
                    return
                }
                if (signal.kind === 'resync-required') {
                    onProjectUpdatedRef.current?.()
                    void refresh('project', true, true)
                    void refresh('notifications', true)
                    return
                }
                if (signal.kind === 'access-revoked' || signal.kind === 'access-changed') {
                    notifyProjectAccessRevocation(projectId)
                    void refresh('project', true)
                    void refresh('notifications', true)
                    return
                }

                lastCursorRef.current = { projectId, cursor: signal.event.cursor }

                if (signal.event.type === 'project.media_previews.updated') {
                    for (const listener of mediaPreviewListeners.get(projectId) ?? []) listener()
                    return
                }
                if (signal.event.type === 'post.pending_quotes.updated') {
                    // Only the post's quotes changed: its text and channels did not.
                    void queryClient.invalidateQueries({
                        queryKey: projectQueryKeys.postPendingQuotes(
                            projectId,
                            signal.event.entity.id
                        ),
                    })
                    return
                }
                if (projectLineEvents.has(signal.event.type)) {
                    onProjectUpdatedRef.current?.()
                }
                if (signal.event.type.startsWith('post_comment.')) {
                    void queryClient.invalidateQueries({ queryKey: ['post-comments', projectId] })
                    void refresh('publications')
                    return
                }
                const resource = eventResource(signal.event.type)
                if (resource === 'project')
                    void refresh(projectEventRefreshScope(signal.event.type))
                else {
                    void refresh('publications', false, true)
                    void refresh('notifications')
                }
            },
            status => {
                if (status === 'disconnected') {
                    // The first synchronous callback carries the initial disconnected state.
                    // A subsequent error before ever opening (e.g. 409 cursor_ahead or 400
                    // clock skew on ?after=/?since=) drops the stale resume state and
                    // reconnects cleanly with a full resync.
                    if (
                        sawInitialStatus &&
                        resumingFromHidden &&
                        !openedOnce &&
                        resume !== undefined
                    ) {
                        lastCursorRef.current = { projectId, cursor: null }
                        hiddenAtRef.current = { projectId, at: null }
                        setRestart(value => value + 1)
                        return
                    }
                    sawInitialStatus = true
                    wasDisconnected = true
                    return
                }
                sawInitialStatus = true
                openedOnce = true
                if (!wasDisconnected) return
                wasDisconnected = false
                const first = !connectedBefore
                connectedBefore = true
                // Returning from hidden resumes from our exact cursor/timestamp on the server,
                // so any missed durable events arrive over the stream without a full refetch.
                if (first && resumingFromHidden) return
                refreshActiveEditors()
                if (
                    first &&
                    !readBeforeReplay(queryClient, projectRefreshKeys(projectId, 'project'))
                )
                    return
                void refresh('project', true, true)
                void refresh('notifications', true)
            }
        )

        return () => {
            stopped = true
            if (draftRefreshTimer !== undefined) clearTimeout(draftRefreshTimer)
            draftChanges.clear()
            unsubscribe()
            source.close()
        }
    }, [projectId, queryClient, restart, visible])

    return null
}

function parseProjectRealtimeEvent(
    data: string,
    expectedProjectId: string | null
): ProjectRealtimeEvent | null {
    const value = parseJsonObject(data)
    if (
        value === null ||
        typeof value.projectId !== 'string' ||
        (expectedProjectId !== null && value.projectId !== expectedProjectId) ||
        value.version !== 1 ||
        typeof value.id !== 'string' ||
        typeof value.cursor !== 'string' ||
        typeof value.type !== 'string' ||
        projectRealtimeEventSubject(value.type) === null ||
        typeof value.occurredAt !== 'number' ||
        !Number.isFinite(value.occurredAt) ||
        !isEntity(value.entity) ||
        !isEmptyPayload(value.payload)
    ) {
        return null
    }

    return {
        id: value.id,
        cursor: value.cursor,
        projectId: value.projectId,
        version: 1,
        type: value.type,
        entity: value.entity,
        occurredAt: value.occurredAt,
        payload: {},
    }
}

function parseJsonObject(data: string): Record<string, unknown> | null {
    try {
        const value: unknown = JSON.parse(data)
        return typeof value === 'object' && value !== null && !Array.isArray(value)
            ? (value as Record<string, unknown>)
            : null
    } catch {
        return null
    }
}

function isEntity(value: unknown): value is { readonly type: string; readonly id: string } {
    if (typeof value !== 'object' || value === null || Array.isArray(value)) return false
    const entity = value as Record<string, unknown>
    return (
        typeof entity.type === 'string' &&
        entity.type.length > 0 &&
        typeof entity.id === 'string' &&
        entity.id.length > 0
    )
}

function isEmptyPayload(value: unknown): value is Record<string, never> {
    return (
        typeof value === 'object' &&
        value !== null &&
        !Array.isArray(value) &&
        Object.keys(value).length === 0
    )
}

function eventResource(type: string): 'project' | 'publications' {
    if (type.startsWith('publication') || type.startsWith('post.')) return 'publications'
    return 'project'
}

async function wait(milliseconds: number): Promise<void> {
    if (milliseconds <= 0) return
    await new Promise<void>(resolve => setTimeout(resolve, milliseconds))
}
