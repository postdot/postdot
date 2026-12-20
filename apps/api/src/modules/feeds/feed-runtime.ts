import {
    createNetworkControlledBinaryFetcher,
    type NetworkControlledFetcherOptions,
} from '@postdot/custom-http'
import type { FeedStore, ProjectFeed } from '@postdot/db'

import { FeedParseError, parseFeed } from './feed-parse'

/**
 * Polls project feeds and turns what is new into draft posts.
 *
 * The runtime is leader-only, like every other background job. It reads the
 * feeds that are due, asks each one with its stored conditional-GET validators,
 * and treats three answers differently: `304` keeps the feed as it is, `200`
 * inserts only the items the unique indexes did not have, and anything else
 * counts as a failure with a backoff.
 *
 * Nothing here schedules or publishes. A new item becomes an ordinary draft
 * post authored by the person who added the feed, so the item waits in the same
 * queue as any other draft until someone reads it.
 *
 * The requester behind `createFeedFetcher` refuses redirects and resolves the
 * destination through the shared egress policy, so a feed address that points at
 * a private network (directly or after a redirect) never receives a request.
 * Configuration checks the same policy once, at add time; the fetch checks it
 * again on every poll, pinned to the verified addresses, because a name that
 * was public when it was saved can resolve somewhere else later.
 */

export const feedPollingDefaults = {
    intervalMs: 15 * 60 * 1000,
    batchSize: 10,
    timeoutMs: 15_000,
    maximumBodyBytes: 1024 * 1024,
    maximumErrorLength: 300,
    baseBackoffMs: 15 * 60 * 1000,
    maximumBackoffMs: 6 * 60 * 60 * 1000,
} as const

export interface FeedFetchResponse {
    readonly status: number
    readonly headers: Readonly<Record<string, string>>
    readonly body: Uint8Array
    readonly bodyTruncated: boolean
}

export type FeedFetcher = (
    url: string,
    init: { readonly headers: Readonly<Record<string, string>>; readonly signal: AbortSignal }
) => Promise<FeedFetchResponse>

/**
 * The egress-controlled requester, wired as a feed fetcher. Feeds are public
 * HTTPS only: no operator private-destination rule opens a feed address to a
 * private network, at configuration time or at poll time.
 */
export function createFeedFetcher(
    options: Pick<NetworkControlledFetcherOptions, 'resolveHostname' | 'requester'> = {}
): FeedFetcher {
    const fetcher = createNetworkControlledBinaryFetcher({
        privateDestinations: [],
        maxResponseBytes: feedPollingDefaults.maximumBodyBytes,
        ...options,
    })
    return async (url, init) => {
        const response = await fetcher(url, {
            method: 'GET',
            headers: {
                accept: 'application/rss+xml, application/atom+xml, application/xml;q=0.9, text/xml;q=0.8',
                'user-agent': 'Postdot feed reader',
                ...init.headers,
            },
            signal: init.signal,
        })
        const headers: Record<string, string> = {}
        for (const [name, value] of Object.entries(response.headers)) {
            headers[name.toLowerCase()] = value
        }
        return {
            status: response.status,
            headers,
            body: response.body,
            bodyTruncated: response.bodyTruncated,
        }
    }
}

/** One newly ingested feed item, offered to automation event triggers. */
export interface FeedItemIngestedEvent {
    readonly projectId: string
    readonly feedId: string
    /** The stored feed item row id; stable across poll retries. */
    readonly itemId: string
    readonly title: string
    readonly link: string
    readonly summary: string | null
    readonly publishedAt: number | null
}

export interface FeedRuntimeOptions {
    readonly store: FeedStore
    readonly fetcher: FeedFetcher
    /**
     * Notified (best-effort, never blocking the poll) for each item this
     * poll inserted; a throwing listener is reported through `onError`.
     */
    readonly onItemIngested?: (event: FeedItemIngestedEvent) => void | Promise<void>
    readonly now?: () => number
    readonly intervalMs?: number
    readonly batchSize?: number
    readonly timeoutMs?: number
    readonly maximumBodyBytes?: number
    readonly backoffFor?: (failures: number) => number
    readonly newId?: () => string
    readonly onError?: (error: unknown, context: { readonly feedId?: string }) => void
}

export interface FeedPollReport {
    readonly ranAt: number
    readonly skipped: 'installation_disabled' | null
    readonly due: number
    readonly polled: number
    readonly unchanged: number
    readonly newItems: number
    readonly drafts: number
    readonly failed: number
    readonly feeds: readonly {
        readonly feedId: string
        readonly outcome: 'updated' | 'unchanged' | 'failed'
        readonly newItems: number
        readonly error?: string
    }[]
}

const textDecoder = new TextDecoder()

export function createFeedRuntime(options: FeedRuntimeOptions) {
    const now = options.now ?? Date.now
    const intervalMs = options.intervalMs ?? feedPollingDefaults.intervalMs
    const batchSize = options.batchSize ?? feedPollingDefaults.batchSize
    const timeoutMs = options.timeoutMs ?? feedPollingDefaults.timeoutMs
    const maximumBodyBytes = options.maximumBodyBytes ?? feedPollingDefaults.maximumBodyBytes
    const newId = options.newId ?? (() => crypto.randomUUID())
    const backoffFor =
        options.backoffFor ??
        ((failures: number) => {
            const steps = Math.max(0, failures - 1)
            return Math.min(
                feedPollingDefaults.maximumBackoffMs,
                feedPollingDefaults.baseBackoffMs * 2 ** Math.min(steps, 8)
            )
        })

    let timer: ReturnType<typeof setInterval> | undefined
    let running: Promise<FeedPollReport> | undefined

    function draftTextFor(item: {
        readonly title: string
        readonly summary: string | null
        readonly link: string
    }): string {
        const parts = [item.title]
        if (item.summary !== null && item.summary !== '') parts.push(item.summary)
        if (item.link !== '') parts.push(item.link)
        return parts.join('\n\n')
    }

    async function pollFeed(feed: ProjectFeed, at: number) {
        const headers: Record<string, string> = {}
        if (feed.etag !== null) headers['if-none-match'] = feed.etag
        if (feed.lastModified !== null) headers['if-modified-since'] = feed.lastModified
        const timeout = AbortSignal.timeout(timeoutMs)
        const record = (outcome: {
            readonly etag: string | null
            readonly lastModified: string | null
            readonly error: string | null
            readonly failures: number
            readonly nextPollAt: number
        }) =>
            options.store.recordPoll({
                feedId: feed.id,
                at,
                etag: outcome.etag,
                lastModified: outcome.lastModified,
                nextPollAt: outcome.nextPollAt,
                error: outcome.error,
                failures: outcome.failures,
            })

        // Revalidated on every poll, whatever the stored row says: only a
        // credential-free HTTPS address is ever handed to the fetcher, whose
        // own egress policy then pins the request to verified public addresses.
        let storedUrl: URL
        try {
            storedUrl = new URL(feed.url)
        } catch {
            throw new FeedPollFailure('invalid_url: the stored feed address is not a URL')
        }
        if (
            storedUrl.protocol !== 'https:' ||
            storedUrl.username !== '' ||
            storedUrl.password !== ''
        ) {
            throw new FeedPollFailure('invalid_url: feeds are polled over public HTTPS only')
        }

        let response: FeedFetchResponse
        try {
            response = await options.fetcher(feed.url, { headers, signal: timeout })
        } catch (error) {
            throw new FeedPollFailure(describeFailure(error))
        }
        if (response.status === 304) {
            await record({
                etag: feed.etag,
                lastModified: feed.lastModified,
                error: null,
                failures: 0,
                nextPollAt: at + intervalMs,
            })
            return { outcome: 'unchanged' as const, newItems: 0 }
        }
        if (response.status >= 300 && response.status < 400) {
            throw new FeedPollFailure(`redirect_not_followed: the feed answered ${response.status}`)
        }
        if (response.status !== 200) {
            throw new FeedPollFailure(`the feed answered ${response.status}`)
        }
        if (response.bodyTruncated || response.body.byteLength > maximumBodyBytes) {
            throw new FeedPollFailure('response_too_large')
        }
        let parsed
        try {
            parsed = parseFeed(textDecoder.decode(response.body))
        } catch (error) {
            if (error instanceof FeedParseError) throw new FeedPollFailure(error.code)
            throw error
        }
        // One transaction per item: the item row, its draft and the post_id
        // linking them commit together. A retry skips earlier drafts and
        // starts again with the item whose transaction failed.
        let drafts = 0
        for (const item of parsed.items) {
            const itemId = newId()
            const inserted = await options.store.insertItemWithDraft({
                projectId: feed.projectId,
                feedId: feed.id,
                itemId,
                postId: newId(),
                actorId: feed.createdByActorId,
                item,
                draftTitle: item.title,
                draftText: draftTextFor(item),
                seenAt: at,
            })
            if (inserted !== null) {
                drafts += 1
                if (options.onItemIngested !== undefined) {
                    try {
                        await options.onItemIngested({
                            projectId: feed.projectId,
                            feedId: feed.id,
                            itemId: inserted.id,
                            title: inserted.title,
                            link: inserted.link,
                            summary: inserted.summary,
                            publishedAt: inserted.publishedAt,
                        })
                    } catch (error) {
                        options.onError?.(error, { feedId: feed.id })
                    }
                }
            }
        }
        await record({
            etag: response.headers.etag ?? feed.etag,
            lastModified: response.headers['last-modified'] ?? feed.lastModified,
            error: null,
            failures: 0,
            nextPollAt: at + intervalMs,
        })
        return { outcome: 'updated' as const, newItems: drafts, drafts }
    }

    async function pollOnce(): Promise<FeedPollReport> {
        const at = now()
        const installation = await options.store.readSettings()
        if (!installation.enabled) {
            return {
                ranAt: at,
                skipped: 'installation_disabled',
                due: 0,
                polled: 0,
                unchanged: 0,
                newItems: 0,
                drafts: 0,
                failed: 0,
                feeds: [],
            }
        }
        const due = await options.store.due(at, batchSize)
        const feeds: {
            feedId: string
            outcome: 'updated' | 'unchanged' | 'failed'
            newItems: number
            error?: string
        }[] = []
        let polled = 0
        let unchanged = 0
        let newItems = 0
        let drafts = 0
        let failed = 0
        for (const feed of due) {
            try {
                const result = await pollFeed(feed, at)
                polled += 1
                if (result.outcome === 'unchanged') unchanged += 1
                else {
                    newItems += result.newItems
                    drafts += 'drafts' in result ? result.drafts : 0
                }
                feeds.push({
                    feedId: feed.id,
                    outcome: result.outcome,
                    newItems: result.newItems,
                })
            } catch (error) {
                failed += 1
                const reason =
                    error instanceof FeedPollFailure ? error.message : describeFailure(error)
                feeds.push({ feedId: feed.id, outcome: 'failed', newItems: 0, error: reason })
                options.onError?.(error, { feedId: feed.id })
                const failures = feed.consecutiveFailures + 1
                try {
                    await options.store.recordPoll({
                        feedId: feed.id,
                        at,
                        etag: feed.etag,
                        lastModified: feed.lastModified,
                        nextPollAt: at + backoffFor(failures),
                        error: reason.slice(0, feedPollingDefaults.maximumErrorLength),
                        failures,
                    })
                } catch (recordError) {
                    options.onError?.(recordError, { feedId: feed.id })
                }
            }
        }
        return {
            ranAt: at,
            skipped: null,
            due: due.length,
            polled,
            unchanged,
            newItems,
            drafts,
            failed,
            feeds,
        }
    }

    return {
        pollOnce,
        start() {
            if (timer !== undefined) return
            const tick = () => {
                if (running !== undefined) return
                running = pollOnce().finally(() => {
                    running = undefined
                })
                running.catch(error => options.onError?.(error, {}))
            }
            timer = setInterval(tick, options.intervalMs ?? feedPollingDefaults.intervalMs)
            // A restart should not wait a whole interval before the first check.
            tick()
        },
        async stop() {
            if (timer !== undefined) clearInterval(timer)
            timer = undefined
            await running?.catch(() => undefined)
        },
    }
}

class FeedPollFailure extends Error {}

function describeFailure(error: unknown): string {
    if (error instanceof Error) return error.message
    return String(error)
}
