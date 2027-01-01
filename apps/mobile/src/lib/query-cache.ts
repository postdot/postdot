/**
 * A small stale-while-revalidate cache for the reads the app repeats.
 *
 * Screens unmount on every tab switch, so a plain `useEffect`
 * fetch sends the same request again and again, shows a loading row each time,
 * and lets a slow response from a previous project land in state. This module
 * keeps the last answer per key, shares one request between concurrent readers,
 * and cancels work nobody is waiting for any more.
 *
 * It carries no dependency and knows nothing about React, so the rules below
 * are unit tested directly. `use-query.ts` is the React binding.
 */

/** Reads stay fresh for 20 seconds: long enough for a tab round trip. */
export const DEFAULT_QUERY_TTL_MS = 20_000

export interface QueryCacheOptions {
    /** Injectable clock, so tests control expiry without sleeping. */
    readonly now?: () => number
    /** Freshness window applied when a call does not name its own. */
    readonly ttlMs?: number
}

export interface QueryLoadOptions {
    /** Freshness window for this read only. */
    readonly ttlMs?: number
    /** Ignore a fresh cache entry and ask the server again. */
    readonly force?: boolean
}

export type QueryLoader<T> = (signal: AbortSignal) => Promise<T>

/**
 * The cache stopped a read because its key was invalidated, cleared or
 * released. Callers show nothing for it: the person never asked for it.
 */
export class QueryCanceledError extends Error {
    readonly key: string

    constructor(key: string) {
        super(`Query canceled: ${key}`)
        this.name = 'QueryCanceledError'
        this.key = key
    }
}

/** True for the cache's own cancellation and for a transport abort. */
export function isQueryCanceled(error: unknown): boolean {
    return (
        error instanceof QueryCanceledError ||
        (error instanceof Error && error.name === 'AbortError')
    )
}

interface CacheEntry {
    readonly value: unknown
    readonly storedAt: number
    /** A mutation invalidated this entry; it stays readable until replaced. */
    readonly stale: boolean
}

interface InFlight {
    readonly controller: AbortController
    promise: Promise<unknown>
}

/** An answer as it is kept between two launches. */
export interface StoredQuery {
    readonly key: string
    readonly value: unknown
    readonly storedAt: number
}

export type QueryInvalidationListener = (prefix: string) => void

export class QueryCache {
    private readonly entries = new Map<string, CacheEntry>()
    private readonly inFlight = new Map<string, InFlight>()
    private readonly holders = new Map<string, number>()
    private readonly listeners = new Set<QueryInvalidationListener>()
    private readonly clock: () => number
    private readonly defaultTtlMs: number

    constructor(options: QueryCacheOptions = {}) {
        this.clock = options.now ?? (() => Date.now())
        this.defaultTtlMs = options.ttlMs ?? DEFAULT_QUERY_TTL_MS
    }

    /** The stored value, fresh or stale, without starting a request. */
    peek<T>(key: string): T | undefined {
        return this.entries.get(key)?.value as T | undefined
    }

    has(key: string): boolean {
        return this.entries.has(key)
    }

    /** Milliseconds since the stored value arrived, or null when absent. */
    ageOf(key: string): number | null {
        const entry = this.entries.get(key)
        return entry === undefined ? null : this.clock() - entry.storedAt
    }

    isFresh(key: string, ttlMs: number = this.defaultTtlMs): boolean {
        const entry = this.entries.get(key)
        if (entry === undefined) return false
        return !entry.stale && this.clock() - entry.storedAt < ttlMs
    }

    /**
     * Store a value the caller composed locally, for example the next page of
     * a cursor list. Readers of the key are notified so they can repaint.
     */
    set<T>(key: string, value: T): void {
        // An older read must neither replace this value nor absorb the next refresh.
        this.cancelRead(key)
        this.entries.set(key, { value, storedAt: this.clock(), stale: false })
        this.notify(key)
    }

    /**
     * Read through the cache: a fresh entry answers immediately, a concurrent
     * read of the same key joins the running request, and only a stale or
     * absent key starts a new one.
     */
    load<T>(key: string, loader: QueryLoader<T>, options: QueryLoadOptions = {}): Promise<T> {
        if (options.force !== true && this.isFresh(key, options.ttlMs)) {
            return Promise.resolve(this.peek<T>(key) as T)
        }
        const running = this.inFlight.get(key)
        if (running !== undefined) return running.promise as Promise<T>

        const record: InFlight = {
            controller: new AbortController(),
            promise: Promise.resolve(),
        }
        this.inFlight.set(key, record)
        record.promise = this.execute(key, record, loader)
        return record.promise as Promise<T>
    }

    /**
     * Mark every entry under `prefix` stale, cancel its running request and
     * tell the subscribers. Callers pass a project scope after a mutation.
     */
    invalidate(prefix: string): void {
        let notified = false
        for (const [key, entry] of this.entries) {
            if (!key.startsWith(prefix)) continue
            this.entries.set(key, { ...entry, stale: true })
            notified = true
        }
        for (const key of this.inFlight.keys()) {
            if (!key.startsWith(prefix)) continue
            this.cancelRead(key)
            notified = true
        }
        if (notified) this.notify(prefix)
    }

    /**
     * Drop everything and cancel every running request. Used when the person
     * switches project or signs out: the next screen starts from nothing and
     * nothing in flight can paint the old scope. No subscriber is notified,
     * because there is nothing left to repaint.
     */
    clear(): void {
        this.entries.clear()
        for (const record of this.inFlight.values()) record.controller.abort()
        this.inFlight.clear()
    }

    /** Every answer held, to keep it for the next launch. */
    dump(): StoredQuery[] {
        return [...this.entries].map(([key, { value, storedAt }]) => ({ key, value, storedAt }))
    }

    /** Answers of an earlier launch: they paint at once and are asked again. */
    restore(stored: readonly StoredQuery[]): void {
        for (const { key, value, storedAt } of stored) {
            if (!this.entries.has(key)) this.entries.set(key, { value, storedAt, stale: true })
        }
    }

    /**
     * Announce a key. Readers call `load` again, which answers from cache when
     * the entry is still fresh and from the server when it is not.
     */
    notify(prefix: string): void {
        for (const listener of this.listeners) listener(prefix)
    }

    subscribe(listener: QueryInvalidationListener): () => void {
        this.listeners.add(listener)
        return () => {
            this.listeners.delete(listener)
        }
    }

    /**
     * Hold a key while a screen uses it. The last release cancels the running
     * request, so leaving a tab stops work nobody reads. Releasing twice is
     * harmless.
     */
    retain(key: string): () => void {
        this.holders.set(key, (this.holders.get(key) ?? 0) + 1)
        let released = false
        return () => {
            if (released) return
            released = true
            const remaining = (this.holders.get(key) ?? 1) - 1
            if (remaining > 0) {
                this.holders.set(key, remaining)
                return
            }
            this.holders.delete(key)
            this.cancelRead(key)
        }
    }

    private cancelRead(key: string): void {
        const record = this.inFlight.get(key)
        if (record === undefined) return
        this.inFlight.delete(key)
        record.controller.abort()
    }

    private async execute<T>(key: string, record: InFlight, loader: QueryLoader<T>): Promise<T> {
        try {
            const value = await loader(record.controller.signal)
            // Invalidation, clearing and the last release all drop the record.
            // A loader that ignores its signal can still answer late, and that
            // answer belongs to a scope the person already left.
            if (this.inFlight.get(key) !== record) throw new QueryCanceledError(key)
            this.inFlight.delete(key)
            this.entries.set(key, { value, storedAt: this.clock(), stale: false })
            // Sibling subscribers of the same key (the tab badge beside the
            // screen that loaded) repaint from this store. Their revalidate
            // answers from the now-fresh entry, so notifying cannot loop.
            this.notify(key)
            return value
        } catch (error) {
            if (this.inFlight.get(key) === record) this.inFlight.delete(key)
            if (record.controller.signal.aborted) throw new QueryCanceledError(key)
            throw error
        }
    }
}

/**
 * Query keys, all scoped by project so a project switch cannot read another
 * project's answer. Every prefix ends in the project scope returned by
 * `project`, which is what a mutation invalidates.
 */
export const queryKeys = {
    projects: () => 'user:projects',
    projectsHome: () => 'projects-home',
    gifsOffered: () => 'gifs-offered',
    project: (projectId: string) => `project:${projectId}:`,
    approvalRequests: (projectId: string) => `${queryKeys.project(projectId)}approval-requests`,
    publications: (projectId: string) => `${queryKeys.project(projectId)}publications`,
    publicationsFiltered: (projectId: string, scopeKey: string) =>
        scopeKey === ''
            ? queryKeys.publications(projectId)
            : `${queryKeys.publications(projectId)}:${scopeKey}`,
    publicationPost: (projectId: string, publicationId: string) =>
        `${queryKeys.project(projectId)}publication-post:${publicationId}`,
    postHistory: (projectId: string, postId: string) =>
        `${queryKeys.project(projectId)}post-history:${postId}`,
    postPublications: (projectId: string, postId: string) =>
        `${queryKeys.project(projectId)}post-publications:${postId}`,
    firstComment: (projectId: string, publicationId: string) =>
        `${queryKeys.project(projectId)}first-comment:${publicationId}`,
    home: (projectId: string) => `${queryKeys.project(projectId)}home`,
    channels: (projectId: string) => `${queryKeys.project(projectId)}channels`,
    networks: () => 'user:networks',
    channelStarters: () => 'user:channel-starters',
    channelCare: (projectId: string) => `${queryKeys.channels(projectId)}:care`,
    channelRhythm: (projectId: string, channelId: string) =>
        `${queryKeys.channels(projectId)}:rhythm:${channelId}`,
    channelSharing: (projectId: string, channelId: string) =>
        `${queryKeys.channels(projectId)}:sharing:${channelId}`,
    channelTools: (projectId: string) => `${queryKeys.project(projectId)}channel-tools`,
    channelSetEditor: (projectId: string) => `${queryKeys.channelTools(projectId)}:editor`,
    channelInstruction: (projectId: string, channelId: string) =>
        `${queryKeys.channels(projectId)}:instruction:${channelId}`,
    channelRules: (projectId: string, channelId: string) =>
        `${queryKeys.channels(projectId)}:rules:${channelId}`,
    channelGifs: (projectId: string, channelIds: readonly string[]) =>
        `${queryKeys.channels(projectId)}:gifs:${channelIds.join(',')}`,
    composeCatalog: (projectId: string) => `${queryKeys.project(projectId)}compose-catalog`,
    inbox: (projectId: string) => `${queryKeys.project(projectId)}inbox`,
    inboxFilter: (
        projectId: string,
        status: 'all' | 'unreplied',
        channelId: string | null = null,
        q = ''
    ) => {
        const base = `${queryKeys.inbox(projectId)}:${status}`
        if (channelId === null && q === '') return base
        return `${base}:${channelId ?? ''}:${q}`
    },
    inboxCount: (projectId: string) => `${queryKeys.inbox(projectId)}-count`,
    /** One read of the Performance page: `part` names it, `channelId` narrows it. */
    performance: (
        projectId: string,
        part: string,
        days: number | string,
        channelId: string | null = null
    ) => `${queryKeys.project(projectId)}performance:${part}:${days}:${channelId ?? 'all'}`,
    postResults: (projectId: string, publicationId: string) =>
        `${queryKeys.project(projectId)}post-results:${publicationId}`,
    recentPublished: (projectId: string) => `${queryKeys.project(projectId)}recent-published`,
    campaigns: (projectId: string) => `${queryKeys.project(projectId)}campaigns`,
    postMarketing: (projectId: string, postId: string) =>
        `${queryKeys.project(projectId)}post-marketing:${postId}`,
    projectArchive: (projectId: string) => `${queryKeys.project(projectId)}archive`,
    mediaTrash: (projectId: string) => `${queryKeys.project(projectId)}media-trash`,
    attachedMedia: (projectId: string, assetIds: readonly string[]) =>
        `${queryKeys.project(projectId)}attached-media:${assetIds.join(',')}`,
    media: (projectId: string) => `${queryKeys.project(projectId)}media`,
    assistantConversations: (projectId: string) =>
        `${queryKeys.project(projectId)}assistant-conversations`,
    writingHelp: () => 'user:writing-help',
    writingHelpChoice: () => `${queryKeys.writingHelp()}:choice`,
    account: () => 'user:account',
    passkeys: () => 'user:passkeys',
    signInWays: () => 'server:sign-in-ways',
    apiKeys: () => 'user:api-keys',
    inAppNotices: () => 'user:in-app-notices',
    emailAlerts: (projectId: string) => `${queryKeys.project(projectId)}email-alerts`,
    assistantModels: () => 'user:assistant-models',
    chatStatus: () => 'user:chat-status',
    chats: () => 'user:chats',
    access: () => 'user:access',
    bots: () => 'user:bots',
    botNames: () => 'user:bot-names',
    /** Everything read about one bot. */
    bot: (botId: string) => `user:bot:${botId}:`,
    botLines: (botId: string) => `${queryKeys.bot(botId)}lines`,
    postVersions: (projectId: string, id: string) =>
        `${queryKeys.project(projectId)}post-versions:${id}`,
    voiceNote: (projectId: string, id: string) => `${queryKeys.project(projectId)}voice:${id}`,
    botMemory: (botId: string) => `${queryKeys.bot(botId)}memory`,
    botWaking: (botId: string) => `${queryKeys.bot(botId)}waking`,
    botPermissions: (botId: string) => `${queryKeys.bot(botId)}permissions`,
    assistantSettings: () => 'user:assistant-settings',
    assistantUsage: () => 'user:assistant-usage',
    composerAssistSettings: () => 'user:composer-assist-settings',
    transcriptionSettings: () => 'user:transcription-settings',
    webSearchSettings: () => 'user:web-search-settings',
    guidelineLimits: () => 'user:guideline-limits',
    assistantMemorySettings: () => 'user:assistant-memory-settings',
    assistantMemories: () => 'user:assistant-memories',
    assistantPermissions: (projectId: string) => `user:assistant-permissions:${projectId}`,
    assistantCatalog: (provider: string) => `user:assistant-catalog:${provider}`,
    assistantMentions: (query: string) => `user:assistant-mentions:${query}`,
    notices: () => 'user:notices',
    userNotifications: () => 'user:notification-settings',
    projectTags: (projectId: string) => `${queryKeys.project(projectId)}tags`,
    projectChannelSets: (projectId: string) => `${queryKeys.project(projectId)}channel-sets`,
    projectSignatures: (projectId: string) => `${queryKeys.project(projectId)}signatures`,
    automations: (projectId: string) => `${queryKeys.project(projectId)}automations`,
    automationRuns: (projectId: string, automationId: string) =>
        `${queryKeys.automations(projectId)}:runs:${automationId}`,
    imageDesigns: (projectId: string) => `${queryKeys.project(projectId)}image-designs`,
    linksPage: (projectId: string) => `${queryKeys.project(projectId)}links-page`,
    pastPosts: (projectId: string) => `${queryKeys.project(projectId)}past-posts`,
    projectServices: (projectId: string) => `${queryKeys.project(projectId)}services`,
    projectSources: (projectId: string) => `${queryKeys.project(projectId)}sources`,
    projectSource: (projectId: string, sourceId: string) =>
        `${queryKeys.projectSources(projectId)}/${sourceId}`,
    projectMethods: (projectId: string) => `${queryKeys.project(projectId)}methods`,
    projectMethod: (projectId: string, id: string, language: string) =>
        `${queryKeys.projectMethods(projectId)}/${id}:${language}`,
    projectSettings: (projectId: string) => `${queryKeys.project(projectId)}settings`,
    projectFeeds: (projectId: string) => `${queryKeys.project(projectId)}feeds`,
    webhooks: (projectId: string) => `${queryKeys.project(projectId)}webhooks`,
    webhookDeliveries: (projectId: string, webhookId: string) =>
        `${queryKeys.webhooks(projectId)}:${webhookId}:deliveries`,
    feedItems: (projectId: string, feedId: string) =>
        `${queryKeys.projectFeeds(projectId)}:items:${feedId}`,
    videoRetention: (projectId: string) => `${queryKeys.project(projectId)}video-retention`,
    projectImpact: (projectId: string) => `${queryKeys.project(projectId)}impact`,
    archives: () => 'user:archives',
    /** Everything read about workspaces: a change to one can show in another list. */
    workspaces: () => 'user:workspace',
    installation: () => 'installation:general',
    installationEmail: () => 'installation:email',
    installationSignIn: () => 'installation:sign-in',
    installationPeople: () => 'installation:people',
    installationApplications: () => 'installation:applications',
    installationProblems: () => 'installation:problems',
    backups: () => 'installation:backups',
    backupHistory: () => 'installation:backup-history',
    workspaceList: () => `${queryKeys.workspaces()}-list`,
    workspaceResults: (workspaceId: string, days: string) =>
        `${queryKeys.workspaces()}-results:${workspaceId}:${days}`,
    workspacePeople: (workspaceId: string) => `${queryKeys.workspaces()}-people:${workspaceId}`,
    workspaceChannels: (workspaceId: string) => `${queryKeys.workspaces()}-channels:${workspaceId}`,
    workspaceImpact: (workspaceId: string) => `${queryKeys.workspaces()}-impact:${workspaceId}`,
    workspaceClients: (workspaceId: string) => `${queryKeys.workspaces()}-clients:${workspaceId}`,
    clientLinks: (clientId: string) => `${queryKeys.workspaces()}-client-links:${clientId}`,
    projectMembers: (projectId: string) => `${queryKeys.project(projectId)}members`,
    people: (projectId: string) => `${queryKeys.project(projectId)}people-and-access`,
    activity: (projectId: string, kind: string) =>
        `${queryKeys.project(projectId)}activity:${kind}`,
    ideas: (projectId: string) => `${queryKeys.project(projectId)}ideas`,
    trash: (projectId: string) => `${queryKeys.project(projectId)}trash`,
    postComments: (projectId: string, postId: string) =>
        `${queryKeys.project(projectId)}post-comments:${postId}`,
    projectMembership: (projectId: string) => `${queryKeys.project(projectId)}membership`,
    projectPolicy: (projectId: string) => `${queryKeys.project(projectId)}policy`,
    publisherConnections: (projectId: string) => `${queryKeys.project(projectId)}publishers`,
    publicationPin: (projectId: string, publicationId: string) =>
        `${queryKeys.project(projectId)}publication-pin:${publicationId}`,
    publicationPlatformReview: (projectId: string, publicationId: string) =>
        `${queryKeys.project(projectId)}platform-review:${publicationId}`,
    publicationRemoteEdit: (projectId: string, publicationId: string) =>
        `${queryKeys.project(projectId)}remote-edit:${publicationId}`,
    publicationReviewLinks: (projectId: string, publicationId: string) =>
        `${queryKeys.project(projectId)}review-links:${publicationId}`,
    freeSlot: (projectId: string, channelIds: readonly string[]) =>
        `${queryKeys.project(projectId)}free-slot:${[...channelIds].sort().join(',')}`,
    bestTime: (projectId: string, channelId: string) =>
        `${queryKeys.project(projectId)}best-time:${channelId}`,
    assistantBlock: (projectId: string, name: string) =>
        `${queryKeys.project(projectId)}assistant-block:${name}`,
    calendar: (projectId: string, from: number, to: number, campaignId: string | null = null) =>
        `${queryKeys.project(projectId)}calendar:${from}:${to}${campaignId === null ? '' : `:${campaignId}`}`,
    takenTimes: (projectId: string, from: number, to: number) =>
        `${queryKeys.project(projectId)}taken:${from}:${to}`,
} as const

/** One cache for the app: screens share entries, and sign-out clears it. */
export const queryCache = new QueryCache()

const due = new Map<string, ReturnType<typeof setTimeout>>()

/**
 * A write changed what the server returns for this project, so every screen
 * that reads it has to ask again.
 */
export function invalidateProjectQueries(projectId: string): void {
    clearTimeout(due.get(projectId))
    due.delete(projectId)
    queryCache.invalidate(queryKeys.project(projectId))
}

/** Long enough for the writes of one action, too short to be seen. */
const SETTLE_MS = 60

/**
 * Every write the server accepted ends here, whoever asked for it, so that no
 * screen has to remember it: what was just made is in the lists without a pull.
 * An upload is several writes in a row, and the lists are read once for them.
 */
export function noteWrite(method: string, url: string): void {
    if (method === 'GET' || method === 'HEAD') return
    const projectId = /\/api\/projects\/([^/?#]+)/.exec(url)?.[1]
    if (projectId === undefined || due.has(projectId)) return
    due.set(
        projectId,
        setTimeout(() => invalidateProjectQueries(decodeURIComponent(projectId)), SETTLE_MS)
    )
}
