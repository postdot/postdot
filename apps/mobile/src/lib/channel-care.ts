import type { Channel, PostdotClient, PublisherConnection } from '@postdot/client'

import { MobileApiError, parseApiError, unwrap } from './api'
import { studioKey, type StudioMessageKey } from './studio-messages'

export type ChannelHealth = 'healthy' | 'expires_soon' | 'reconnect_required' | 'failing'

export interface ChannelStanding {
    readonly word: StudioMessageKey
    readonly tone: 'quiet' | 'attention' | 'danger'
    /** Connecting again, in Studio, is what puts it right. */
    readonly reconnect: boolean
}

/**
 * The state of a channel, in Studio's order: one that stopped answering is
 * never called merely about to expire. Null for a channel kept by hand.
 */
export function channelStanding(
    channel: Pick<Channel, 'state' | 'executionMode'>,
    connection: PublisherConnection['state'] | null,
    health: ChannelHealth | null
): ChannelStanding | null {
    const quiet = (word: StudioMessageKey): ChannelStanding => ({
        word,
        tone: 'quiet',
        reconnect: false,
    })
    const broken = (word: StudioMessageKey, tone: 'attention' | 'danger'): ChannelStanding => ({
        word,
        tone,
        reconnect: true,
    })
    if (channel.state === 'archived') return quiet(studioKey('channel_archived'))
    if (channel.executionMode === 'manual') return null
    if (health === 'failing') return broken(studioKey('channel_connection_failing_label'), 'danger')
    if (health === 'reconnect_required' || connection === 'reconnect_required')
        return broken(studioKey('publisher_reconnect_required_status'), 'attention')
    if (health === 'expires_soon')
        return broken(studioKey('channel_connection_expires_soon_label'), 'attention')
    if (connection === 'active') return quiet(studioKey('channel_connected'))
    if (connection === 'revoked') return broken(studioKey('publisher_access_revoked'), 'danger')
    return broken(studioKey('channel_needs_connection'), 'attention')
}

export interface PostingSlot {
    /** 0 is Sunday. */
    readonly weekday: number
    readonly minuteOfDay: number
}

export interface PostingRhythm {
    readonly revision: number
    readonly timeZone: string
    readonly dailyMax: number | null
    readonly weeklyMax: number | null
    readonly minimumIntervalMs: number | null
    readonly slots: readonly PostingSlot[]
}

/** Adds a time to a day, in order and once. */
export function withSlot(
    slots: readonly PostingSlot[],
    added: PostingSlot
): readonly PostingSlot[] {
    return slots.some(
        ({ weekday, minuteOfDay }) => weekday === added.weekday && minuteOfDay === added.minuteOfDay
    )
        ? slots
        : [...slots, added].sort(
              (one, other) => one.weekday - other.weekday || one.minuteOfDay - other.minuteOfDay
          )
}

/** The channel routes the shared client type leaves out, as the server declares them. */
interface ChannelRoutes {
    readonly cadence: {
        get(): Promise<
            Answer<{ readonly rules: PostingRhythm | null; readonly canManage: boolean }>
        >
        put(
            body: Omit<PostingRhythm, 'revision'> & { readonly expectedRevision: number }
        ): Promise<Answer<unknown>>
    }
    readonly archive: { post(body: Revision): Promise<Answer<unknown>> }
    readonly restore: { post(body: Revision): Promise<Answer<unknown>> }
    patch(body: Revision & { readonly name: string }): Promise<Answer<unknown>>
}

interface Revision {
    readonly expectedRevision: number
}

interface Answer<T> {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}

const routes = (client: PostdotClient, projectId: string, channelId: string) =>
    client.api.projects({ projectId }).channels({ channelId }) as unknown as ChannelRoutes

function settled(answer: Answer<unknown>): void {
    if (answer.error !== null) throw parseApiError(answer.status, answer.error)
}

/** A channel as the server last gave it: a change made on an older one is refused. */
export interface KeptChannel {
    readonly id: string
    readonly revision: number
}

export async function getRhythm(client: PostdotClient, projectId: string, channelId: string) {
    return unwrap(await routes(client, projectId, channelId).cadence.get())
}

export async function saveRhythm(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    { revision, ...rhythm }: PostingRhythm
): Promise<void> {
    settled(
        await routes(client, projectId, channelId).cadence.put({
            ...rhythm,
            expectedRevision: revision,
        })
    )
}

export async function renameChannel(
    client: PostdotClient,
    projectId: string,
    channel: KeptChannel,
    name: string
): Promise<void> {
    settled(
        await routes(client, projectId, channel.id).patch({
            name,
            expectedRevision: channel.revision,
        })
    )
}

/** Puts a channel away, or brings it back. */
export async function setChannelArchived(
    client: PostdotClient,
    projectId: string,
    channel: KeptChannel,
    archived: boolean
): Promise<void> {
    const route = routes(client, projectId, channel.id)
    const body = { expectedRevision: channel.revision }
    settled(await (archived ? route.archive.post(body) : route.restore.post(body)))
}

/** Why the server left a channel as it was, or null when it did not say. */
export function channelRefusal(error: unknown): StudioMessageKey | null {
    if (!(error instanceof MobileApiError) || error.status !== 409) return null
    if (error.blockers.includes('active_work')) return studioKey('channel_blocked_work')
    if (error.blockers.includes('pending_authorization'))
        return studioKey('channel_blocked_authorization')
    if (error.blockers.includes('shared')) return studioKey('channel_blocked_shared')
    return studioKey('channel_blocked_generic')
}
