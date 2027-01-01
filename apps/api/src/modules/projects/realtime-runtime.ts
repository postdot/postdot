export interface RealtimeHub {
    waitForChange(projectId: string, signal: AbortSignal): Promise<void>
    /**
     * Registers a listener that runs when the runtime stops.
     *
     * The listener runs at once when the runtime has already stopped, so a
     * stream opened after the shutdown never waits for a wakeup that cannot
     * come. The returned function removes the listener.
     */
    subscribeShutdown?(listener: () => void): () => void
}

export interface DraftChangeSignal {
    readonly projectId: string
    readonly postId: string
    readonly publicationId: string
    readonly sourceChanged: boolean
}

export interface ProjectRealtimeHub extends RealtimeHub {
    subscribeDraftChanges?(
        projectId: string,
        listener: (change: DraftChangeSignal) => void
    ): () => void
    publishDraftChange?(change: DraftChangeSignal): void
}
/** A key's first authenticated call, carried to the owner's user stream only. */
export interface ApiKeyUsedSignal {
    readonly userId: string
    readonly keyId: string
    readonly clientName: string
    readonly firstUsedAt: number
    readonly lastUsedAt: number
}

export interface UserRealtimeHub extends RealtimeHub {
    subscribeApiKeyUsed?(userId: string, listener: (signal: ApiKeyUsedSignal) => void): () => void
    publishApiKeyUsed?(signal: ApiKeyUsedSignal): void
    subscribeInboxChanged?(userId: string, listener: () => void): () => void
    publishInboxChanged?(userId: string): void
    subscribeMentionsChanged?(userId: string, listener: () => void): () => void
    publishMentionsChanged?(userIds: readonly string[]): void
}

export interface ProjectRealtimeRuntime {
    readonly hub: ProjectRealtimeHub
    readonly userHub: UserRealtimeHub
    /** Never rejects: failures are reported through `onError`. */
    publish(projectIds: readonly string[]): Promise<void>
    publishUsers(userIds: readonly string[]): void
    /**
     * Wakes every waiting stream so it rereads the durable journal: used when
     * cross-instance signals may have been missed (ADR-097 §7).
     */
    wakeAll(): void
    /**
     * Ends every open project and user SSE stream immediately, without waiting
     * for in-flight background publishes to drain.
     */
    closeStreams(): void
    stop(): Promise<void>
}

export interface ProjectRealtimeRuntimeOptions {
    readonly onProjectsChanged?: (projectIds: readonly string[]) => void | Promise<void>
    readonly resolveUserIdsForProjects?: (
        projectIds: readonly string[]
    ) => Promise<readonly string[]>
    readonly onError?: (error: unknown) => void
}

interface Waiter {
    readonly resolve: () => void
}

/**
 * Process-local wakeup hub for the durable project event stream.
 *
 * The database layer calls publish only after an audit-event transaction has
 * committed. The hub carries no facts and is never the source of truth: an
 * SSE stream always rereads its project's durable journal after this signal.
 */
export function createProjectRealtimeRuntime(
    options: ProjectRealtimeRuntimeOptions = {}
): ProjectRealtimeRuntime {
    const draftListeners = new Map<string, Set<(change: DraftChangeSignal) => void>>()
    const apiKeyListeners = new Map<string, Set<(signal: ApiKeyUsedSignal) => void>>()
    const inboxListeners = new Map<string, Set<() => void>>()
    const mentionsListeners = new Map<string, Set<() => void>>()
    const projectWaiters = new Map<string, Set<Waiter>>()
    const userWaiters = new Map<string, Set<Waiter>>()
    const shutdownListeners = new Set<() => void>()
    let stopped = false
    const pendingPublishes = new Set<Promise<void>>()

    function removeWaiter(
        waiterMap: Map<string, Set<Waiter>>,
        scopeId: string,
        waiter: Waiter
    ): void {
        const scopedWaiters = waiterMap.get(scopeId)
        if (scopedWaiters === undefined) return
        scopedWaiters.delete(waiter)
        if (scopedWaiters.size === 0) waiterMap.delete(scopeId)
    }

    function waitForChange(
        waiterMap: Map<string, Set<Waiter>>,
        scopeId: string,
        signal: AbortSignal
    ): Promise<void> {
        if (stopped || signal.aborted) return Promise.resolve()

        return new Promise(resolve => {
            const waiter: Waiter = {
                resolve: () => {
                    signal.removeEventListener('abort', onAbort)
                    removeWaiter(waiterMap, scopeId, waiter)
                    resolve()
                },
            }
            const onAbort = () => waiter.resolve()
            const scopedWaiters = waiterMap.get(scopeId) ?? new Set<Waiter>()
            scopedWaiters.add(waiter)
            waiterMap.set(scopeId, scopedWaiters)
            signal.addEventListener('abort', onAbort, { once: true })
        })
    }

    function notify(waiterMap: Map<string, Set<Waiter>>, scopeIds: readonly string[]): void {
        for (const scopeId of scopeIds) {
            const scopedWaiters = waiterMap.get(scopeId)
            if (scopedWaiters === undefined) continue
            for (const waiter of scopedWaiters) waiter.resolve()
        }
    }

    async function resolveUserIds(projectIds: readonly string[]): Promise<readonly string[]> {
        if (options.resolveUserIdsForProjects === undefined) return []
        try {
            return [
                ...new Set(
                    (await options.resolveUserIdsForProjects(projectIds)).filter(
                        userId => userId.length > 0
                    )
                ),
            ]
        } catch (error) {
            reportError(error)
            return []
        }
    }

    function reportError(error: unknown): void {
        try {
            options.onError?.(error)
        } catch (reportingError) {
            console.error('[postdot-realtime] error handler failed', reportingError)
        }
    }

    function subscribeShutdown(listener: () => void): () => void {
        if (stopped) {
            listener()
            return () => {}
        }
        shutdownListeners.add(listener)
        return () => {
            shutdownListeners.delete(listener)
        }
    }

    function notifyShutdown(): void {
        const listeners = [...shutdownListeners]
        shutdownListeners.clear()
        for (const listener of listeners) {
            try {
                listener()
            } catch (error) {
                reportError(error)
            }
        }
    }

    function publish(projectIds: readonly string[]): Promise<void> {
        const pending = broadcast(projectIds)
        pendingPublishes.add(pending)
        void pending.then(
            () => pendingPublishes.delete(pending),
            () => pendingPublishes.delete(pending)
        )
        return pending
    }

    async function broadcast(projectIds: readonly string[]): Promise<void> {
        if (stopped) return
        const uniqueProjectIds = [...new Set(projectIds.filter(projectId => projectId.length > 0))]
        if (uniqueProjectIds.length === 0) return

        try {
            await options.onProjectsChanged?.(uniqueProjectIds)
        } catch (error) {
            reportError(error)
        }
        notify(projectWaiters, uniqueProjectIds)
        try {
            notify(userWaiters, await resolveUserIds(uniqueProjectIds))
        } catch (error) {
            reportError(error)
        }
    }

    function publishUsers(userIds: readonly string[]): void {
        if (stopped) return
        const uniqueUserIds = [...new Set(userIds.filter(userId => userId.length > 0))]
        if (uniqueUserIds.length === 0) return
        notify(userWaiters, uniqueUserIds)
    }

    function wakeAll(): void {
        if (stopped) return
        notify(projectWaiters, [...projectWaiters.keys()])
        notify(userWaiters, [...userWaiters.keys()])
    }

    function closeStreams(): void {
        stopped = true
        // The served streams are told first. A stream that waits for a wakeup
        // must end before its waiter is resolved, or it would read the journal
        // again and wait for a change that is never published.
        notifyShutdown()
        draftListeners.clear()
        apiKeyListeners.clear()
        inboxListeners.clear()
        mentionsListeners.clear()
        for (const [projectId, waiters] of projectWaiters) {
            for (const waiter of waiters) waiter.resolve()
            projectWaiters.delete(projectId)
        }
        for (const [userId, waiters] of userWaiters) {
            for (const waiter of waiters) waiter.resolve()
            userWaiters.delete(userId)
        }
    }

    async function stop(): Promise<void> {
        closeStreams()
        await Promise.all(pendingPublishes)
    }

    return {
        hub: {
            subscribeDraftChanges: (projectId, listener) => {
                const listeners = draftListeners.get(projectId) ?? new Set()
                listeners.add(listener)
                draftListeners.set(projectId, listeners)
                return () => {
                    listeners.delete(listener)
                    if (listeners.size === 0) draftListeners.delete(projectId)
                }
            },
            publishDraftChange: change => {
                if (stopped) return
                for (const listener of draftListeners.get(change.projectId) ?? []) {
                    try {
                        listener(change)
                    } catch (error) {
                        reportError(error)
                    }
                }
                notify(projectWaiters, [change.projectId])
            },
            waitForChange: (projectId, signal) => waitForChange(projectWaiters, projectId, signal),
            subscribeShutdown,
        },
        userHub: {
            waitForChange: (userId, signal) => waitForChange(userWaiters, userId, signal),
            subscribeShutdown,
            subscribeApiKeyUsed: (userId, listener) => {
                const listeners = apiKeyListeners.get(userId) ?? new Set()
                listeners.add(listener)
                apiKeyListeners.set(userId, listeners)
                return () => {
                    listeners.delete(listener)
                    if (listeners.size === 0) apiKeyListeners.delete(userId)
                }
            },
            subscribeInboxChanged: (userId, listener) => {
                const listeners = inboxListeners.get(userId) ?? new Set()
                listeners.add(listener)
                inboxListeners.set(userId, listeners)
                return () => {
                    listeners.delete(listener)
                    if (listeners.size === 0) inboxListeners.delete(userId)
                }
            },
            publishInboxChanged: userId => {
                if (stopped) return
                for (const listener of inboxListeners.get(userId) ?? []) {
                    try {
                        listener()
                    } catch (error) {
                        reportError(error)
                    }
                }
                notify(userWaiters, [userId])
            },
            subscribeMentionsChanged: (userId, listener) => {
                const listeners = mentionsListeners.get(userId) ?? new Set()
                listeners.add(listener)
                mentionsListeners.set(userId, listeners)
                return () => {
                    listeners.delete(listener)
                    if (listeners.size === 0) mentionsListeners.delete(userId)
                }
            },
            publishMentionsChanged: userIds => {
                if (stopped) return
                const unique = [...new Set(userIds.filter(userId => userId.length > 0))]
                for (const userId of unique) {
                    for (const listener of mentionsListeners.get(userId) ?? []) {
                        try {
                            listener()
                        } catch (error) {
                            reportError(error)
                        }
                    }
                }
                notify(userWaiters, unique)
            },
            publishApiKeyUsed: signal => {
                if (stopped) return
                for (const listener of apiKeyListeners.get(signal.userId) ?? []) {
                    try {
                        listener(signal)
                    } catch (error) {
                        reportError(error)
                    }
                }
                notify(userWaiters, [signal.userId])
            },
        },
        publish,
        publishUsers,
        wakeAll,
        closeStreams,
        stop,
    }
}
