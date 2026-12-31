/**
 * What an address typed for a project source leads to. Studio, the phone, the API, the command line
 * and MCP all read an address with this one rule.
 */
export type SourceAddress =
    | {
          readonly kind: 'repository'
          readonly service: 'github' | 'gitlab'
          /** `owner/name`, or `group/subgroup/name` on GitLab. */
          readonly name: string
          readonly address: string
      }
    | {
          readonly kind: 'web'
          readonly host: string
          /** The whole site. */
          readonly site: string
          /** The one page the address names; null when it is the home page. */
          readonly page: string | null
      }

/** First parts of a GitHub or GitLab path that belong to the service, not to somebody. */
const servicePaths: ReadonlySet<string> = new Set([
    'about',
    'apps',
    'blog',
    'collections',
    'customer-stories',
    'enterprise',
    'explore',
    'features',
    'help',
    'login',
    'marketplace',
    'notifications',
    'orgs',
    'pricing',
    'search',
    'security',
    'settings',
    'site',
    'sponsors',
    'topics',
    'trending',
    'users',
])

/** The address, or null while what is written is not one. */
export function readSourceAddress(typed: string): SourceAddress | null {
    const text = typed.trim()
    if (text === '' || /\s/u.test(text)) return null
    let url: URL
    try {
        url = new URL(/^[a-z][a-z0-9+.-]*:\/\//iu.test(text) ? text : `https://${text}`)
    } catch {
        return null
    }
    if (url.protocol === 'http:') url.protocol = 'https:'
    const host = url.hostname.toLowerCase().replace(/\.+$/u, '')
    if (
        url.protocol !== 'https:' ||
        url.username !== '' ||
        url.password !== '' ||
        url.port !== '' ||
        !/[^.]\.[^.]{2,}$/u.test(host)
    )
        return null
    url.hash = ''

    const service = { 'github.com': 'github', 'gitlab.com': 'gitlab' } as const
    const at = service[host.replace(/^www\./u, '') as keyof typeof service]
    if (at !== undefined) {
        const parts = url.pathname.split('/').filter(part => part !== '')
        // On GitLab a repository may be deep in groups, and `-` starts what is inside it.
        const inside = parts.indexOf('-')
        const named = (
            at === 'github' ? parts.slice(0, 2) : inside === -1 ? parts : parts.slice(0, inside)
        ).map((part, index, all) =>
            index === all.length - 1 ? part.replace(/\.git$/iu, '') : part
        )
        if (named.length >= 2 && named.at(-1) !== '' && !servicePaths.has(named[0]!.toLowerCase()))
            return {
                kind: 'repository',
                service: at,
                name: named.join('/'),
                address: `https://${at}.com/${named.join('/')}`,
            }
    }
    return {
        kind: 'web',
        host,
        site: `https://${host}/`,
        page: url.pathname === '/' && url.search === '' ? null : url.href,
    }
}

/** Social networks whose profiles sources cannot read yet. */
const socialSourceDomains: readonly (readonly [string, string])[] = [
    ['instagram.com', 'Instagram'],
    ['x.com', 'X'],
    ['twitter.com', 'X'],
    ['facebook.com', 'Facebook'],
    ['fb.com', 'Facebook'],
    ['linkedin.com', 'LinkedIn'],
    ['tiktok.com', 'TikTok'],
    ['threads.net', 'Threads'],
    ['threads.com', 'Threads'],
    ['bsky.app', 'Bluesky'],
    ['youtube.com', 'YouTube'],
    // cspell:ignore youtu
    ['youtu.be', 'YouTube'],
    ['pinterest.com', 'Pinterest'],
    ['pin.it', 'Pinterest'],
    ['snapchat.com', 'Snapchat'],
    ['twitch.tv', 'Twitch'],
]

/** Name of the social network when an address points to a profile sources cannot read yet. */
export function unsupportedSocialSource(hostOrUrl: string): string | null {
    const trimmed = hostOrUrl.trim().toLowerCase()
    if (trimmed === '') return null
    let host = trimmed
    if (trimmed.includes('://') || trimmed.includes('/')) {
        const parsed = readSourceAddress(trimmed)
        if (parsed === null || parsed.kind !== 'web') return null
        host = parsed.host
    }
    host = host.replace(/\.+$/u, '')
    for (const [domain, label] of socialSourceDomains)
        if (host === domain || host.endsWith(`.${domain}`)) return label
    return null
}

const addressTokenPattern =
    /(?:https?:\/\/[^\s<>[\]"'«»“”]+|(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}(?:\/[^\s<>()[\]"'«»“”]*)?)/giu

/** An address as it was meant: without the end of the sentence, with the brackets it opened. */
function meant(token: string): string {
    let text = token.replace(/[.,;:!?]+$/u, '')
    while (text.endsWith(')') && text.split(')').length > text.split('(').length)
        text = text.slice(0, -1).replace(/[.,;:!?]+$/u, '')
    return text
}

/** What they typed, without quoted blocks, code and references. */
const ownTyped = (said: string) =>
    said
        .replace(/^[ \t]*>.*$/gmu, ' ')
        .replace(/```[\s\S]*?(?:```|$)|`[^`\n]*`/gu, ' ')
        .replace(/@\[[^\]\n]*\]\([^)\n]*\)/gu, ' ')

function pageKey(address: string): string | null {
    try {
        const url = new URL(/^https?:\/\//iu.test(address) ? address : `https://${address}`)
        return `${url.host}${url.pathname.replace(/\/+$/u, '')}${url.search}`
    } catch {
        return null
    }
}

/** Whether what they typed holds a web address. */
export const holdsAddress = (said: string): boolean =>
    [...ownTyped(said).matchAll(addressTokenPattern)].some(
        match => readSourceAddress(meant(match[0])) !== null
    )

/** Whether the person wrote the address of exactly this page. */
export function personGavePage(said: string, url: string): boolean {
    const wanted = pageKey(url)
    return (
        wanted !== null &&
        [...ownTyped(said).matchAll(addressTokenPattern)].some(
            match => pageKey(meant(match[0])) === wanted
        )
    )
}

/**
 * Whether the person themselves wrote this source address in their own message (outside quoted
 * blocks and code). An address that only appeared in a page, comment or issue never passes.
 */
export function personGaveSourceAddress(said: string, targetAddress: string): boolean {
    const target = readSourceAddress(targetAddress)
    if (target === null) return false
    const own = ownTyped(said)
    for (const match of own.matchAll(addressTokenPattern)) {
        const candidate = readSourceAddress(meant(match[0]))
        if (candidate === null) continue
        if (target.kind === 'repository') {
            if (
                candidate.kind === 'repository' &&
                candidate.address.toLowerCase() === target.address.toLowerCase()
            )
                return true
            continue
        }
        if (candidate.kind !== 'web') continue
        const targetUrl = target.page ?? target.site
        const candidateUrl = candidate.page ?? candidate.site
        if (
            candidateUrl.toLowerCase() === targetUrl.toLowerCase() ||
            candidate.site.toLowerCase() === targetUrl.toLowerCase() ||
            (target.page === null && candidate.host === target.host)
        )
            return true
    }
    // Also recognise "owner/repo" when the person named a GitHub or GitLab repository in prose.
    if (target.kind === 'repository') {
        const lower = own.toLowerCase()
        if (lower.includes(target.name.toLowerCase())) return true
    }
    return false
}
