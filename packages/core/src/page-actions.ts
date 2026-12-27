// cspell:ignore substack producthunt ycombinator indiehackers stackoverflow wikipédia quora bsky tumblr hashnode gitlab
/**
 * How far the Assistant goes by itself in the person's own browser (SPEC-031). The same rules serve
 * the server, which shows the card, and the extension, which refuses what needed one.
 */

/** Chosen in the panel, at any time: everything it was asked, or a card before some of it. */
export const pageAutonomies = ['all', 'sending', 'each'] as const
export type PageAutonomy = (typeof pageAutonomies)[number]
export const defaultPageAutonomy: PageAutonomy = 'all'

const word = (words: string) =>
    new RegExp(`(?<![\\p{L}\\p{N}])(?:${words})(?![\\p{L}\\p{N}])`, 'iu')

/** Names people use for a site, and where it is. */
const knownSites: Readonly<Record<string, readonly string[]>> = {
    reddit: ['reddit.com'],
    github: ['github.com'],
    gitlab: ['gitlab.com'],
    facebook: ['facebook.com'],
    instagram: ['instagram.com'],
    threads: ['threads.net', 'threads.com'],
    youtube: ['youtube.com'],
    linkedin: ['linkedin.com'],
    twitter: ['x.com', 'twitter.com'],
    x: ['x.com', 'twitter.com'],
    bluesky: ['bsky.app'],
    mastodon: ['mastodon.social'],
    tiktok: ['tiktok.com'],
    pinterest: ['pinterest.com'],
    medium: ['medium.com'],
    substack: ['substack.com'],
    'product hunt': ['producthunt.com'],
    'hacker news': ['news.ycombinator.com'],
    'indie hackers': ['indiehackers.com'],
    'stack overflow': ['stackoverflow.com'],
    'daily.dev': ['daily.dev'],
    'dev.to': ['dev.to'],
    hashnode: ['hashnode.com'],
    wikipedia: ['wikipedia.org'],
    wikipédia: ['wikipedia.org'],
    quora: ['quora.com'],
    tumblr: ['tumblr.com'],
    discord: ['discord.com'],
    slack: ['slack.com'],
    telegram: ['web.telegram.org'],
    gmail: ['mail.google.com'],
    google: ['google.com'],
}

const within = (host: string, domain: string) => host === domain || host.endsWith(`.${domain}`)

/**
 * Whether the person named this site: its address, or a name everybody knows. Anything else was
 * found in a page or made up, so what was read elsewhere may not be carried there unseen.
 */
export function namesSite(texts: readonly string[], address: string): boolean {
    if (!URL.canParse(address)) return false
    const { hostname } = new URL(address)
    return texts.some(text => {
        const said = text.toLowerCase()
        for (const [host] of said.matchAll(
            /(?:[\p{L}\p{N}-]+\.)+[\p{L}\p{N}-]{2,}|\d+(?:\.\d+){3}|localhost/gu
        ))
            if (within(hostname, host.replace(/^www\./, ''))) return true
        return Object.entries(knownSites).some(
            ([name, domains]) =>
                domains.some(domain => within(hostname, domain)) &&
                word(name.replaceAll('.', '\\.')).test(said)
        )
    })
}

/** The networks whose rules forbid what the extension does. The person decides, for each. */
export const optInNetworks = ['x', 'linkedin'] as const
export type OptInNetwork = (typeof optInNetworks)[number]

export function optInNetwork(address: string | undefined): OptInNetwork | null {
    if (address === undefined || !/^https?:\/\//i.test(address) || !URL.canParse(address))
        return null
    const host = new URL(address).hostname.replace(/\.$/, '')
    if (within(host, 'x.com') || within(host, 'twitter.com')) return 'x'
    return within(host, 'linkedin.com') ? 'linkedin' : null
}
