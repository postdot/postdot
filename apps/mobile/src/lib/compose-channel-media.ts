/**
 * The media one channel has of its own while a post is edited. Everything attached lives in one
 * pool, named by key: the post shows the pool but what is `hidden`, and a channel shows the post's
 * media until it has a list of its own.
 */
export interface ChannelMedia {
    readonly own: Readonly<Record<string, readonly string[]>>
    /** In the pool for a channel only, not for the post. */
    readonly hidden: readonly string[]
}

export const noChannelMedia: ChannelMedia = { own: {}, hidden: [] }

interface Keyed {
    readonly key: string
}

/** What the post shows, or one channel. A key that left the pool is passed over. */
export function mediaShown<T extends Keyed>(
    pool: readonly T[],
    state: ChannelMedia,
    channelId: string | null
): readonly T[] {
    const own = channelId === null ? undefined : state.own[channelId]
    if (own === undefined) return pool.filter(({ key }) => !state.hidden.includes(key))
    return own.flatMap(key => pool.find(item => item.key === key) ?? [])
}

const usedByAChannel = (state: ChannelMedia, key: string) =>
    Object.values(state.own).some(keys => keys.includes(key))

/** Gives a channel this list. What the post does not show stays the channel's. */
export function withOwnMedia(
    state: ChannelMedia,
    channelId: string,
    keys: readonly string[],
    shared: readonly string[]
): ChannelMedia {
    return {
        own: { ...state.own, [channelId]: [...new Set(keys)] },
        hidden: [...new Set([...state.hidden, ...keys.filter(key => !shared.includes(key))])],
    }
}

/** The channel follows the post again. */
export function withoutOwnMedia(state: ChannelMedia, channelId: string): ChannelMedia {
    const { [channelId]: _, ...own } = state.own
    return { ...state, own }
}

/** The post shows exactly these keys, among those it holds. */
export function withSharedMedia(
    state: ChannelMedia,
    pool: readonly string[],
    shared: readonly string[]
): ChannelMedia {
    return { ...state, hidden: pool.filter(key => !shared.includes(key)) }
}

/** Keys nobody shows any more: they leave the pool. */
export function unusedMedia(state: ChannelMedia): readonly string[] {
    return state.hidden.filter(key => !usedByAChannel(state, key))
}

/** An edited picture takes the place of the first one, for the post and for its channels. */
export function replaceChannelMediaKey(
    state: ChannelMedia,
    from: string,
    to: string
): ChannelMedia {
    const swap = (keys: readonly string[]) => keys.map(key => (key === from ? to : key))
    return {
        own: Object.fromEntries(Object.entries(state.own).map(([id, keys]) => [id, swap(keys)])),
        hidden: swap(state.hidden),
    }
}

export interface MediaRef {
    readonly assetId: string
    readonly accessibilityText?: string
}

/** The media a saved channel version carries, or null when its shape carries none. */
export function contentMedia(
    content: Readonly<Record<string, unknown>> | null
): readonly MediaRef[] | null {
    if (content === null || !Array.isArray(content.media)) return null
    return content.media.flatMap((entry: unknown) => {
        if (typeof entry !== 'object' || entry === null) return []
        const { assetId, accessibilityText } = entry as Record<string, unknown>
        if (typeof assetId !== 'string') return []
        return [
            typeof accessibilityText === 'string' ? { assetId, accessibilityText } : { assetId },
        ]
    })
}

const sameAssets = (one: readonly MediaRef[], two: readonly MediaRef[]) =>
    one.length === two.length && one.every(({ assetId }, at) => assetId === two[at]?.assetId)

/** Whether a channel version shows other media than its post, or shows them in another order. */
export function hasOwnMedia(
    content: Readonly<Record<string, unknown>> | null,
    source: readonly MediaRef[]
): boolean {
    const media = contentMedia(content)
    return media !== null && !sameAssets(media, source)
}

/** The lists found in a saved post, and the media only its channels hold. */
export function readChannelMedia(
    source: readonly MediaRef[],
    publications: readonly {
        readonly channelId: string
        readonly content: Readonly<Record<string, unknown>> | null
    }[],
    keyOf: (assetId: string) => string
): { readonly state: ChannelMedia; readonly more: readonly MediaRef[] } {
    const shared = source.map(({ assetId }) => keyOf(assetId))
    const more = new Map<string, MediaRef>()
    let state = noChannelMedia
    for (const { channelId, content } of publications) {
        if (!hasOwnMedia(content, source)) continue
        const media = contentMedia(content)!
        for (const ref of media)
            if (!shared.includes(keyOf(ref.assetId))) more.set(ref.assetId, ref)
        state = withOwnMedia(
            state,
            channelId,
            media.map(({ assetId }) => keyOf(assetId)),
            shared
        )
    }
    return { state, more: [...more.values()] }
}
