import type { PublicationEditorState } from '@postdot/client'
import { QueryClient, QueryClientProvider, useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef, useState, type ReactNode } from 'react'

import { projectRefreshKeys, projectEventRefreshScope } from './project-query-invalidation'
import { notificationQueryKeys, projectQueryKeys } from './project-query-keys'
import { createRealtimeRefreshQueue } from './realtime-refresh'
export { projectQueryKeys } from './project-query-keys'

const projectRealtimeEventTypes = [
    'project.lifecycle_updated',
    'project.created',
    'project.timezone_updated',
    'project.media_previews.updated',
    'channel.created',
    'channel.renamed',
    'channel.archived',
    'channel.restored',
    'channel.deleted',
    'channel.profile_draft.created',
    'channel.profile_draft.updated',
    'channel.profile_activated',
    'post.created',
    'post.source.updated',
    'post.pending_quotes.updated',
    'publication.created',
    'publication.destination_confirmed',
    'publication.profile_assessed',
    'publication_first_comment.requested',
    'publication_first_comment.enabled',
    'publication_first_comment.cancelled',
    'publication_first_comment.armed',
    'publication_first_comment.failed',
    'publication_first_comment.suspended',
    'publication_first_comment.started',
    'publication_first_comment.sent',
    'publication_first_comment.ambiguous',
    'publication_first_comment.recovered',
    'publication.approval_requested',
    'publication.approval_approved',
    'publication.approval_rejected',
    'publication.approval_superseded',
    'publication.draft.rebased',
    'publication.target_promoted',
    'publication.ready',
    'publication.published',
    'publication.edit_updated',
    'publication.edit_failed',
    'publication.edit_uncertain',
    'publication.platform_action_reviewed',
    'publication_reply.ambiguous',
    'publication.like_updated',
    'publication.like_failed',
    'publication.like_uncertain',
    'publication.like_reconciled',
    'publication.repost_updated',
    'publication.repost_failed',
    'publication.repost_uncertain',
    'publication.repost_reconciled',
    'publication.pin_updated',
    'publication.pin_reconciled',
    'publication.pin_failed',
    'publication.pin_uncertain',
    'publication.removed',
    'publication.removal_failed',
    'publication.removal_ambiguous',
    'publication.reconciled',
    'publication.retry_requested',
    'publication.rescheduled',
    'publication.cancelled',
    'publication.execution.claimed',
    'publication.execution.effect_started',
    'publication.execution.succeeded',
    'publication.execution.deferred',
    'publication.execution.retry_scheduled',
    'publication.execution.failed',
    'publication.execution.ambiguous',
    'publication.execution.claim_recovered',
    'publication.execution.ambiguity_recovered',
    'publication.execution.cancelled',
    'publisher.connected',
    'publisher.disconnected',
    'project_tag.created',
    'project_tag.renamed',
    'project_tag.archived',
    'project_tag.restored',
    'publication.tags_replaced',
] as const

export type ProjectRealtimeEventType = (typeof projectRealtimeEventTypes)[number]

export interface ProjectRealtimeEvent {
    readonly id: string
    readonly cursor: string
    readonly projectId: string
    readonly version: 1
    readonly type: ProjectRealtimeEventType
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
    init: { readonly withCredentials: boolean }
) => ProjectRealtimeEventSourceLike

/**
 * How long a reconnect waits for the stream to settle before re-reading what it missed.
 * One pass, not a ladder: each invalidation refetches every active query under the key, so
 * the previous `[0, 80, 240, 800]` ladder sent the same GET four times per dataset (five
 * `/publications` reads and six `/notifications` reads on one Overview load).
 */
const reconnectSettleDelay = 80

export class BrowserProjectRealtimeEventSource implements ProjectRealtimeEventSource {
    private readonly listeners = new Set<(signal: ProjectRealtimeSignal) => void>()
    private readonly statusListeners = new Set<(status: ProjectRealtimeStatus) => void>()
    private readonly eventSource: ProjectRealtimeEventSourceLike
    private closed = false
    private status: ProjectRealtimeStatus = 'disconnected'

    constructor(
        private readonly projectId: string,
        eventSourceFactory: ProjectRealtimeEventSourceFactory = createBrowserEventSource
    ) {
        this.eventSource = eventSourceFactory(
            `/api/projects/${encodeURIComponent(projectId)}/events`,
            { withCredentials: true }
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
    eventSourceFactory?: ProjectRealtimeEventSourceFactory
): ProjectRealtimeEventSource {
    return new BrowserProjectRealtimeEventSource(projectId, eventSourceFactory)
}

export function createUserRealtimeClient(
    eventSourceFactory: ProjectRealtimeEventSourceFactory = createBrowserEventSource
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
        this.eventSource.addEventListener('user.mentions-changed', () => {
            for (const listener of this.listeners) listener({ kind: 'mentions-changed' })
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

function UserRealtimeBridge() {
    const queryClient = useQueryClient()

    useEffect(() => {
        const source = createUserRealtimeClient()
        let stopped = false
        let wasDisconnected = false
        let pendingRefresh: Promise<void> | undefined

        const refresh = (full = false): Promise<void> => {
            if (pendingRefresh !== undefined) return pendingRefresh

            pendingRefresh = (async () => {
                // One pass per signal. Every notification event invalidates its own dataset when
                // it arrives, so repeating the invalidation on a delay ladder only repeated the
                // same GET; a reconnect still waits for the stream to settle first.
                if (full) await wait(reconnectSettleDelay)
                if (stopped) return
                await queryClient.invalidateQueries({
                    queryKey: notificationQueryKeys.inboxAll(),
                    refetchType: full ? 'all' : 'active',
                })
            })().finally(() => {
                pendingRefresh = undefined
            })

            return pendingRefresh
        }

        const unsubscribe = source.subscribe(
            signal => {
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
                void refresh(true)
            }
        )

        return () => {
            stopped = true
            unsubscribe()
            source.close()
            pendingRefresh = undefined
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
    const [restart, setRestart] = useState(0)
    const onProjectUpdatedRef = useRef(onProjectUpdated)
    onProjectUpdatedRef.current = onProjectUpdated
    useEffect(
        () => subscribeProjectAccessRestoration(projectId, () => setRestart(value => value + 1)),
        [projectId]
    )

    useEffect(() => {
        const source = createProjectRealtimeClient(projectId)
        let stopped = false
        let wasDisconnected = false
        // Every read this page performs happens after this moment, so a replayed event older
        // than it is already reflected in the data on screen. The two-second margin absorbs
        // clock skew between the server's `occurredAt` and this browser.
        const readsStartedAt = Date.now()
        const replayMarginMs = 2_000
        const refresh = createRealtimeRefreshQueue(
            async (key, { full, includePublicationEditors }) => {
                // Settle once, then invalidate once. The ladder of delays this replaces sent the
                // same GET four times for every key it touched (see `reconnectSettleDelay`).
                if (full) await wait(reconnectSettleDelay)
                if (stopped) return
                if (key !== 'notifications') {
                    const invalidations = projectRefreshKeys(projectId, full ? 'project' : key).map(
                        queryKey =>
                            queryClient.invalidateQueries({ queryKey, refetchType: 'active' })
                    )
                    if (includePublicationEditors) {
                        invalidations.push(
                            queryClient.invalidateQueries({
                                queryKey: projectQueryKeys.publicationEditors(projectId),
                                refetchType: 'active',
                            })
                        )
                    }
                    await Promise.all(invalidations)
                } else {
                    await queryClient.invalidateQueries({
                        queryKey: notificationQueryKeys.inbox(projectId),
                        refetchType: 'active',
                    })
                }
            },
            // A startup burst of channel and publication events used to run one full
            // invalidation per event. Merge the burst into one pass.
            { settleMs: 120 }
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
        const refreshVisibleEditors = () => {
            if (document.visibilityState === 'hidden') return
            draftChanges.clear()
            void queryClient.invalidateQueries({
                queryKey: projectQueryKeys.publicationEditors(projectId),
            })
        }
        document.addEventListener('visibilitychange', refreshVisibleEditors)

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
                // The stream replays recent journal entries when it opens. An entry that
                // happened before this page's first read cannot change what that read returned,
                // so re-reading for it only duplicates the request.
                if (signal.event.occurredAt < readsStartedAt - replayMarginMs) return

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
                if (signal.event.type === 'project.timezone_updated') {
                    onProjectUpdatedRef.current?.()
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
                    wasDisconnected = true
                    return
                }
                void queryClient.invalidateQueries({
                    queryKey: projectQueryKeys.publicationEditors(projectId),
                })
                if (!wasDisconnected) return
                wasDisconnected = false
                void refresh('project', true, true)
                void refresh('notifications', true)
            }
        )

        return () => {
            stopped = true
            document.removeEventListener('visibilitychange', refreshVisibleEditors)
            if (draftRefreshTimer !== undefined) clearTimeout(draftRefreshTimer)
            draftChanges.clear()
            unsubscribe()
            source.close()
        }
    }, [projectId, queryClient, restart])

    return null
}

function createBrowserEventSource(url: string, init: { readonly withCredentials: boolean }) {
    return new EventSource(url, init)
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
        !projectRealtimeEventTypes.includes(value.type as ProjectRealtimeEventType) ||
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
        type: value.type as ProjectRealtimeEventType,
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

function eventResource(type: ProjectRealtimeEventType): 'project' | 'publications' {
    if (type.startsWith('publication') || type.startsWith('post.')) return 'publications'
    return 'project'
}

async function wait(milliseconds: number): Promise<void> {
    if (milliseconds <= 0) return
    await new Promise<void>(resolve => setTimeout(resolve, milliseconds))
}
