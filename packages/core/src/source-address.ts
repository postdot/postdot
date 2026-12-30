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
