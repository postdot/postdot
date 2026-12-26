import { webAddress } from './capture'

/**
 * The networks whose composer opens already filled, by the address each one offers for it, and the
 * sites where nothing of this extension runs (SPEC-031, step 2).
 */

export interface HandoffMedia {
    readonly assetId: string
    readonly description: string
}

/** One message of a post: most posts have one, a thread has several. */
export interface HandoffMessage {
    readonly text: string
    readonly media: readonly HandoffMedia[]
}

export interface HandoffContent {
    readonly title: string
    /** False when the title is only the name of the post in Postdot. */
    readonly titled: boolean
    readonly messages: readonly HandoffMessage[]
}

export type NetworkId = 'x' | 'daily'

interface Composer {
    readonly address: string
    /** False when the text is too long for an address: the person pastes it. */
    readonly filled: boolean
}

interface Network {
    readonly name: string
    readonly composer: (content: HandoffContent) => Composer
    /** The address of a published post, or nothing when this one is not a post. */
    readonly post: (address: URL) => string
}

/** Browsers take more, but servers refuse the request beyond about this. */
const longestComposerAddress = 7_000

function filledComposer(base: string, fields: Readonly<Record<string, string>>): Composer {
    const query = Object.entries(fields)
        .filter(([, value]) => value !== '')
        .map(([name, value]) => `${name}=${encodeURIComponent(value)}`)
        .join('&')
    const address = query === '' ? base : `${base}?${query}`
    return address.length <= longestComposerAddress
        ? { address, filled: true }
        : { address: base, filled: false }
}

const firstMessage = (content: HandoffContent) => content.messages[0] ?? { text: '', media: [] }

const dailyLongestTitle = 250

export const networks: Readonly<Record<NetworkId, Network>> = {
    x: {
        name: 'X',
        composer: content =>
            filledComposer('https://x.com/intent/tweet', { text: firstMessage(content).text }),
        post({ hostname, pathname }) {
            if (!/^(?:www\.|mobile\.)?(?:x|twitter)\.com$/.test(hostname)) return ''
            const [, author, id] = /^\/(\w+)\/status\/(\d+)(?:\/|$)/.exec(pathname) ?? []
            return id === undefined ? '' : `https://x.com/${author}/status/${id}`
        },
    },
    daily: {
        name: 'daily.dev',
        composer({ title, messages }) {
            const base = 'https://app.daily.dev/squads/create'
            const { text, media } = messages[0] ?? { text: '', media: [] }
            // A comment above a link is what daily.dev calls sharing it.
            const link = webAddress(/(?:^|\n)(https?:\/\/\S+)\s*$/.exec(text)?.[1])
            if (title === '' && link !== '' && media.length === 0)
                return filledComposer(base, {
                    link,
                    body: text.replace(/https?:\/\/\S+\s*$/, '').trim(),
                })
            // A title it would cut is a paragraph.
            return title.length > dailyLongestTitle
                ? filledComposer(base, { body: `${title}\n\n${text}` })
                : filledComposer(base, { title, body: text })
        },
        post({ hostname, origin, pathname }) {
            if (!/^(?:app\.|www\.)?daily\.dev$/.test(hostname)) return ''
            const post = /^\/posts\/[\w-]+/.exec(pathname)?.[0]
            return post === undefined ? '' : `${origin}${post}`
        },
    },
}

/** The network of a channel: its own rules say it, or the name the person gave it. */
export function networkOf(channel: {
    readonly name: string
    readonly contractId?: string
}): NetworkId | null {
    if (channel.contractId !== undefined) return channel.contractId === 'x' ? 'x' : null
    if (/\bdaily\.?\s?dev\b/i.test(channel.name)) return 'daily'
    return /^\s*x\s*$|\bx\.com\b|\btwitter\b/i.test(channel.name) ? 'x' : null
}

/** The address of the post in a tab. A network without a known shape gives any web address. */
export function publishedAddress(network: NetworkId | null, address: string | undefined): string {
    const known = webAddress(address)
    if (known === '' || network === null) return known
    return networks[network].post(new URL(known))
}

/** X and LinkedIn threaten the account of a person whose browser runs scripts in their pages. */
export function refusesScripts(address: string | undefined): boolean {
    const known = webAddress(address)
    return known !== '' && /(?:^|\.)(?:x|twitter|linkedin)\.com$/.test(new URL(known).hostname)
}
