import { parseQuoteUrl } from '@postdot/core'

import * as m from '@/paraglide/messages.js'

import type { ProviderFieldDefinition } from './contract'

/** The post a channel version quotes, pasted as a link or picked from the channel's own posts. */
export function quoteField(
    provider: string,
    revisions: readonly string[]
): ProviderFieldDefinition {
    return {
        kind: `provider:${provider}:quote`,
        path: '/quoteUrl',
        label: locale => m.quote_target({}, { locale }),
        supports(profile) {
            if (!profile || typeof profile !== 'object' || !('execution' in profile)) return false
            const execution = profile.execution as Record<string, unknown> | null
            return (
                execution?.kind === 'built_in' &&
                execution.contractId === provider &&
                revisions.includes(String(execution.revision))
            )
        },
        loadControl: () => import('./quote-control'),
        summarize: value => {
            const url = parseQuoteUrl(value)
            return url ? `${url.hostname}${url.pathname}` : ''
        },
    }
}

/** `@name` from the first path segment that names an account, for the quoted card. */
export function quoteHandle(url: URL, pattern: RegExp, host = false): string | null {
    const name = pattern.exec(url.pathname)?.[1]
    if (!name) return null
    if (!host || name.includes('@')) return `@${name}`
    return `@${name}@${url.hostname}`
}
