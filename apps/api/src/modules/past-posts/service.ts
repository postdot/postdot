import {
    pastPostsLimits,
    pastPostsPictureBytes,
    pastPostsSince,
    type PastPostsRange,
    type PastPostsUnsupported,
} from '@postdot/core'
import type { AccessStore, PastPostImport, PastPostsStore } from '@postdot/db'

import type { HistoryReader } from '../../providers/history-contract'
import { historyReader } from '../../providers/history-registry'
import type { PublisherRuntime } from '../publishers/runtime'
import type { PastPictureCopier } from './pictures'

export class PastPostsError extends Error {
    constructor(
        readonly status: 400 | 403 | 404 | 409,
        readonly code: string,
        message: string
    ) {
        super(message)
    }
}

/** What can be asked for a channel, and where its import stands. */
export interface PastPostsStatus {
    readonly channelId: string
    readonly network: string | null
    readonly available: boolean
    readonly unavailable: PastPostsUnsupported | null
    /** The network bills every message read, so an import names its largest number first. */
    readonly billed: boolean
    readonly limits: {
        readonly posts: number
        readonly picturesPerPost: number
        /** The most room copied pictures can take for that many posts. */
        readonly pictureBytes: number
    }
    readonly import: PastPostImport | null
    /** Imported posts still here, and what undoing would do to them. */
    readonly imported: number
    readonly removes: number
    readonly keeps: number
}

const undoBatch = 50

export interface PastPostsServiceOptions {
    readonly store: PastPostsStore
    readonly access: Pick<AccessStore, 'canAccessProject'>
    readonly publisher: PublisherRuntime
    readonly pictures?: Pick<PastPictureCopier, 'release'>
    readonly active: (projectId: string) => Promise<boolean>
    /** False where nothing may be read from outside, such as a public demonstration. */
    readonly enabled?: boolean
    readonly readers?: readonly HistoryReader[]
    readonly wake?: () => void
    readonly now?: () => number
}

/** Asking for past posts, following an import, stopping it and undoing it (SPEC-030). */
export function createPastPostsService(options: PastPostsServiceOptions) {
    const { access, pictures, publisher, store } = options
    const now = options.now ?? Date.now

    async function requireChannel(userId: string, projectId: string, channelId: string) {
        const channel = (await access.canAccessProject(projectId, userId))
            ? await store.channel(projectId, channelId)
            : null
        if (channel === null) throw new PastPostsError(404, 'not_found', 'Channel not found.')
        return channel
    }

    async function requireEditor(userId: string, projectId: string) {
        if (
            !(await access.canAccessProject(projectId, userId, 'editor')) ||
            !(await options.active(projectId))
        )
            throw new PastPostsError(
                403,
                'forbidden',
                'Ask a project editor to bring or remove past posts.'
            )
    }

    async function support(userId: string, projectId: string, channelId: string) {
        const channel = await requireChannel(userId, projectId, channelId)
        const found = historyReader(channel.network, options.readers)
        const no = (unavailable: PastPostsUnsupported) => ({
            network: channel.network,
            unavailable,
            billed: typeof found !== 'string' && found.billed === true,
        })
        if (channel.manual) return no('manual_channel')
        if (typeof found === 'string') return no(found)
        const connection = await publisher.publisherStore.getPublisherConnection(
            projectId,
            channelId,
            userId
        )
        if (
            !channel.active ||
            options.enabled === false ||
            connection?.state !== 'active' ||
            connection.providerId !== found.id
        )
            return no('not_connected')
        const refused = (await found.unsupported?.({ publisher, projectId, connection })) ?? null
        return {
            network: channel.network,
            unavailable: refused,
            billed: found.billed === true,
        }
    }

    async function status(
        userId: string,
        projectId: string,
        channelId: string
    ): Promise<PastPostsStatus> {
        const { billed, network, unavailable } = await support(userId, projectId, channelId)
        const [current, imported, removable] = await Promise.all([
            store.get(projectId, channelId),
            store.count(projectId, channelId),
            store.removable(projectId, channelId),
        ])
        return {
            channelId,
            network,
            available: unavailable === null,
            unavailable,
            billed,
            limits: {
                posts: pastPostsLimits.posts,
                picturesPerPost: pastPostsLimits.pictures,
                pictureBytes:
                    pastPostsLimits.posts * pastPostsLimits.pictures * pastPostsPictureBytes,
            },
            import: current,
            imported,
            ...removable,
        }
    }

    return {
        status,
        /** The channels with an import, or with posts that came from one. */
        async list(userId: string, projectId: string) {
            if (!(await access.canAccessProject(projectId, userId)))
                throw new PastPostsError(404, 'not_found', 'Project not found.')
            return store.list(projectId)
        },
        async start(
            userId: string,
            projectId: string,
            channelId: string,
            input: {
                readonly range: PastPostsRange
                readonly copyPictures: boolean
                readonly maximum?: number
            }
        ): Promise<PastPostsStatus> {
            const { billed, unavailable } = await support(userId, projectId, channelId)
            await requireEditor(userId, projectId)
            if (unavailable !== null)
                throw new PastPostsError(409, 'past_posts_unavailable', refusals[unavailable])
            if (billed && input.maximum === undefined)
                throw new PastPostsError(
                    400,
                    'past_posts_maximum_required',
                    'This network bills every post that is read. Say how many may be read at most.'
                )
            const at = now()
            const { kind } = await store.start({
                projectId,
                channelId,
                userId,
                range: input.range,
                since: pastPostsSince(input.range, at),
                copyPictures: input.copyPictures,
                maxReads: Math.min(input.maximum ?? pastPostsLimits.reads, pastPostsLimits.reads),
                at,
            })
            if (kind === 'already_running')
                throw new PastPostsError(
                    409,
                    'past_posts_running',
                    'The past posts of this channel are already on their way.'
                )
            if (kind === 'elsewhere')
                throw new PastPostsError(
                    409,
                    'past_posts_elsewhere',
                    'Another project is bringing the past posts of this channel.'
                )
            if (kind === 'not_found')
                throw new PastPostsError(404, 'not_found', 'Channel not found.')
            options.wake?.()
            return status(userId, projectId, channelId)
        },
        /** What arrived stays. Stopping an import that is over changes nothing. */
        async stop(userId: string, projectId: string, channelId: string) {
            await requireChannel(userId, projectId, channelId)
            await requireEditor(userId, projectId)
            await store.stop(projectId, channelId, now())
            return status(userId, projectId, channelId)
        },
        /** Takes imported posts out of Postdot. Nothing leaves the network. */
        async undo(userId: string, projectId: string, channelId: string) {
            await requireChannel(userId, projectId, channelId)
            await requireEditor(userId, projectId)
            const current = await store.get(projectId, channelId)
            if (current?.state === 'queued' || current?.state === 'running')
                throw new PastPostsError(
                    409,
                    'past_posts_running',
                    'Stop the import before you remove its posts.'
                )
            let removed = 0
            const pictureIds: string[] = []
            for (;;) {
                const batch = await store.undo({ projectId, channelId, limit: undoBatch })
                if (batch.removed === 0) break
                removed += batch.removed
                pictureIds.push(...batch.assetIds)
                await Bun.sleep(0)
            }
            const { keeps } = await store.removable(projectId, channelId)
            await store.closeUndo({ projectId, channelId, userId, removed, at: now() })
            // Each picture is looked for in the whole project before it goes, which nobody waits for.
            // One that stays behind is only a picture of the library that no post uses.
            void pictures
                ?.release(projectId, userId, pictureIds)
                .catch(error => console.error('[postdot-past-posts] pictures not released', error))
            return { removed, kept: keeps }
        },
    }
}

export type PastPostsService = ReturnType<typeof createPastPostsService>

const refusals: Readonly<Record<PastPostsUnsupported, string>> = {
    no_reliable_history: 'This network gives no reliable list of the posts of an account.',
    wider_authorization:
        'Reading past posts would need a wider authorization than the one this account gave.',
    billed_reads_off:
        'This network bills every post that is read, and an administrator has not allowed it.',
    manual_channel: 'This channel is published by hand: no account is connected to read from.',
    not_connected: 'Connect the account of this channel first.',
}
