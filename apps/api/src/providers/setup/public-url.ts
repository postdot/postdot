/**
 * The public address this installation gives a provider, and whether that
 * address can serve as an OAuth redirect.
 *
 * Every registered callback must match the deployed origin and base path
 * exactly, so one wrong deployment value breaks every provider at once. The
 * inspector keeps that judgement in one place: Studio shows the callback, the
 * warning and the link to where the address is set, and the API, MCP and CLI
 * report the same answer.
 */
export type PublicUrlProblem = 'missing' | 'invalid' | 'localhost' | 'plain_http'

export interface InstallationPublicUrl {
    /** `origin` plus base path, without a trailing slash; null when unusable. */
    readonly value: string | null
    readonly problem: PublicUrlProblem | null
}

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

function isLoopbackHostname(hostname: string): boolean {
    const host = hostname.toLowerCase()
    return LOOPBACK_HOSTNAMES.has(host) || host.endsWith('.localhost')
}

/**
 * Reads the configured public address. A loopback address is reported before
 * plain HTTP, because "localhost" is the reason the platform refuses the
 * redirect; `plain_http` is reserved for an http origin the wider network can
 * reach.
 */
export function readInstallationPublicUrl(raw: string | null | undefined): InstallationPublicUrl {
    const trimmed = raw?.trim() ?? ''
    if (trimmed === '') return { value: null, problem: 'missing' }
    let url: URL
    try {
        url = new URL(trimmed)
    } catch {
        return { value: null, problem: 'invalid' }
    }
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
        return { value: null, problem: 'invalid' }
    }
    if (url.hostname === '') return { value: null, problem: 'invalid' }
    // A query string or fragment is never part of a base address: the callback
    // is joined to the origin and base path only.
    const base = `${url.origin}${url.pathname.replace(/\/+$/u, '')}`
    if (isLoopbackHostname(url.hostname)) return { value: base, problem: 'localhost' }
    if (url.protocol === 'http:') return { value: base, problem: 'plain_http' }
    return { value: base, problem: null }
}

/**
 * Joins a base address and a callback path. A trailing slash on the base and a
 * base path from a subdirectory deployment both survive, which a bare
 * `new URL(path, base)` would drop.
 */
export function buildCallbackUrl(publicUrl: string, callbackPath: string): string {
    const base = publicUrl.trim().replace(/\/+$/u, '')
    const path = callbackPath.trim().replace(/^\/+/u, '')
    if (base === '' || path === '') {
        throw new Error('A callback URL needs a public address and a callback path')
    }
    return `${base}/${path}`
}
