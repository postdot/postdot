import type { DatabaseHandle } from './client'

/** The most tabs one set may hold; opening beyond it evicts the least recently active tab. */
export const browserTabSetLimit = 12
/** The most URLs retained per tab, newest first when read back in visit order. */
export const browserTabUrlLimit = 20
/** How long navigation writes coalesce before they reach the database. */
export const browserTabWriteDebounceMs = 1_000

/**
 * One tab strip. A conversation keeps its own strip; a pane opened outside
 * any conversation uses the project strip. Both ride on the same per-project
 * browser session, so both are signed in to the same sites.
 */
export type BrowserTabScope =
    | { readonly kind: 'project'; readonly projectId: string }
    | { readonly kind: 'conversation'; readonly userId: string; readonly conversationId: string }

export interface BrowserTabRecord {
    readonly ordinal: number
    readonly url: string
    readonly title: string
    readonly lastActiveAt: number
    readonly createdAt: number
    readonly updatedAt: number
}

export interface BrowserTabVisit {
    readonly position: number
    readonly url: string
    readonly title: string
    readonly createdAt: number
}

export interface BrowserTabSet {
    readonly scopeKind: 'conversation' | 'project'
    readonly scopeId: string
    /**
     * The project this set is bound to. A conversation set has none until its
     * first tab opens; afterwards the binding never changes, so one
     * conversation can never quietly move to another project's session.
     */
    readonly projectId: string | null
    readonly userId: string | null
    readonly activeOrdinal: number | null
    readonly tabs: readonly BrowserTabRecord[]
    readonly updatedAt: number | null
}

export class BrowserTabProjectMismatchError extends Error {
    readonly code = 'BROWSER_TAB_PROJECT_MISMATCH'

    constructor() {
        super('This browser tab set already belongs to another project')
        this.name = 'BrowserTabProjectMismatchError'
    }
}

interface ViewRow {
    readonly scopeKind: 'conversation' | 'project'
    readonly scopeId: string
    readonly projectId: string | null
    readonly userId: string | null
    readonly activeOrdinal: number | null
    readonly updatedAt: number
}

interface TabRow {
    readonly ordinal: number
    readonly url: string
    readonly title: string
    readonly lastActiveAt: number
    readonly createdAt: number
    readonly updatedAt: number
}

interface VisitRow {
    readonly position: number
    readonly url: string
    readonly title: string
    readonly createdAt: number
}

const maxUrlLength = 2_048
const maxTitleLength = 500

function scopeParts(scope: BrowserTabScope): {
    readonly scopeKind: 'conversation' | 'project'
    readonly scopeId: string
    readonly userId: string | null
} {
    return scope.kind === 'project'
        ? { scopeKind: 'project', scopeId: scope.projectId, userId: null }
        : { scopeKind: 'conversation', scopeId: scope.conversationId, userId: scope.userId }
}

function toTab(row: TabRow): BrowserTabRecord {
    return {
        ordinal: Number(row.ordinal),
        url: row.url,
        title: row.title,
        lastActiveAt: Number(row.lastActiveAt),
        createdAt: Number(row.createdAt),
        updatedAt: Number(row.updatedAt),
    }
}

/**
 * Browser tab records (SPEC-022 PR 3). Tabs are records, not processes: the
 * strip is restored from these rows days later, and a tab becomes a real
 * page only when it is activated. Writes happen on open, navigation, close
 * and activate; high-frequency navigation writes coalesce through
 * {@link createBrowserTabRecorder} so a typing burst costs one write.
 */
export function createBrowserTabStore(database: DatabaseHandle, now = Date.now) {
    const sql = database.sql

    const readView = sql.statement<ViewRow, [string, string]>(`
        select scope_kind as "scopeKind", scope_id as "scopeId", project_id as "projectId",
               user_id as "userId", active_ordinal as "activeOrdinal", updated_at as "updatedAt"
        from browser_views
        where scope_kind = ?1 and scope_id = ?2
    `)
    const insertView = sql.statement<void, [string, string, string | null, string | null, number]>(`
        insert into browser_views (scope_kind, scope_id, project_id, user_id, active_ordinal, updated_at)
        values (?1, ?2, ?3, ?4, null, ?5)
        on conflict (scope_kind, scope_id) do nothing
    `)
    const bindView = sql.statement<void, [string, number, string, string]>(`
        update browser_views set project_id = ?1, updated_at = ?2
        where scope_kind = ?3 and scope_id = ?4 and project_id is null
    `)
    const setActive = sql.statement<void, [number | null, number, string, string]>(`
        update browser_views set active_ordinal = ?1, updated_at = ?2
        where scope_kind = ?3 and scope_id = ?4
    `)
    const touchView = sql.statement<void, [number, string, string]>(`
        update browser_views set updated_at = ?1 where scope_kind = ?2 and scope_id = ?3
    `)
    const readTabs = sql.statement<TabRow, [string, string]>(`
        select ordinal, url, title, last_active_at as "lastActiveAt",
               created_at as "createdAt", updated_at as "updatedAt"
        from browser_tabs
        where scope_kind = ?1 and scope_id = ?2
        order by ordinal
    `)
    const maxOrdinal = sql.statement<{ readonly ordinal: number | null }, [string, string]>(`
        select max(ordinal) as ordinal from browser_tabs where scope_kind = ?1 and scope_id = ?2
    `)
    const insertTab = sql.statement<
        void,
        [string, string, number, string, string, string, number]
    >(`
        insert into browser_tabs
            (scope_kind, scope_id, ordinal, project_id, url, title, last_active_at, created_at, updated_at)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?7, ?7)
    `)
    const updateTabNavigation = sql.statement<
        void,
        [string, string | null, number, string, string, number]
    >(`
        update browser_tabs
        set url = ?1, title = coalesce(?2, title), last_active_at = ?3, updated_at = ?3
        where scope_kind = ?4 and scope_id = ?5 and ordinal = ?6
    `)
    const touchTab = sql.statement<void, [number, string, string, number]>(`
        update browser_tabs set last_active_at = ?1, updated_at = ?1
        where scope_kind = ?2 and scope_id = ?3 and ordinal = ?4
    `)
    const deleteTab = sql.statement<void, [string, string, number]>(`
        delete from browser_tabs where scope_kind = ?1 and scope_id = ?2 and ordinal = ?3
    `)
    const tabCount = sql.statement<{ readonly n: number }, [string, string]>(`
        select count(*) as n from browser_tabs where scope_kind = ?1 and scope_id = ?2
    `)
    const leastRecentTab = sql.statement<{ readonly ordinal: number }, [string, string]>(`
        select ordinal from browser_tabs
        where scope_kind = ?1 and scope_id = ?2
        order by last_active_at asc, ordinal asc
    `)
    const mostRecentTab = sql.statement<{ readonly ordinal: number }, [string, string]>(`
        select ordinal from browser_tabs
        where scope_kind = ?1 and scope_id = ?2
        order by last_active_at desc, ordinal desc
        limit 1
    `)
    const readTab = sql.statement<TabRow, [string, string, number]>(`
        select ordinal, url, title, last_active_at as "lastActiveAt",
               created_at as "createdAt", updated_at as "updatedAt"
        from browser_tabs
        where scope_kind = ?1 and scope_id = ?2 and ordinal = ?3
    `)
    const maxVisitPosition = sql.statement<
        { readonly position: number | null },
        [string, string, number]
    >(`
        select max(position) as position from browser_tab_visits
        where scope_kind = ?1 and scope_id = ?2 and ordinal = ?3
    `)
    const insertVisit = sql.statement<
        void,
        [string, string, number, number, string, string, number]
    >(`
        insert into browser_tab_visits (scope_kind, scope_id, ordinal, position, url, title, created_at)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?7)
    `)
    const trimVisits = sql.statement<void, [number, string, string, number]>(`
        delete from browser_tab_visits
        where scope_kind = ?2 and scope_id = ?3 and ordinal = ?4 and position <= ?1
    `)
    const readVisits = sql.statement<VisitRow, [string, string, number]>(`
        select position, url, title, created_at as "createdAt"
        from browser_tab_visits
        where scope_kind = ?1 and scope_id = ?2 and ordinal = ?3
        order by position
    `)
    const deleteVisits = sql.statement<void, [string, string]>(`
        delete from browser_tab_visits where scope_kind = ?1 and scope_id = ?2
    `)
    const deleteTabs = sql.statement<void, [string, string]>(`
        delete from browser_tabs where scope_kind = ?1 and scope_id = ?2
    `)
    const deleteView = sql.statement<void, [string, string]>(`
        delete from browser_views where scope_kind = ?1 and scope_id = ?2
    `)

    function belongsToScope(view: ViewRow, scope: BrowserTabScope): boolean {
        const parts = scopeParts(scope)
        return view.scopeKind === parts.scopeKind && view.userId === parts.userId
    }

    async function readSet(scope: BrowserTabScope): Promise<BrowserTabSet> {
        const parts = scopeParts(scope)
        const view = await readView.get(parts.scopeKind, parts.scopeId)
        const tabs = await readTabs.all(parts.scopeKind, parts.scopeId)
        if (view === null || !belongsToScope(view, scope)) {
            return {
                scopeKind: parts.scopeKind,
                scopeId: parts.scopeId,
                projectId: parts.scopeKind === 'project' ? parts.scopeId : null,
                userId: parts.userId,
                activeOrdinal: null,
                tabs: [],
                updatedAt: null,
            }
        }
        return {
            scopeKind: parts.scopeKind,
            scopeId: parts.scopeId,
            projectId: view.projectId,
            userId: view.userId,
            activeOrdinal: view.activeOrdinal === null ? null : Number(view.activeOrdinal),
            tabs: tabs.map(toTab),
            updatedAt: Number(view.updatedAt),
        }
    }

    async function recordVisit(
        parts: ReturnType<typeof scopeParts>,
        ordinal: number,
        url: string,
        title: string,
        timestamp: number
    ): Promise<void> {
        const current = await maxVisitPosition.get(parts.scopeKind, parts.scopeId, ordinal)
        const position = Number(current?.position ?? 0) + 1
        await insertVisit.run(
            parts.scopeKind,
            parts.scopeId,
            ordinal,
            position,
            url,
            title,
            timestamp
        )
        await trimVisits.run(position - browserTabUrlLimit, parts.scopeKind, parts.scopeId, ordinal)
    }

    async function evictBeyondLimit(
        parts: ReturnType<typeof scopeParts>,
        keepOrdinal: number
    ): Promise<void> {
        for (;;) {
            const countRow = await tabCount.get(parts.scopeKind, parts.scopeId)
            if (Number(countRow?.n ?? 0) <= browserTabSetLimit) return
            const candidates = await leastRecentTab.all(parts.scopeKind, parts.scopeId)
            const victim = candidates.find(row => Number(row.ordinal) !== keepOrdinal)
            if (victim === undefined) return
            await deleteTab.run(parts.scopeKind, parts.scopeId, Number(victim.ordinal))
        }
    }

    return {
        readSet,
        /**
         * Opens a tab and makes it active. The first open binds a conversation
         * set to its project; opening under a second project fails with
         * {@link BrowserTabProjectMismatchError} and changes nothing.
         */
        async openTab(
            scope: BrowserTabScope,
            input: { readonly projectId: string; readonly url: string; readonly title?: string }
        ): Promise<{ readonly tab: BrowserTabRecord; readonly set: BrowserTabSet }> {
            const parts = scopeParts(scope)
            const url = input.url.trim().slice(0, maxUrlLength)
            const title = (input.title ?? '').trim().slice(0, maxTitleLength)
            const timestamp = now()
            const result = await database.sql.transaction(async () => {
                if (parts.scopeKind === 'project' && input.projectId !== parts.scopeId) {
                    throw new BrowserTabProjectMismatchError()
                }
                await insertView.run(
                    parts.scopeKind,
                    parts.scopeId,
                    parts.scopeKind === 'project' ? parts.scopeId : input.projectId,
                    parts.userId,
                    timestamp
                )
                const view = await readView.get(parts.scopeKind, parts.scopeId)
                if (view === null || !belongsToScope(view, scope)) {
                    throw new BrowserTabProjectMismatchError()
                }
                if (view.projectId === null) {
                    await bindView.run(input.projectId, timestamp, parts.scopeKind, parts.scopeId)
                } else if (view.projectId !== input.projectId) {
                    throw new BrowserTabProjectMismatchError()
                }
                const current = await maxOrdinal.get(parts.scopeKind, parts.scopeId)
                const ordinal = Number(current?.ordinal ?? 0) + 1
                await insertTab.run(
                    parts.scopeKind,
                    parts.scopeId,
                    ordinal,
                    input.projectId,
                    url,
                    title,
                    timestamp
                )
                await recordVisit(parts, ordinal, url, title, timestamp)
                await setActive.run(ordinal, timestamp, parts.scopeKind, parts.scopeId)
                await evictBeyondLimit(parts, ordinal)
                const row = await readTab.get(parts.scopeKind, parts.scopeId, ordinal)
                return row === null ? null : toTab(row)
            }, 'immediate')
            if (result === null) throw new Error('Could not persist browser tab')
            return { tab: result, set: await readSet(scope) }
        },
        /**
         * Records a navigation in an existing tab: the strip URL moves and
         * the visit joins the tab's retained URLs. The active tab does not
         * change; navigation writes for the live page go through the recorder.
         */
        async recordNavigation(
            scope: BrowserTabScope,
            ordinal: number,
            input: { readonly url: string; readonly title?: string }
        ): Promise<BrowserTabRecord | null> {
            const parts = scopeParts(scope)
            const url = input.url.trim().slice(0, maxUrlLength)
            const title =
                input.title === undefined ? null : input.title.trim().slice(0, maxTitleLength)
            const timestamp = now()
            return database.sql.transaction(async () => {
                const existing = await readTab.get(parts.scopeKind, parts.scopeId, ordinal)
                if (existing === null) return null
                await updateTabNavigation.run(
                    url,
                    title,
                    timestamp,
                    parts.scopeKind,
                    parts.scopeId,
                    ordinal
                )
                await recordVisit(parts, ordinal, url, title ?? existing.title, timestamp)
                await touchView.run(timestamp, parts.scopeKind, parts.scopeId)
                const row = await readTab.get(parts.scopeKind, parts.scopeId, ordinal)
                return row === null ? null : toTab(row)
            }, 'immediate')
        },
        /**
         * Makes a tab active. Only the record changes here: the tab becomes a
         * real page when the caller materializes it (phase 1 keeps one live
         * page per project session and navigates it to the tab URL).
         */
        async activateTab(
            scope: BrowserTabScope,
            ordinal: number
        ): Promise<{ readonly tab: BrowserTabRecord; readonly set: BrowserTabSet } | null> {
            const parts = scopeParts(scope)
            const timestamp = now()
            const tab = await database.sql.transaction(async () => {
                const existing = await readTab.get(parts.scopeKind, parts.scopeId, ordinal)
                if (existing === null) return null
                await touchTab.run(timestamp, parts.scopeKind, parts.scopeId, ordinal)
                await setActive.run(ordinal, timestamp, parts.scopeKind, parts.scopeId)
                const row = await readTab.get(parts.scopeKind, parts.scopeId, ordinal)
                return row === null ? null : toTab(row)
            }, 'immediate')
            if (tab === null) return null
            return { tab, set: await readSet(scope) }
        },
        /**
         * Closes a tab. Closing the active tab activates the most recently
         * used remaining tab, or none when the strip is empty.
         */
        async closeTab(scope: BrowserTabScope, ordinal: number): Promise<BrowserTabSet | null> {
            const parts = scopeParts(scope)
            const timestamp = now()
            const closed = await database.sql.transaction(async () => {
                const existing = await readTab.get(parts.scopeKind, parts.scopeId, ordinal)
                if (existing === null) return false
                const view = await readView.get(parts.scopeKind, parts.scopeId)
                await deleteTab.run(parts.scopeKind, parts.scopeId, ordinal)
                if (
                    view !== null &&
                    view.activeOrdinal !== null &&
                    Number(view.activeOrdinal) === ordinal
                ) {
                    const next = await mostRecentTab.get(parts.scopeKind, parts.scopeId)
                    await setActive.run(
                        next === null ? null : Number(next.ordinal),
                        timestamp,
                        parts.scopeKind,
                        parts.scopeId
                    )
                }
                return true
            }, 'immediate')
            return closed ? readSet(scope) : null
        },
        /** Deletes the whole strip. Conversation and project deletion cascade to the same rows. */
        async deleteSet(scope: BrowserTabScope): Promise<void> {
            const parts = scopeParts(scope)
            await database.sql.transaction(async () => {
                await deleteVisits.run(parts.scopeKind, parts.scopeId)
                await deleteTabs.run(parts.scopeKind, parts.scopeId)
                await deleteView.run(parts.scopeKind, parts.scopeId)
            }, 'immediate')
        },
        async listVisits(
            scope: BrowserTabScope,
            ordinal: number
        ): Promise<readonly BrowserTabVisit[]> {
            const parts = scopeParts(scope)
            const rows = await readVisits.all(parts.scopeKind, parts.scopeId, ordinal)
            return rows.map(row => ({
                position: Number(row.position),
                url: row.url,
                title: row.title,
                createdAt: Number(row.createdAt),
            }))
        },
    }
}

export type BrowserTabStore = ReturnType<typeof createBrowserTabStore>

export interface BrowserTabWriteScheduler {
    schedule(callback: () => void, delayMs: number): unknown
    cancel(handle: unknown): void
}

const defaultTabWriteScheduler: BrowserTabWriteScheduler = {
    schedule(callback, delayMs) {
        const timer = setTimeout(callback, delayMs)
        timer.unref?.()
        return timer
    },
    cancel(handle) {
        clearTimeout(handle as ReturnType<typeof setTimeout>)
    },
}

/**
 * Coalesces navigation writes for one second: the live page reports every
 * navigation, redirect and history step, and only the latest URL per scope
 * needs to survive. Open, close and activate stay immediate writes in the
 * store, so a closed strip is never resurrected by a late debounced write:
 * a pending navigation for a tab that no longer exists is dropped on flush.
 */
export function createBrowserTabRecorder(
    store: Pick<BrowserTabStore, 'readSet' | 'recordNavigation'>,
    options: {
        readonly delayMs?: number
        readonly scheduler?: BrowserTabWriteScheduler
        readonly onError?: (error: unknown) => void
    } = {}
) {
    const delayMs = options.delayMs ?? browserTabWriteDebounceMs
    const scheduler = options.scheduler ?? defaultTabWriteScheduler
    const pending = new Map<
        string,
        {
            readonly scope: BrowserTabScope
            readonly url: string
            readonly title?: string
            timer: unknown
        }
    >()

    async function write(key: string): Promise<void> {
        const entry = pending.get(key)
        if (entry === undefined) return
        pending.delete(key)
        scheduler.cancel(entry.timer)
        try {
            const set = await store.readSet(entry.scope)
            if (set.activeOrdinal === null) return
            await store.recordNavigation(entry.scope, set.activeOrdinal, {
                url: entry.url,
                ...(entry.title !== undefined ? { title: entry.title } : {}),
            })
        } catch (error) {
            options.onError?.(error)
        }
    }

    return {
        scheduleNavigation(scope: BrowserTabScope, url: string, title?: string): void {
            const key = `${scope.kind}:${scope.kind === 'project' ? scope.projectId : scope.conversationId}`
            const existing = pending.get(key)
            if (existing !== undefined) scheduler.cancel(existing.timer)
            const entry: typeof pending extends Map<string, infer T> ? T : never = {
                scope,
                url,
                ...(title !== undefined ? { title } : {}),
                timer: undefined,
            }
            entry.timer = scheduler.schedule(() => {
                void write(key)
            }, delayMs)
            pending.set(key, entry)
        },
        pendingCount(): number {
            return pending.size
        },
        async flush(): Promise<void> {
            await Promise.all([...pending.keys()].map(key => write(key)))
        },
    }
}

export type BrowserTabRecorder = ReturnType<typeof createBrowserTabRecorder>
