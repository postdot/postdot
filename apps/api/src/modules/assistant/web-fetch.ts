import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'

import {
    createNetworkControlledBinaryFetcher,
    CustomHttpPolicyError,
    CustomHttpResolutionError,
} from '@postdot/custom-http'

import type { htmlToMarkdown } from './html-markdown'
import type { WebNetworkOptions } from './web-search'

/**
 * The Assistant's `web_fetch` (SPEC-019): one public page, read in process. Every hop is
 * resolved and checked by the shared outbound policy with no private exceptions, connects to
 * the checked address, and must not point at this installation. Redirects, bytes, time and
 * parallel reads are bounded. No browser runs and no page code executes.
 */

export const webFetchLimits = {
    maxRedirects: 5,
    maxResponseBytes: 2 * 1024 * 1024,
    maxDecodedBytes: 4 * 1024 * 1024,
    maxMarkdownLength: 12_000,
    timeoutMs: 15_000,
    concurrency: 3,
} as const

export type WebFetchErrorCode =
    | 'invalid_url'
    | 'blocked'
    | 'not_found'
    | 'refused'
    | 'unsupported'
    | 'too_large'
    | 'too_many_redirects'
    | 'unavailable'

export class WebFetchError extends Error {
    constructor(
        readonly code: WebFetchErrorCode,
        message: string
    ) {
        super(message)
        this.name = 'WebFetchError'
    }
}

export interface WebPage {
    /** The address that answered, after redirects. */
    readonly url: string
    readonly title: string
    readonly markdown: string
    readonly truncated: boolean
    readonly retrievedAt: number
}

// The HTML parser loads on the first page read, so an installation without web search never
// holds it in memory.
let converter: Promise<typeof htmlToMarkdown> | undefined
function loadConverter() {
    converter ??= import('./html-markdown').then(module => module.htmlToMarkdown)
    return converter
}

const userAgent = 'Postdot-Assistant (+https://postdot.app/docs)'
const textTypes = new Set(['text/plain', 'text/markdown', 'text/x-markdown'])
const htmlTypes = new Set(['text/html', 'application/xhtml+xml'])

function normalizeHost(hostname: string): string {
    return hostname
        .replace(/^\[|\]$/g, '')
        .replace(/\.+$/, '')
        .toLowerCase()
}

function hostOf(origin: string): string | null {
    try {
        return normalizeHost(new URL(origin).hostname)
    } catch {
        return null
    }
}

/** Parses a requested or redirected address; plain HTTP is upgraded to HTTPS. */
function target(value: string, base?: URL): URL {
    let url: URL
    try {
        url = base === undefined ? new URL(value) : new URL(value, base)
    } catch {
        throw new WebFetchError('invalid_url', 'That is not a web address.')
    }
    if (url.protocol === 'http:') url.protocol = 'https:'
    if (url.protocol !== 'https:')
        throw new WebFetchError('invalid_url', 'Only web pages (https) can be read.')
    if (url.username !== '' || url.password !== '')
        throw new WebFetchError('invalid_url', 'Addresses with credentials cannot be read.')
    if (url.port !== '' && url.port !== '443')
        throw new WebFetchError('invalid_url', 'Only pages on the standard web port can be read.')
    url.hash = ''
    return url
}

function decompress(body: Uint8Array, encoding: string | undefined): Uint8Array {
    const value = (encoding ?? 'identity').trim().toLowerCase()
    if (value === '' || value === 'identity') return body
    const options = { maxOutputLength: webFetchLimits.maxDecodedBytes }
    try {
        if (value === 'gzip' || value === 'x-gzip') return gunzipSync(body, options)
        if (value === 'deflate') return inflateSync(body, options)
        if (value === 'br') return brotliDecompressSync(body, options)
    } catch {
        throw new WebFetchError('too_large', 'The page is too large or its encoding is broken.')
    }
    throw new WebFetchError('unsupported', 'The page uses an unsupported encoding.')
}

function decode(body: Uint8Array, charset: string | undefined): string {
    try {
        return new TextDecoder((charset ?? 'utf-8') as 'utf-8').decode(body)
    } catch {
        return new TextDecoder('utf-8').decode(body)
    }
}

function statusError(status: number): WebFetchError {
    if (status === 404 || status === 410)
        return new WebFetchError('not_found', `The page does not exist (${status}).`)
    if (status === 401 || status === 403 || status === 429 || status === 451)
        return new WebFetchError(
            'refused',
            `The site refused to share this page (${status}). Use another public source.`
        )
    return new WebFetchError('unavailable', `The site answered ${status}.`)
}

export function createWebPageFetcher(options: {
    /** Origins that reach this installation, which the Assistant never reads. */
    readonly ownOrigins: readonly string[]
    readonly network?: WebNetworkOptions
    readonly now?: () => number
    readonly timeoutMs?: number
}) {
    const now = options.now ?? Date.now
    const ownHosts = new Set(options.ownOrigins.map(hostOf).filter(host => host !== null))
    // No private-destination rules: the operator's custom HTTP exceptions never apply here.
    const fetcher = createNetworkControlledBinaryFetcher({
        privateDestinations: [],
        maxResponseBytes: webFetchLimits.maxResponseBytes,
        ...(options.network?.resolveHostname === undefined
            ? {}
            : { resolveHostname: options.network.resolveHostname }),
        ...(options.network?.requester === undefined
            ? {}
            : { requester: options.network.requester }),
    })
    let running = 0

    async function hop(url: URL, signal: AbortSignal) {
        if (ownHosts.has(normalizeHost(url.hostname)))
            throw new WebFetchError(
                'blocked',
                'The Assistant does not read this Postdot installation.'
            )
        try {
            return await fetcher(url, {
                method: 'GET',
                headers: {
                    accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,text/markdown;q=0.9',
                    'accept-encoding': 'identity',
                    'user-agent': userAgent,
                },
                signal,
            })
        } catch (error) {
            if (error instanceof WebFetchError) throw error
            if (error instanceof CustomHttpPolicyError)
                throw new WebFetchError('blocked', 'Only public web addresses can be read.')
            if (error instanceof CustomHttpResolutionError)
                throw new WebFetchError('unavailable', 'That site could not be found.')
            if (error instanceof Error && error.name === 'TimeoutError')
                throw new WebFetchError('unavailable', 'The site did not answer in time.')
            if (signal.aborted)
                throw new WebFetchError('unavailable', 'The site did not answer in time.')
            throw new WebFetchError('unavailable', 'The site could not be reached.')
        }
    }

    return {
        async fetch(address: string, signal?: AbortSignal): Promise<WebPage> {
            let url = target(address.trim())
            if (running >= webFetchLimits.concurrency)
                throw new WebFetchError('unavailable', 'Too many pages are being read. Try again.')
            running += 1
            const timeout = AbortSignal.timeout(options.timeoutMs ?? webFetchLimits.timeoutMs)
            const combined = signal === undefined ? timeout : AbortSignal.any([signal, timeout])
            try {
                for (let redirects = 0; ; redirects += 1) {
                    const response = await hop(url, combined)
                    if (response.status >= 300 && response.status < 400) {
                        const location = response.headers.location
                        if (location === undefined)
                            throw new WebFetchError('unavailable', 'The site redirected nowhere.')
                        if (redirects >= webFetchLimits.maxRedirects)
                            throw new WebFetchError(
                                'too_many_redirects',
                                'The page redirects too many times.'
                            )
                        url = target(location, url)
                        continue
                    }
                    if (response.status >= 400) throw statusError(response.status)
                    const [type = '', ...parameters] = (response.headers['content-type'] ?? '')
                        .split(';')
                        .map(part => part.trim())
                    const mediaType = type.toLowerCase()
                    const html = htmlTypes.has(mediaType)
                    if (!html && !textTypes.has(mediaType))
                        throw new WebFetchError(
                            'unsupported',
                            `This is not a readable page (${mediaType || 'unknown type'}).`
                        )
                    const encoding = response.headers['content-encoding']
                    if (response.bodyTruncated && encoding !== undefined && encoding !== 'identity')
                        throw new WebFetchError('too_large', 'The page is too large to read.')
                    const charset = parameters
                        .find(part => part.toLowerCase().startsWith('charset='))
                        ?.slice(8)
                        .replace(/"/g, '')
                    const text = decode(decompress(response.body, encoding), charset)
                    const page = html
                        ? (await loadConverter())(text, url.href, webFetchLimits.maxMarkdownLength)
                        : {
                              title: '',
                              markdown: text.slice(0, webFetchLimits.maxMarkdownLength),
                              truncated: text.length > webFetchLimits.maxMarkdownLength,
                          }
                    return {
                        url: url.href,
                        title: page.title,
                        markdown: page.markdown,
                        truncated: page.truncated || response.bodyTruncated,
                        retrievedAt: now(),
                    }
                }
            } finally {
                running -= 1
            }
        },
    }
}
export type WebPageFetcher = ReturnType<typeof createWebPageFetcher>
