import type { Channel, PostdotClient, PublisherConnection } from '@postdot/client'
import type { AssistantBrowserAutonomyMode } from '@postdot/core'

import { MobileApiError, parseApiError, unwrap } from './api'
import { refusalWord } from './refusals'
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
    readonly 'assistant-instruction': {
        get(): Promise<Answer<{ readonly settings: AssistantInstruction | null }>>
        put(body: { readonly settings: AssistantInstruction | null }): Promise<Answer<unknown>>
    }
    readonly gif: {
        get(): Promise<Answer<{ readonly reupload: boolean }>>
        put(body: { readonly reupload: boolean }): Promise<Answer<unknown>>
    }
    readonly publisher: { delete(): Promise<Answer<unknown>> }
    readonly profile: {
        readonly upgrade: {
            post(body: {
                readonly profile: string
            }): Promise<
                Answer<{ readonly assessment: { readonly hasReviewRequired: boolean } | null }>
            >
        }
    }
    delete(body: Revision): Promise<Answer<unknown>>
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

/** What stands in the way of archiving, restoring or deleting. */
const blockers: Readonly<Record<string, StudioMessageKey>> = {
    publications: studioKey('channel_blocked_publications'),
    publisher: studioKey('channel_blocked_publisher'),
    pending_authorization: studioKey('channel_blocked_authorization'),
    shared: studioKey('channel_blocked_shared'),
    must_be_archived: studioKey('channel_blocked_archive'),
    active_work: studioKey('channel_blocked_work'),
}

/** Why a channel stayed as it was: every reason the server gave, as Studio lists them. */
export function channelRefusal(error: unknown): readonly StudioMessageKey[] {
    if (!(error instanceof MobileApiError) || error.code !== 'channel_lifecycle_conflict')
        return [refusalWord(error)]
    const generic = studioKey('channel_blocked_generic')
    if (error.blockers.length === 0) return [generic]
    return [...new Set(error.blockers.map(blocker => blockers[blocker] ?? generic))]
}

/** What Postdot does by itself when a post is due on a channel kept by hand. */
export interface AssistantInstruction {
    readonly instruction: string
    readonly browserProfile: string
    readonly autonomyMode: AssistantBrowserAutonomyMode
    readonly allowedDomains: readonly string[]
}

export async function getInstruction(
    client: PostdotClient,
    projectId: string,
    channelId: string
): Promise<{ readonly settings: AssistantInstruction | null }> {
    return unwrap(await routes(client, projectId, channelId)['assistant-instruction'].get())
}

export async function saveInstruction(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    settings: AssistantInstruction | null
): Promise<void> {
    settled(await routes(client, projectId, channelId)['assistant-instruction'].put({ settings }))
}

/** One host per line, or several on a line with commas. */
export const typedDomains = (text: string): readonly string[] =>
    text
        .split(/[\n,]+/u)
        .map(entry => entry.trim())
        .filter(Boolean)

/** Which of these channels take a GIF as a file of their own. */
export async function readGifUploads(
    client: PostdotClient,
    projectId: string,
    channelIds: readonly string[]
): Promise<Readonly<Record<string, boolean>>> {
    const read = await Promise.all(
        channelIds.map(async id => {
            const { reupload } = unwrap(await routes(client, projectId, id).gif.get())
            return [id, reupload] as const
        })
    )
    return Object.fromEntries(read)
}

export async function setGifUpload(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    reupload: boolean
): Promise<void> {
    settled(await routes(client, projectId, channelId).gif.put({ reupload }))
}

/** Lets go of the connected account, and keeps the channel. */
export async function disconnectChannel(
    client: PostdotClient,
    projectId: string,
    channelId: string
): Promise<void> {
    settled(await routes(client, projectId, channelId).publisher.delete())
}

/** For good, and only once it is archived. */
export async function deleteChannel(
    client: PostdotClient,
    projectId: string,
    channel: KeptChannel
): Promise<void> {
    settled(
        await routes(client, projectId, channel.id).delete({ expectedRevision: channel.revision })
    )
}

/**
 * Gives a channel kept by hand the rules of a platform. Answers whether some posts no longer fit
 * and need a look.
 */
export async function followPlatform(
    client: PostdotClient,
    projectId: string,
    channelId: string,
    platform: string
): Promise<boolean> {
    const { assessment } = unwrap(
        await routes(client, projectId, channelId).profile.upgrade.post({ profile: platform })
    )
    return assessment?.hasReviewRequired === true
}
