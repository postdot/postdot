import {
    foldPastPage,
    pastPageIsBefore,
    pastPostsLimits,
    type KeptMessage,
    type PastMessage,
    type PastPost,
} from '@postdot/core'
import type { AccessStore, PastPostImport, PastPostsClaim, PastPostsStore } from '@postdot/db'

import type { HistoryFailure, HistoryReader } from '../../providers/history-contract'
import { historyReader } from '../../providers/history-registry'
import type { ProviderFetcher } from '../../providers/worker-context'
import type { PublisherRuntime } from '../publishers/runtime'
import type { PastPictureCopier } from './pictures'

const minute = 60_000
const hour = 60 * minute

export const pastPostsDefaults = {
    /** How often a waiting import is looked for, besides being woken by a start. */
    intervalMs: 5_000,
    /** Imports read at once in the installation. */
    atOnce: 2,
    /** How long a server that disappeared keeps an import from the others. */
    leaseMs: 2 * minute,
    /** The waits after a network that does not answer. The last one ends the import. */
    retries: [30_000, 2 * minute, 10 * minute, 30 * minute, hour],
    /** The wait when a network asks for a pause without saying how long. */
    pauseMs: 5 * minute,
    longestPauseMs: 24 * hour,
} as const

export interface PastPostsRuntimeOptions {
    readonly store: PastPostsStore
    readonly access: Pick<AccessStore, 'canAccessProject'>
    readonly publisher: PublisherRuntime
    readonly pictures: PastPictureCopier
    readonly fetcher: ProviderFetcher
    readonly readers?: readonly HistoryReader[]
    readonly now?: () => number
    readonly intervalMs?: number
    readonly onError?: (error: unknown, context: { readonly projectId?: string }) => void
}

/**
 * Brings past posts (SPEC-030) on the server that leads: one page at a time, one post in each
 * transaction. The place it reached is in the database after every page, so whatever interrupts
 * it, the next run goes on from there.
 */
export function createPastPostsRuntime(options: PastPostsRuntimeOptions) {
    const { access, pictures, publisher, store } = options
    const now = options.now ?? Date.now
    const running = new Set<Promise<void>>()
    let timer: ReturnType<typeof setInterval> | undefined
    let closing = new AbortController()
    let looking: Promise<void> | undefined
    const lease = () => now() + pastPostsDefaults.leaseMs

    async function connectionOf({ channelId, projectId, requestedByUserId }: PastPostImport) {
        const connection = await publisher.publisherStore.getPublisherConnection(
            projectId,
            channelId,
            requestedByUserId
        )
        return connection?.state === 'active' ? connection : null
    }

    /** Copies the pictures of a post, and remembers them until the post is written. */
    async function copyPictures(claim: PastPostsClaim, row: PastPostImport, post: PastPost) {
        const { projectId, requestedByUserId } = row
        const copied: string[] = []
        let missed = 0
        const kept = async (message: PastMessage): Promise<KeptMessage> => {
            const media: { assetId: string; description: string | null }[] = []
            const wanted = row.copyPictures
                ? message.pictures.slice(0, pastPostsLimits.pictures)
                : []
            for (const picture of wanted) {
                const assetId = await pictures.copy(projectId, requestedByUserId, picture.url)
                if (assetId === null) missed += 1
                else {
                    copied.push(assetId)
                    media.push({ assetId, description: picture.description })
                    await store.holdAssets(claim, copied)
                }
                await store.renew(claim, lease())
            }
            return { text: message.text, media }
        }
        const first = await kept(post.first)
        const replies: KeptMessage[] = []
        for (const reply of post.replies) replies.push(await kept(reply))
        return { first, replies, copied, missed }
    }

    /** What to do after a page that did not come. True goes on at once. */
    async function afterFailure(
        claim: PastPostsClaim,
        row: PastPostImport,
        failure: HistoryFailure
    ): Promise<boolean> {
        const at = now()
        switch (failure.kind) {
            case 'refused':
                await store.finish(claim, failure.problem, at)
                return false
            case 'pause': {
                const longest = at + pastPostsDefaults.longestPauseMs
                await store.pause(claim, {
                    resumeAt: Math.min(failure.until ?? at + pastPostsDefaults.pauseMs, longest),
                    failures: row.failures,
                    at,
                })
                return false
            }
            case 'cursor_lost':
                // Twice in a row, it is the network that is lost.
                if (row.cursor !== null) return store.startPass(claim, at, false)
                await store.finish(claim, 'invalid_response', at)
                return false
            case 'again': {
                const wait = pastPostsDefaults.retries[row.failures]
                if (wait === undefined) await store.finish(claim, failure.problem, at)
                else
                    await store.pause(claim, {
                        resumeAt: at + wait,
                        failures: row.failures + 1,
                        at,
                    })
                return false
            }
        }
    }

    /** Reads and keeps one page. False when this run is over, whatever the reason. */
    async function turn(claim: PastPostsClaim, row: PastPostImport): Promise<boolean> {
        const { channelId, projectId, requestedByUserId, since } = row
        if (!(await access.canAccessProject(projectId, requestedByUserId, 'editor'))) {
            await store.finish(claim, 'forbidden', now())
            return false
        }
        // Pictures of a post that was never written, after a crash.
        if (row.looseAssetIds.length > 0) {
            await pictures.release(projectId, requestedByUserId, row.looseAssetIds)
            await store.holdAssets(claim, [])
        }
        const connection = await connectionOf(row)
        const reader = historyReader(connection?.providerId ?? null, options.readers)
        if (connection === null || typeof reader === 'string') {
            await store.finish(claim, 'reconnect', now())
            return false
        }
        if ((await reader.unsupported?.({ publisher, projectId, connection })) != null) {
            await store.finish(claim, 'missing_permission', now())
            return false
        }
        if (row.maxReads < (reader.smallestPage ?? 1) || row.brought >= pastPostsLimits.posts) {
            await store.finish(claim, null, now(), row.cursor !== null)
            return false
        }

        const limit = Math.min(reader.pageSize, row.maxReads)
        const reserved = reader.billed === true ? limit : 0
        if (reserved > 0 && !(await store.reserveReads(claim, reserved))) return false
        const page = await reader.read({
            publisher,
            projectId,
            connection,
            fetcher: options.fetcher,
            signal: closing.signal,
            now,
            cursor: row.cursor,
            limit,
            since,
        })
        if (page.kind !== 'page' && reserved > 0) await store.reserveReads(claim, -reserved)
        if (closing.signal.aborted) {
            await store.pause(claim, { resumeAt: now(), failures: row.failures, at: now() })
            return false
        }
        if (page.kind !== 'page') return afterFailure(claim, row, page)

        const folded = foldPastPage(page.messages, row.waiting)
        const posts = folded.posts.filter(post => since === null || post.first.publishedAt >= since)
        const known = await store.known(
            channelId,
            posts.map(post => post.first),
            row.startedAt
        )
        let alreadyHere = [...known.values()].filter(when => when === 'before').length
        let brought = row.brought
        for (const post of posts) {
            if (known.has(post.first.externalId)) continue
            // The rest of this page is read again by the next run.
            if (brought >= pastPostsLimits.posts) {
                await store.finish(claim, null, now(), true)
                return false
            }
            if (closing.signal.aborted) {
                await store.pause(claim, { resumeAt: now(), failures: row.failures, at: now() })
                return false
            }
            if (!(await store.renew(claim, lease()))) return false
            const { copied, first, missed, replies } = await copyPictures(claim, row, post)
            const result = await store.keep(claim, {
                post,
                first,
                replies,
                provider: reader.id,
                provenance: reader.provenance,
                missed,
                at: now(),
            })
            if (result === 'brought' || result === 'joined') brought += 1
            else {
                await pictures.release(projectId, requestedByUserId, copied)
                await store.holdAssets(claim, [])
                if (result === 'lost') return false
                if (result === 'channel_changed') {
                    await store.finish(claim, 'channel_changed', now())
                    return false
                }
                alreadyHere += 1
            }
            // Publishing and Studio go first.
            await Bun.sleep(0)
        }

        const turned = await store.turnPage(claim, {
            cursor: page.cursor,
            waiting: folded.waiting,
            read: page.read,
            reserved,
            leftOut: folded.leftOut,
            alreadyHere,
            at: now(),
            leaseExpiresAt: lease(),
        })
        if (!turned) return false
        // An earlier run already read everything from here down to the start of the range.
        const covered =
            row.coveredTo !== null &&
            row.coveredFrom !== null &&
            row.coveredFrom <= (since ?? 0) &&
            pastPageIsBefore(page.messages, row.coveredTo - 24 * hour)
        if (page.cursor !== null && !pastPageIsBefore(page.messages, since) && !covered) return true

        // Posts may have come out while this one waited: look at the top once more.
        if (row.passStartedAt !== null && now() - row.passStartedAt > hour)
            return store.startPass(claim, now(), true)
        await store.finish(claim, null, now())
        return false
    }

    async function bring(claim: PastPostsClaim, taken: PastPostImport): Promise<void> {
        let row: PastPostImport | null = taken
        try {
            while (row !== null && (await turn(claim, row)))
                row = await store.get(taken.projectId, taken.channelId)
        } catch (error) {
            options.onError?.(error, { projectId: taken.projectId })
            // The page is read again; what it already wrote is recognized.
            await afterFailure(claim, row ?? taken, {
                kind: 'again',
                problem: 'unavailable',
            }).catch(failure => options.onError?.(failure, { projectId: taken.projectId }))
        }
    }

    /** Takes what waits, up to the number read at once. */
    async function look(): Promise<void> {
        while (!closing.signal.aborted) {
            const token = crypto.randomUUID()
            const taken = await store.claim({
                token,
                at: now(),
                leaseMs: pastPostsDefaults.leaseMs,
                limit: pastPostsDefaults.atOnce,
            })
            if (taken === null) return
            const work = bring({ importId: taken.id, token }, taken).finally(() => {
                running.delete(work)
            })
            running.add(work)
        }
    }

    function wake(): void {
        if (timer === undefined || looking !== undefined) return
        looking = look()
            .catch(error => options.onError?.(error, {}))
            .finally(() => {
                looking = undefined
            })
    }

    return {
        wake,
        /** Everything that can be done now, for tests and for one-off runs. */
        async settle(): Promise<void> {
            await look()
            while (running.size > 0) {
                await Promise.all(running)
                await look()
            }
        },
        async start(): Promise<void> {
            if (timer !== undefined) return
            closing = new AbortController()
            timer = setInterval(wake, options.intervalMs ?? pastPostsDefaults.intervalMs)
            wake()
        },
        async stop(): Promise<void> {
            if (timer !== undefined) clearInterval(timer)
            timer = undefined
            closing.abort()
            await looking
            await Promise.all(running)
        },
    }
}

export type PastPostsRuntime = ReturnType<typeof createPastPostsRuntime>
