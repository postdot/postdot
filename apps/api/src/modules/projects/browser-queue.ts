import { randomUUID } from 'node:crypto'

/**
 * The browser start queue (SPEC-022 PR 5).
 *
 * Six live browser sessions per installation, two per project, two per person,
 * sixteen waiting, thirty seconds at most. A person who asks for a seventh
 * browser waits with a position instead of meeting a spinner or a bare error,
 * and can cancel: the request leaves the queue, nothing starts.
 *
 * The queue counts *starts*, not commands. A session that is already live is
 * only touched, so typing into a page never competes for a slot. A slot is
 * released when someone signs out (the archive is gone) and by the idle clock
 * that mirrors the sidecar closing an unused page, so a slot cannot leak
 * forever because a tab was closed without telling anybody.
 *
 * Positions are 0 when a caller may start, 1 or more while waiting.
 */

export const browserQueueLimits = {
    /** Live sessions in this installation. */
    maxLive: 6,
    /** Live sessions for one project. */
    maxLivePerProject: 2,
    /** Live sessions for one person, across projects. */
    maxLivePerPerson: 2,
    /** Requests allowed to wait at once. */
    maxWaiting: 16,
    /** How long a request may wait before the browser reports itself busy. */
    maxWaitMs: 30_000,
    /** Idle time after which a slot is released, mirroring the sidecar page close. */
    liveIdleMs: 5 * 60_000,
} as const

export type BrowserQueueRequestState = 'ready' | 'queued' | 'busy'
export type BrowserQueueTicketState = 'ready' | 'queued' | 'live' | 'cancelled' | 'busy'

export interface BrowserQueuePosition {
    /** 1-based place in line; 0 once a slot is held. */
    readonly position: number
    readonly waiting: number
    readonly maxWaitMs: number
    /** Milliseconds left to wait; the full window once a slot is held. */
    readonly waitMsRemaining: number
}

export interface BrowserQueueRequestResult extends BrowserQueuePosition {
    readonly state: BrowserQueueRequestState
    /** Opaque handle for status, claim and cancel. Absent when the queue is full. */
    readonly ticket?: string
}

export interface BrowserQueueTicketStatus extends BrowserQueuePosition {
    readonly state: BrowserQueueTicketState
    readonly ticket: string
}

export interface BrowserQueueSnapshot {
    readonly live: number
    readonly waiting: number
    readonly maxLive: number
    readonly maxWaiting: number
    readonly maxWaitMs: number
}

export interface BrowserSessionQueue {
    request(input: {
        readonly projectId: string
        readonly userId: string
        readonly profile: string
    }): BrowserQueueRequestResult
    /** Turns a held slot into a live one after the session started. */
    claim(ticket: string): BrowserQueueTicketState | null
    status(ticket: string): BrowserQueueTicketStatus | null
    /**
     * Cancels a waiting start. When an actor is given, the ticket must belong
     * to that project and have been requested by that person, so one editor
     * cannot cancel another project's (or another person's) start.
     */
    cancel(
        ticket: string,
        actor?: { readonly projectId: string; readonly userId: string }
    ): BrowserQueueTicketState | null
    /** Frees a slot: a sign-out, a closed page or a failed start. */
    release(ticket: string): void
    /** Records use of a held session so its slot is not reclaimed as idle. */
    touch(ticket: string): void
    /**
     * The ticket of a session that already holds a slot for this project and
     * profile, when one does. A second viewer or a repeated start reuses that
     * slot instead of taking a new one: the queue counts starts, not views.
     */
    liveTicketFor(projectId: string, profile: string): string | undefined
    /** The project a ticket was issued for, so a status lookup cannot cross projects. */
    projectOf(ticket: string): string | undefined
    /** The person who requested a ticket, so only they can cancel or poll it. */
    requesterOf(ticket: string): string | undefined
    releaseProject(projectId: string): void
    snapshot(): BrowserQueueSnapshot
}

/** `ready` holds a slot that has not started yet, `live` one that has. */
type EntryState = 'waiting' | 'ready' | 'live' | 'cancelled'

interface QueueEntry {
    readonly ticket: string
    readonly projectId: string
    readonly userId: string
    readonly profile: string
    state: EntryState
    readonly enqueuedAt: number
    lastTouchedAt: number
}

export function createBrowserSessionQueue(
    options: {
        readonly now?: () => number
        readonly maxLive?: number
        readonly maxLivePerProject?: number
        readonly maxLivePerPerson?: number
        readonly maxWaiting?: number
        readonly maxWaitMs?: number
        readonly liveIdleMs?: number
    } = {}
): BrowserSessionQueue {
    const now = options.now ?? Date.now
    const maxLive = options.maxLive ?? browserQueueLimits.maxLive
    const maxLivePerProject = options.maxLivePerProject ?? browserQueueLimits.maxLivePerProject
    const maxLivePerPerson = options.maxLivePerPerson ?? browserQueueLimits.maxLivePerPerson
    const maxWaiting = options.maxWaiting ?? browserQueueLimits.maxWaiting
    const maxWaitMs = options.maxWaitMs ?? browserQueueLimits.maxWaitMs
    const liveIdleMs = options.liveIdleMs ?? browserQueueLimits.liveIdleMs
    const entries = new Map<string, QueueEntry>()

    /**
     * Drops what can no longer start: a live session nobody touched within the
     * idle window, and a request that waited past its deadline.
     */
    function prune(at: number) {
        for (const entry of entries.values()) {
            if (entry.state === 'live' && at - entry.lastTouchedAt >= liveIdleMs) {
                entries.delete(entry.ticket)
                continue
            }
            // A reserved slot nobody claimed within the wait window lapses,
            // so a start that died halfway cannot hold a slot forever.
            if (
                (entry.state === 'waiting' || entry.state === 'ready') &&
                at - entry.enqueuedAt >= maxWaitMs
            ) {
                entry.state = 'cancelled'
                continue
            }
            // A settled request is forgotten once its window has passed, so
            // the map stays bounded by the live and waiting counts.
            if (entry.state === 'cancelled' && at - entry.enqueuedAt >= maxWaitMs) {
                entries.delete(entry.ticket)
            }
        }
    }

    /** Held slots: started and reserved alike, so two callers never share one. */
    function heldEntries(): QueueEntry[] {
        return [...entries.values()].filter(
            entry => entry.state === 'live' || entry.state === 'ready'
        )
    }

    function waitingEntries(): QueueEntry[] {
        return [...entries.values()]
            .filter(entry => entry.state === 'waiting')
            .sort((left, right) => left.enqueuedAt - right.enqueuedAt)
    }

    function positionOf(entry: QueueEntry): number {
        if (entry.state !== 'waiting') return 0
        const index = waitingEntries().findIndex(candidate => candidate.ticket === entry.ticket)
        return index < 0 ? 0 : index + 1
    }

    function hasRoomFor(projectId: string, userId: string): boolean {
        const held = heldEntries()
        if (held.length >= maxLive) return false
        if (held.filter(entry => entry.projectId === projectId).length >= maxLivePerProject)
            return false
        if (held.filter(entry => entry.userId === userId).length >= maxLivePerPerson) return false
        return true
    }

    function waitWindow(entry: QueueEntry, at: number) {
        return Math.max(0, maxWaitMs - (at - entry.enqueuedAt))
    }

    function position(entry: QueueEntry, at: number): BrowserQueuePosition {
        return {
            position: positionOf(entry),
            waiting: waitingEntries().length,
            maxWaitMs,
            waitMsRemaining: waitWindow(entry, at),
        }
    }

    function request(input: {
        readonly projectId: string
        readonly userId: string
        readonly profile: string
    }): BrowserQueueRequestResult {
        const at = now()
        prune(at)
        promote()
        if (hasRoomFor(input.projectId, input.userId)) {
            const entry: QueueEntry = {
                ticket: randomUUID(),
                projectId: input.projectId,
                userId: input.userId,
                profile: input.profile,
                state: 'ready',
                enqueuedAt: at,
                lastTouchedAt: at,
            }
            entries.set(entry.ticket, entry)
            return { state: 'ready', ticket: entry.ticket, ...position(entry, at) }
        }
        const waiting = waitingEntries().length
        if (waiting >= maxWaiting) {
            return {
                state: 'busy',
                position: 0,
                waiting,
                maxWaitMs,
                waitMsRemaining: 0,
            }
        }
        const entry: QueueEntry = {
            ticket: randomUUID(),
            projectId: input.projectId,
            userId: input.userId,
            profile: input.profile,
            state: 'waiting',
            enqueuedAt: at,
            lastTouchedAt: at,
        }
        entries.set(entry.ticket, entry)
        return { state: 'queued', ticket: entry.ticket, ...position(entry, at) }
    }

    /**
     * Gives a held slot to the head of the line once capacity allows. A head
     * waiting on a per-project cap leaves the slot to a project that can use
     * it rather than blocking every project.
     */
    function promote() {
        for (const entry of waitingEntries()) {
            if (!hasRoomFor(entry.projectId, entry.userId)) continue
            entry.state = 'ready'
        }
    }

    function status(ticket: string): BrowserQueueTicketStatus | null {
        const at = now()
        prune(at)
        const entry = entries.get(ticket)
        if (entry === undefined) return null
        if (entry.state === 'ready' || entry.state === 'waiting') promote()
        const current = entries.get(ticket)
        if (current === undefined) return null
        const state: BrowserQueueTicketState =
            current.state === 'waiting'
                ? 'queued'
                : current.state === 'cancelled'
                  ? 'busy'
                  : current.state
        return { ticket, state, ...position(current, at) }
    }

    function claim(ticket: string): BrowserQueueTicketState | null {
        const at = now()
        prune(at)
        const entry = entries.get(ticket)
        if (entry === undefined) return null
        if (entry.state === 'cancelled') return 'cancelled'
        if (entry.state === 'live') return 'live'
        if (entry.state === 'waiting') {
            if (!hasRoomFor(entry.projectId, entry.userId)) return 'queued'
            entry.state = 'ready'
        }
        entry.state = 'live'
        entry.lastTouchedAt = at
        return 'live'
    }

    function cancel(
        ticket: string,
        actor?: { readonly projectId: string; readonly userId: string }
    ): BrowserQueueTicketState | null {
        const at = now()
        prune(at)
        const entry = entries.get(ticket)
        if (entry === undefined) return null
        if (
            actor !== undefined &&
            (entry.projectId !== actor.projectId || entry.userId !== actor.userId)
        ) {
            return null
        }
        // A live session is signed out through the sign-out route, not by
        // cancelling a start; cancel only removes a request that never started.
        if (entry.state === 'live') return 'live'
        entry.state = 'cancelled'
        promote()
        return 'cancelled'
    }

    function release(ticket: string) {
        if (!entries.delete(ticket)) return
        promote()
    }

    function touch(ticket: string) {
        const entry = entries.get(ticket)
        if (entry === undefined || (entry.state !== 'live' && entry.state !== 'ready')) return
        entry.lastTouchedAt = now()
    }

    function liveTicketFor(projectId: string, profile: string): string | undefined {
        prune(now())
        promote()
        return heldEntries().find(
            entry => entry.projectId === projectId && entry.profile === profile
        )?.ticket
    }

    function projectOf(ticket: string): string | undefined {
        return entries.get(ticket)?.projectId
    }

    function requesterOf(ticket: string): string | undefined {
        return entries.get(ticket)?.userId
    }

    function releaseProject(projectId: string) {
        const dropped = [...entries.values()].filter(entry => entry.projectId === projectId)
        for (const entry of dropped) entries.delete(entry.ticket)
        if (dropped.length > 0) promote()
    }

    return {
        request,
        claim,
        status,
        cancel,
        release,
        touch,
        liveTicketFor,
        projectOf,
        requesterOf,
        releaseProject,
        snapshot(): BrowserQueueSnapshot {
            const at = now()
            prune(at)
            return {
                live: heldEntries().length,
                waiting: waitingEntries().length,
                maxLive,
                maxWaiting,
                maxWaitMs,
            }
        },
    }
}
