import type { DatabaseHandle } from './client'

/** The most tabs one set may hold; opening beyond it evicts the least recently active tab. */
export const browserTabSetLimit = 12
/** How long navigation writes coalesce before they reach the database. */
export const browserTabWriteDebounceMs = 1_000

/**
 * Query parameters that carry credentials or one-time codes. Tab records are
 * restored days later and shown in a strip, so a saved OAuth callback URL
 * must never keep its `code`, `state`, tokens, or the fragment after them.
 */
export const browserTabSensitiveQueryParams = [
    'code',
    'state',
    'token',
    'access_token',
    'id_token',
    'refresh_token',
    'session',
    'key',
    'sig',
    'signature',
    'password',
    'auth',
    'otp',
    'magic',
] as const

const sensitiveQueryParams = new Set<string>(browserTabSensitiveQueryParams)

/**
 * The URL form a tab record may keep: no fragment, and no sensitive query
 * parameters. Applied by the store for every writer (routes, popup capture,
 * coalesced navigation), so no caller can store a credential-bearing URL.
 * Values that do not parse as URLs pass through trimmed, as before: route
 * validation owns scheme checks, and the store stays total rather than
 * throwing on a page URL the sidecar reported oddly.
 */
export function sanitizeBrowserTabUrl(value: string): string {
    const trimmed = value.trim()
    if (trimmed === 'about:blank') return trimmed
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        return trimmed.slice(0, 2_048)
    }
    parsed.hash = ''
    const keys: string[] = []
    for (const key of parsed.searchParams.keys()) keys.push(key)
    for (const key of keys) {
        if (sensitiveQueryParams.has(key.toLowerCase())) parsed.searchParams.delete(key)
    }
    return parsed.href.slice(0, 2_048)
}

/**
 * One tab strip. A conversation keeps its own strip; a pane opened outside
 * any conversation uses the project strip. Both ride on the same per-project
 * browser session, so both are signed in to the same sites.
 */
export type BrowserTabScope =
    | { readonly kind: 'project'; readonly projectId: string }
    | { readonly kind: 'conversation'; readonly userId: string; readonly conversationId: string }

/** `user` tabs people opened; `popup` tabs a site opened. Popups evict first. */
export type BrowserTabSource = 'user' | 'popup'

export interface BrowserTabRecord {
    readonly ordinal: number
    readonly url: string
    readonly title: string
    readonly source: BrowserTabSource
    readonly lastActiveAt: number
    readonly createdAt: number
    readonly updatedAt: number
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
    /** The project browser session this strip rides on, bound like the project. */
    readonly sessionName: string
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

/** New popup tabs in one scope hit the per-minute cap (review). */
export class BrowserTabPopupRateLimitedError extends Error {
    readonly code = 'BROWSER_TAB_POPUP_RATE_LIMITED'

    constructor() {
        super('Too many popup tabs opened in a short time')
        this.name = 'BrowserTabPopupRateLimitedError'
    }
}

/** The conversation behind a tab set was deleted before the set could open. */
export class BrowserTabConversationGoneError extends Error {
    readonly code = 'BROWSER_TAB_CONVERSATION_GONE'

    constructor() {
        super('This conversation no longer exists')
        this.name = 'BrowserTabConversationGoneError'
    }
}

interface ViewRow {
    readonly scopeKind: 'conversation' | 'project'
    readonly scopeId: string
    readonly projectId: string | null
    readonly sessionName: string
    readonly userId: string | null
    readonly activeOrdinal: number | null
    readonly updatedAt: number
}

interface TabRow {
    readonly ordinal: number
    readonly url: string
    readonly title: string
    readonly source: BrowserTabSource
    readonly lastActiveAt: number
    readonly createdAt: number
    readonly updatedAt: number
}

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
        source: row.source,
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
/** Popup opens one scope may record per rolling minute; the write path owns the cap so every caller counts (review). */
export const browserTabPopupRateLimitPerMinute = 6
const popupRateWindowMs = 60_000
/** Bounds the in-memory limiter map: scopes idle past the window drop out. */
const maxPopupRateScopes = 1_024

export function createBrowserTabStore(database: DatabaseHandle, now = Date.now) {
    const sql = database.sql
    // Rolling popup-open timestamps per scope. Lives in the write path so
    // the command drain and the panel announce POST share one budget.
    const popupOpenedAt = new Map<string, number[]>()

    function popupRateAllows(scopeKey: string, timestamp: number): boolean {
        const cutoff = timestamp - popupRateWindowMs
        for (const [key, stamps] of popupOpenedAt) {
            const kept = stamps.filter(stamp => stamp > cutoff)
            if (kept.length === 0) popupOpenedAt.delete(key)
            else if (kept.length !== stamps.length) popupOpenedAt.set(key, kept)
        }
        if (!popupOpenedAt.has(scopeKey) && popupOpenedAt.size >= maxPopupRateScopes) {
            popupOpenedAt.delete(popupOpenedAt.keys().next().value as string)
        }
        const kept = popupOpenedAt.get(scopeKey) ?? []
        if (kept.length >= browserTabPopupRateLimitPerMinute) return false
        kept.push(timestamp)
        popupOpenedAt.set(scopeKey, kept)
        return true
    }

    const readView = sql.statement<ViewRow, [string, string]>(`
        select scope_kind as "scopeKind", scope_id as "scopeId", project_id as "projectId",
               session_name as "sessionName", user_id as "userId",
               active_ordinal as "activeOrdinal", updated_at as "updatedAt"
        from browser_views
        where scope_kind = ?1 and scope_id = ?2
    `)
    const insertView = sql.statement<
        void,
        [string, string, string | null, string, string | null, number]
    >(`
        insert into browser_views
            (scope_kind, scope_id, project_id, session_name, user_id, active_ordinal, updated_at)
        values (?1, ?2, ?3, ?4, ?5, null, ?6)
        on conflict (scope_kind, scope_id) do nothing
    `)
    const bindView = sql.statement<void, [string, number, string, string]>(`
        update browser_views set project_id = ?1, updated_at = ?2
        where scope_kind = ?3 and scope_id = ?4 and project_id is null
    `)
    const conversationExists = sql.statement<{ readonly id: string }, [string, string]>(`
        select id from assistant_conversations where user_id = ?1 and id = ?2
    `)
    const setActive = sql.statement<void, [number | null, number, string, string]>(`
        update browser_views set active_ordinal = ?1, updated_at = ?2
        where scope_kind = ?3 and scope_id = ?4
    `)
    const touchView = sql.statement<void, [number, string, string]>(`
        update browser_views set updated_at = ?1 where scope_kind = ?2 and scope_id = ?3
    `)
    const readTabs = sql.statement<TabRow, [string, string]>(`
        select ordinal, url, title, source, last_active_at as "lastActiveAt",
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
        [string, string, number, string, string, string, string, number]
    >(`
        insert into browser_tabs
            (scope_kind, scope_id, ordinal, project_id, url, title, source, last_active_at, created_at, updated_at)
        values (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?8, ?8)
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
    // Popups evict before tabs a person opened: a site looping window.open
    // must not push out the strip the person built. Within each group the
    // least recently active tab goes first.
    const evictionCandidates = sql.statement<{ readonly ordinal: number }, [string, string]>(`
        select ordinal from browser_tabs
        where scope_kind = ?1 and scope_id = ?2
        order by case when source = 'popup' then 0 else 1 end, last_active_at asc, ordinal asc
    `)
    const mostRecentTab = sql.statement<{ readonly ordinal: number }, [string, string]>(`
        select ordinal from browser_tabs
        where scope_kind = ?1 and scope_id = ?2
        order by last_active_at desc, ordinal desc
        limit 1
    `)
    const findTabByUrl = sql.statement<TabRow, [string, string, string]>(`
        select ordinal, url, title, source, last_active_at as "lastActiveAt",
               created_at as "createdAt", updated_at as "updatedAt"
        from browser_tabs
        where scope_kind = ?1 and scope_id = ?2 and url = ?3
        order by ordinal asc
        limit 1
    `)
    const fillTabTitle = sql.statement<void, [string, number, string, string, number]>(`
        update browser_tabs set title = ?1, updated_at = ?2
        where scope_kind = ?3 and scope_id = ?4 and ordinal = ?5 and title = ''
    `)
    const readTab = sql.statement<TabRow, [string, string, number]>(`
        select ordinal, url, title, source, last_active_at as "lastActiveAt",
               created_at as "createdAt", updated_at as "updatedAt"
        from browser_tabs
        where scope_kind = ?1 and scope_id = ?2 and ordinal = ?3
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
                sessionName: 'default',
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
            sessionName: view.sessionName,
            userId: view.userId,
            activeOrdinal: view.activeOrdinal === null ? null : Number(view.activeOrdinal),
            tabs: tabs.map(toTab),
            updatedAt: Number(view.updatedAt),
        }
    }

    async function evictBeyondLimit(
        parts: ReturnType<typeof scopeParts>,
        keepOrdinal: number
    ): Promise<void> {
        for (;;) {
            const countRow = await tabCount.get(parts.scopeKind, parts.scopeId)
            if (Number(countRow?.n ?? 0) <= browserTabSetLimit) return
            const candidates = await evictionCandidates.all(parts.scopeKind, parts.scopeId)
            const victim = candidates.find(row => Number(row.ordinal) !== keepOrdinal)
            if (victim === undefined) return
            await deleteTab.run(parts.scopeKind, parts.scopeId, Number(victim.ordinal))
        }
    }

    return {
        readSet,
        /**
         * Opens a tab and makes it active. The first open binds a conversation
         * set to its project and browser session; opening under a second
         * project or session fails with {@link BrowserTabProjectMismatchError}
         * and changes nothing. A conversation deleted mid-flight fails with
         * {@link BrowserTabConversationGoneError}: existence is checked inside
         * the same transaction that inserts the set row, so the delete trigger
         * either runs first (and this fails) or after (and removes the set).
         */
        async openTab(
            scope: BrowserTabScope,
            input: {
                readonly projectId: string
                readonly url: string
                readonly title?: string
                readonly sessionName?: string
                readonly source?: BrowserTabSource
                /**
                 * False records the tab without making it active (a popup
                 * that opened in the background, review). Default true.
                 */
                readonly activate?: boolean
            }
        ): Promise<{ readonly tab: BrowserTabRecord; readonly set: BrowserTabSet }> {
            const parts = scopeParts(scope)
            const url = sanitizeBrowserTabUrl(input.url)
            const title = (input.title ?? '').trim().slice(0, maxTitleLength)
            const sessionName = input.sessionName ?? 'default'
            const source = input.source ?? 'user'
            const timestamp = now()
            const result = await database.sql.transaction(async () => {
                if (parts.scopeKind === 'project' && input.projectId !== parts.scopeId) {
                    throw new BrowserTabProjectMismatchError()
                }
                if (parts.scopeKind === 'conversation') {
                    const conversation = await conversationExists.get(parts.userId!, parts.scopeId)
                    if (conversation === null) throw new BrowserTabConversationGoneError()
                }
                await insertView.run(
                    parts.scopeKind,
                    parts.scopeId,
                    parts.scopeKind === 'project' ? parts.scopeId : input.projectId,
                    sessionName,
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
                if (view.sessionName !== sessionName) {
                    throw new BrowserTabProjectMismatchError()
                }
                // Popup dedupe and rate limit live in the write path
                // (review): the command drain and the panel announce can
                // both report one popup, so repeats collapse onto the
                // existing record and every genuinely new popup counts
                // against the per-minute cap here.
                if (source === 'popup') {
                    const existing = await findTabByUrl.get(parts.scopeKind, parts.scopeId, url)
                    if (existing !== null) {
                        const existingOrdinal = Number(existing.ordinal)
                        if (title) {
                            await fillTabTitle.run(
                                title,
                                timestamp,
                                parts.scopeKind,
                                parts.scopeId,
                                existingOrdinal
                            )
                        }
                        await touchTab.run(
                            timestamp,
                            parts.scopeKind,
                            parts.scopeId,
                            existingOrdinal
                        )
                        if (input.activate !== false) {
                            await setActive.run(
                                existingOrdinal,
                                timestamp,
                                parts.scopeKind,
                                parts.scopeId
                            )
                        }
                        const row = await readTab.get(
                            parts.scopeKind,
                            parts.scopeId,
                            existingOrdinal
                        )
                        return row === null ? null : toTab(row)
                    }
                    if (!popupRateAllows(`${parts.scopeKind}:${parts.scopeId}`, timestamp)) {
                        throw new BrowserTabPopupRateLimitedError()
                    }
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
                    source,
                    timestamp
                )
                if (input.activate !== false) {
                    await setActive.run(ordinal, timestamp, parts.scopeKind, parts.scopeId)
                }
                await evictBeyondLimit(parts, ordinal)
                const row = await readTab.get(parts.scopeKind, parts.scopeId, ordinal)
                return row === null ? null : toTab(row)
            }, 'immediate')
            if (result === null) throw new Error('Could not persist browser tab')
            return { tab: result, set: await readSet(scope) }
        },
        /**
         * Records a navigation in an existing tab. The project binding is
         * enforced here too, not only on open: when the caller names a
         * project and the set is bound to another one, the write fails with
         * {@link BrowserTabProjectMismatchError} instead of landing silently.
         * A tab that no longer exists returns null and writes nothing.
         */
        async recordNavigation(
            scope: BrowserTabScope,
            ordinal: number,
            input: { readonly url: string; readonly title?: string; readonly projectId?: string }
        ): Promise<BrowserTabRecord | null> {
            const parts = scopeParts(scope)
            const url = sanitizeBrowserTabUrl(input.url)
            const title =
                input.title === undefined ? null : input.title.trim().slice(0, maxTitleLength)
            const timestamp = now()
            return database.sql.transaction(async () => {
                if (input.projectId !== undefined) {
                    const view = await readView.get(parts.scopeKind, parts.scopeId)
                    if (
                        view !== null &&
                        view.projectId !== null &&
                        view.projectId !== input.projectId
                    ) {
                        throw new BrowserTabProjectMismatchError()
                    }
                    if (view === null) return null
                }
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
                await deleteTabs.run(parts.scopeKind, parts.scopeId)
                await deleteView.run(parts.scopeKind, parts.scopeId)
            }, 'immediate')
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
 * One coalesced navigation: the tab, project binding and URL captured when
 * the navigation happened. Capturing the ordinal matters: the person may
 * switch tabs inside the debounce window, and the write must still land in
 * the tab that navigated, never in whichever tab is active at flush time.
 */
export interface BrowserTabNavigationWrite {
    readonly ordinal: number
    readonly projectId: string
    readonly url: string
    readonly title?: string
}

/**
 * Coalesces navigation writes for one second per tab: the live page reports
 * every navigation, redirect and history step, and only the latest URL per
 * tab needs to survive. Open, close and activate stay immediate writes in
 * the store. A pending write whose tab was closed meanwhile is skipped at
 * flush; any other failure is reported through `onError` (or logged), never
 * discarded silently.
 */
export function createBrowserTabRecorder(
    store: Pick<BrowserTabStore, 'recordNavigation'>,
    options: {
        readonly delayMs?: number
        readonly scheduler?: BrowserTabWriteScheduler
        readonly onError?: (error: unknown) => void
        readonly onRecorded?: (
            scope: BrowserTabScope,
            tab: BrowserTabRecord,
            write: BrowserTabNavigationWrite
        ) => void | Promise<void>
    } = {}
) {
    const delayMs = options.delayMs ?? browserTabWriteDebounceMs
    const scheduler = options.scheduler ?? defaultTabWriteScheduler
    const pending = new Map<
        string,
        {
            readonly scope: BrowserTabScope
            readonly write: BrowserTabNavigationWrite
            timer: unknown
        }
    >()

    async function flushOne(key: string): Promise<void> {
        const entry = pending.get(key)
        if (entry === undefined) return
        pending.delete(key)
        scheduler.cancel(entry.timer)
        try {
            const tab = await store.recordNavigation(entry.scope, entry.write.ordinal, {
                url: entry.write.url,
                title: entry.write.title,
                projectId: entry.write.projectId,
            })
            if (tab !== null) await options.onRecorded?.(entry.scope, tab, entry.write)
        } catch (error) {
            if (options.onError !== undefined) {
                options.onError(error)
            } else {
                console.error('[postdot-browser] browser tab navigation write failed', error)
            }
        }
    }

    return {
        scheduleNavigation(scope: BrowserTabScope, write: BrowserTabNavigationWrite): void {
            const scopeId = scope.kind === 'project' ? scope.projectId : scope.conversationId
            const key = `${scope.kind}:${scopeId}:${write.ordinal}`
            const existing = pending.get(key)
            if (existing !== undefined) scheduler.cancel(existing.timer)
            const entry: {
                readonly scope: BrowserTabScope
                readonly write: BrowserTabNavigationWrite
                timer: unknown
            } = { scope, write, timer: undefined }
            entry.timer = scheduler.schedule(() => {
                void flushOne(key)
            }, delayMs)
            pending.set(key, entry)
        },
        pendingCount(): number {
            return pending.size
        },
        async flush(): Promise<void> {
            await Promise.all([...pending.keys()].map(key => flushOne(key)))
        },
    }
}

export type BrowserTabRecorder = ReturnType<typeof createBrowserTabRecorder>
