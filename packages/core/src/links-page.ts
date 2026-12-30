/**
 * The public page of links of a project (SPEC-028): who it is, the addresses that matter, and the
 * posts that just went out. These rules decide what may be on it, for every client and for the
 * page itself.
 */

export const linksPageLimits = {
    title: 80,
    description: 280,
    links: 30,
    label: 80,
    url: 2_048,
    nameMin: 3,
    nameMax: 40,
    channels: 100,
    hiddenPosts: 500,
} as const

/** How long a name left behind still leads to the page of the same project. */
export const linksPageFormerNameMs = 90 * 24 * 60 * 60 * 1_000

export const linksPagePostCounts = [0, 3, 6, 9] as const
export type LinksPagePostCount = (typeof linksPagePostCounts)[number]

export const linksPageAppearances = ['auto', 'light', 'dark', 'color'] as const
export type LinksPageAppearance = (typeof linksPageAppearances)[number]

/**
 * The accents a page chooses from. Each holds white text at 4.5:1 or better, so a colour can never
 * make a page unreadable; `linksPageAccents.test` measures them.
 */
export const linksPageAccents = {
    ink: '#1c1c1c',
    blue: '#1f56d8',
    violet: '#6d3fd1',
    pink: '#b8246f',
    red: '#bc2a2a',
    orange: '#a84b05',
    green: '#17704a',
    teal: '#0f6a75',
} as const
export type LinksPageAccent = keyof typeof linksPageAccents

export interface LinksPageLink {
    readonly id: string
    readonly label: string
    readonly url: string
    /** Drawn full while the others are quiet. One at most. */
    readonly featured: boolean
}

/** What the person sets. Everything else on the page is read when it is opened. */
export interface LinksPageContent {
    /** Empty follows the name of the project. */
    readonly title: string
    readonly description: string
    readonly links: readonly LinksPageLink[]
    /** The channels whose public posts feed the page. */
    readonly channelIds: readonly string[]
    readonly postCount: LinksPagePostCount
    /** Posts kept off the page. */
    readonly hiddenPostIds: readonly string[]
    /** Held at the top of the latest posts. */
    readonly pinnedPostId: string | null
    readonly appearance: LinksPageAppearance
    readonly accent: LinksPageAccent
    readonly showCredit: boolean
    readonly allowIndexing: boolean
}

export const emptyLinksPage: LinksPageContent = {
    title: '',
    description: '',
    links: [],
    channelIds: [],
    postCount: 6,
    hiddenPostIds: [],
    pinnedPostId: null,
    appearance: 'auto',
    accent: 'ink',
    showCredit: true,
    allowIndexing: false,
}

/** The page of a project as its members see it. */
export interface LinksPage {
    readonly projectId: string
    /** What follows `/l/`. Null until an owner chooses one. */
    readonly name: string | null
    readonly enabled: boolean
    /** Whether visitors could open it at some moment. */
    readonly publishedAt: number | null
    readonly content: LinksPageContent
    /** Zero before anything was saved. */
    readonly revision: number
    readonly updatedBy: string | null
    readonly updatedByName: string | null
    readonly updatedAt: number | null
}

export type LinksPageContentProblem =
    | {
          readonly field: 'title' | 'description' | 'links' | 'channelIds' | 'hiddenPostIds'
          readonly problem: 'too_long'
      }
    | {
          readonly field: 'label' | 'url'
          readonly linkId: string
          readonly problem: 'empty' | 'too_long' | 'address'
      }
    | { readonly field: 'links'; readonly problem: 'repeated' | 'featured' }

const longer = (text: string, limit: number) => [...text].length > limit

/** What may be kept, tidied, and what the person has to correct. */
export function checkLinksPageContent(input: LinksPageContent): {
    readonly content: LinksPageContent
    readonly problems: readonly LinksPageContentProblem[]
} {
    const problems: LinksPageContentProblem[] = []
    const title = input.title.replace(/\s+/gu, ' ').trim()
    const description = input.description.trim()
    const channelIds = [...new Set(input.channelIds)]
    const hiddenPostIds = [...new Set(input.hiddenPostIds)]
    if (longer(title, linksPageLimits.title)) problems.push({ field: 'title', problem: 'too_long' })
    if (longer(description, linksPageLimits.description))
        problems.push({ field: 'description', problem: 'too_long' })
    if (input.links.length > linksPageLimits.links)
        problems.push({ field: 'links', problem: 'too_long' })
    if (channelIds.length > linksPageLimits.channels)
        problems.push({ field: 'channelIds', problem: 'too_long' })
    if (hiddenPostIds.length > linksPageLimits.hiddenPosts)
        problems.push({ field: 'hiddenPostIds', problem: 'too_long' })
    if (new Set(input.links.map(link => link.id)).size < input.links.length)
        problems.push({ field: 'links', problem: 'repeated' })
    if (input.links.filter(link => link.featured).length > 1)
        problems.push({ field: 'links', problem: 'featured' })
    const links = input.links.map(link => {
        const label = link.label.replace(/\s+/gu, ' ').trim()
        const address = linksPageAddress(link.url)
        if (label === '') problems.push({ field: 'label', linkId: link.id, problem: 'empty' })
        else if (longer(label, linksPageLimits.label))
            problems.push({ field: 'label', linkId: link.id, problem: 'too_long' })
        if (link.url.trim() === '')
            problems.push({ field: 'url', linkId: link.id, problem: 'empty' })
        else if (address === null)
            problems.push({ field: 'url', linkId: link.id, problem: 'address' })
        return { id: link.id, label, url: address ?? link.url.trim(), featured: link.featured }
    })
    return {
        content: { ...input, title, description, channelIds, hiddenPostIds, links },
        problems,
    }
}

const reservedNames = new Set([
    'about',
    'admin',
    'api',
    'app',
    'assets',
    'dashboard',
    'help',
    'login',
    'postdot',
    'privacy',
    'setup',
    'share',
    'support',
    'terms',
])

export type LinksPageNameProblem = 'length' | 'characters' | 'reserved'

/** A name reads the same however it was typed. */
export function normalizeLinksPageName(typed: string): string {
    return typed.trim().toLowerCase()
}

export function linksPageNameProblem(name: string): LinksPageNameProblem | null {
    if (name.length < linksPageLimits.nameMin || name.length > linksPageLimits.nameMax)
        return 'length'
    if (!/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(name)) return 'characters'
    return reservedNames.has(name) ? 'reserved' : null
}

/** A name to begin from: the project's, in the letters an address takes. */
export function suggestLinksPageName(projectName: string): string {
    const plain = projectName
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, linksPageLimits.nameMax)
        .replace(/-+$/, '')
    return linksPageNameProblem(plain) === null ? plain : ''
}

/** An address with its scheme: an email or a phone number is recognized as people write them. */
function withScheme(typed: string): string {
    if (/^[^\s@/:?#]+@[^\s@/:?#]+\.[^\s@/:?#]+$/.test(typed)) return `mailto:${typed}`
    const phone = /^\+?[\d ().-]+$/.test(typed) && !/^\d{1,3}(\.\d{1,3}){3}$/.test(typed)
    const digits = typed.replace(/\D/g, '')
    if (phone && digits.length >= 6 && digits.length <= 15)
        return `tel:${typed.startsWith('+') ? '+' : ''}${digits}`
    return /^[a-z][a-z0-9+.-]*:/i.test(typed) ? typed : `https://${typed}`
}

/**
 * The address a link opens, or null when it may not be on a page. One typed without its scheme
 * is an email, a phone number, or else a web address, as browsers read it.
 */
export function linksPageAddress(typed: string): string | null {
    const value = withScheme(typed.trim())
    if (value.length > linksPageLimits.url || /[\s\p{Cc}]/u.test(value)) return null
    let url: URL
    try {
        url = new URL(value)
    } catch {
        return null
    }
    if (url.protocol === 'mailto:') return /^[^@]+@[^@]+$/.test(url.pathname) ? url.href : null
    if (url.protocol === 'tel:') return /^\+?[0-9().-]{3,}$/.test(url.pathname) ? url.href : null
    if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
    // A password in an address would be read by everybody who opens the page.
    if (url.username !== '' || url.password !== '') return null
    return url.hostname.includes('.') || url.hostname === 'localhost' ? url.href : null
}

/** Networks whose posts are read by a closed group, whatever address they have. */
const closedNetworks = new Set(['discord', 'slack', 'matrix', 'declarative_http'])

/** The one value of each network's own setting that means "everybody", where it has such a setting. */
const publicWhen: Readonly<
    Record<string, { readonly field: string; readonly value: unknown; readonly byDefault: boolean }>
> = {
    mastodon: { field: 'visibility', value: 'public', byDefault: true },
    misskey: { field: 'visibility', value: 'public', byDefault: true },
    pixelfed: { field: 'visibility', value: 'public', byDefault: true },
    // Nothing said keeps a video private on these two.
    youtube: { field: 'privacy', value: 'public', byDefault: false },
    tiktok: { field: 'privacyLevel', value: 'PUBLIC_TO_EVERYONE', byDefault: false },
    devto: { field: 'published', value: true, byDefault: true },
    medium: { field: 'publish_status', value: 'public', byDefault: true },
    ghost: { field: 'status', value: 'published', byDefault: true },
    wordpress: { field: 'status', value: 'publish', byDefault: true },
}

/**
 * The network behind a channel, as the rules below name it: null for a channel published by hand
 * on a network Postdot does not know.
 */
export function linksPageNetwork(
    execution: { readonly kind: string; readonly contractId?: string } | null | undefined
): string | null {
    if (execution === null || execution === undefined || execution.kind === 'manual') return null
    return execution.kind === 'built_in' ? (execution.contractId ?? null) : execution.kind
}

/** Whether a network can feed a page at all. */
export function linksPageTakesNetwork(network: string | null): boolean {
    return network === null || !closedNetworks.has(network)
}

/**
 * Whether what was published can be shown to everybody. The page only repeats what is public
 * already, so anything unclear stays off it.
 */
export function isPubliclyPublished(input: {
    /** The network, or null for a channel published by hand. */
    readonly network: string | null
    readonly content: Readonly<Record<string, unknown>>
    readonly externalUrl: string | null
    readonly removed: boolean
}): boolean {
    const { content, externalUrl, network, removed } = input
    if (removed || externalUrl === null || !linksPageTakesNetwork(network)) return false
    if (!/^https?:\/\//i.test(externalUrl)) return false
    // t.me/c/… only opens for the members of a private channel.
    if (network === 'telegram' && /^https?:\/\/t\.me\/c\//i.test(externalUrl)) return false
    const rule = network === null ? undefined : publicWhen[network]
    if (rule === undefined) return true
    const said = content[rule.field]
    return said === undefined || said === null ? rule.byDefault : said === rule.value
}

const addressInText = /https?:\/\/[^\s<>"'“”«»]+/giu

/** The first web address a post names: where somebody who comes from that post wants to go. */
export function firstAddressIn(text: string): string | null {
    for (const match of text.matchAll(addressInText)) {
        // Punctuation that ends the sentence is not part of the address, unless it opened there.
        let found = match[0].replace(/[.,;:!?…]+$/u, '')
        while (/[)\]]$/.test(found)) {
            const close = found.at(-1)!
            const open = close === ')' ? '(' : '['
            if (found.split(open).length > found.split(close).length - 1) break
            found = found.slice(0, -1).replace(/[.,;:!?…]+$/u, '')
        }
        const address = linksPageAddress(found)
        if (address !== null) return address
    }
    return null
}

/** What a card says of a post: its title, or its first words without the address it leads to. */
export function linksPagePostLabel(title: string | null, text: string, limit = 110): string {
    const named = title?.trim() ?? ''
    const words = (named === '' ? text.replace(addressInText, ' ') : named)
        .replace(/\s+/gu, ' ')
        .trim()
    if ([...words].length <= limit) return words
    const cut = [...words].slice(0, limit).join('')
    const space = cut.lastIndexOf(' ')
    return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).replace(/[\s,;:.–—-]+$/u, '')}…`
}

/** Where each network shows an account, from the handle or the id it gave when it was connected. */
const profileOnNetwork: Readonly<
    Record<
        string,
        (account: {
            readonly handle: string | null
            readonly id: string
            readonly destination: string
            readonly origin: string | null
        }) => string | null
    >
> = {
    bluesky: ({ handle, id }) => `https://bsky.app/profile/${handle ?? id}`,
    dailydev: ({ handle }) => handle && `https://daily.dev/${handle}`,
    devto: ({ handle }) => handle && `https://dev.to/${handle}`,
    facebook: ({ destination }) =>
        /^\d+$/.test(destination) ? `https://www.facebook.com/${destination}` : null,
    ghost: ({ origin }) => origin,
    instagram: ({ handle }) => handle && `https://www.instagram.com/${handle}/`,
    mastodon: ({ handle, origin }) => (handle && origin ? `${origin}/@${handle}` : null),
    medium: ({ handle }) => handle && `https://medium.com/@${handle}`,
    pinterest: ({ handle }) => handle && `https://www.pinterest.com/${handle}/`,
    telegram: ({ destination }) =>
        /^@\w+$/.test(destination) ? `https://t.me/${destination.slice(1)}` : null,
    threads: ({ handle }) => handle && `https://www.threads.com/@${handle}`,
    wordpress: ({ origin }) => origin,
    x: ({ handle }) => handle && `https://x.com/${handle}`,
    youtube: ({ id }) => (/^UC[\w-]+$/.test(id) ? `https://www.youtube.com/channel/${id}` : null),
}

/**
 * The public profile a channel publishes to, or null when Postdot cannot tell. The website given
 * to a channel is often the project's own, so it only counts when it is on the network itself.
 */
export function linksPageProfileAddress(input: {
    readonly network: string | null
    readonly websiteUrl: string | null
    readonly account: {
        readonly externalAccountId: string
        readonly externalAccountName: string | null
        readonly destinationId: string | null
        readonly endpointOrigin: string | null
    } | null
}): string | null {
    const { account, network } = input
    if (network === null || !linksPageTakesNetwork(network)) return null
    const web = (address: string | null | undefined) =>
        address && /^https?:\/\//i.test(address) ? linksPageAddress(address) : null
    const typed = web(input.websiteUrl)
    if (typed !== null && new URL(typed).hostname.split('.').includes(network)) return typed
    if (account === null) return null
    const name = account.externalAccountName?.trim().replace(/^@/, '') ?? ''
    return web(
        profileOnNetwork[network]?.({
            handle: /^[\w.-]+$/.test(name) ? name : null,
            id: account.externalAccountId,
            destination: account.destinationId ?? account.externalAccountId,
            origin: account.endpointOrigin,
        })
    )
}
