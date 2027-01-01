import { brotliDecompressSync, gunzipSync, inflateSync } from 'node:zlib'

import { projectSourceLimits, type ProjectSourceLimits } from '@postdot/core'
import {
    createNetworkControlledBinaryFetcher,
    CustomHttpPolicyError,
    CustomHttpResolutionError,
    type NetworkControlledFetcherOptions,
} from '@postdot/custom-http'

/**
 * Protected HTTP fetcher for project sources. Reuses `@postdot/custom-http` with
 * `privateDestinations: []` and refuses this installation's own origins on every
 * hop, including redirects, matching `apps/api/src/modules/assistant/web-fetch.ts`.
 */

export type SourceHttpErrorCode =
    | 'invalid_url'
    | 'blocked'
    | 'not_found'
    | 'refused'
    | 'unsupported'
    | 'too_large'
    | 'too_many_redirects'
    | 'unavailable'
    | 'empty'

export class SourceHttpError extends Error {
    constructor(
        readonly code: SourceHttpErrorCode,
        message: string
    ) {
        super(message)
        this.name = 'SourceHttpError'
    }
}

export interface SourceHttpResponse {
    readonly status: number
    readonly url: string
    readonly headers: Readonly<Record<string, string>>
    readonly body: Uint8Array
    readonly bodyTruncated: boolean
}

export interface SourceHttpOptions {
    readonly ownOrigins: readonly string[]
    readonly limits?: Partial<ProjectSourceLimits>
    readonly network?: Pick<NetworkControlledFetcherOptions, 'resolveHostname' | 'requester'>
}

const userAgent = 'Postdot-Sources (+https://postdot.app/docs)'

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

export function normalizePublicSourceUrl(value: string, base?: URL): URL {
    let url: URL
    try {
        url = base === undefined ? new URL(value) : new URL(value, base)
    } catch {
        throw new SourceHttpError('invalid_url', 'That is not a valid web address.')
    }
    if (url.protocol === 'http:') url.protocol = 'https:'
    if (url.protocol !== 'https:')
        throw new SourceHttpError('invalid_url', 'Only public web addresses (https) are allowed.')
    if (url.username !== '' || url.password !== '')
        throw new SourceHttpError('invalid_url', 'Addresses with credentials are not allowed.')
    if (url.port !== '' && url.port !== '443')
        throw new SourceHttpError('invalid_url', 'Only standard web ports (443) are allowed.')
    url.hash = ''
    return url
}

export function decompressHttpBody(
    body: Uint8Array,
    encoding: string | undefined,
    maxOutputLength: number
): Uint8Array {
    const value = (encoding ?? 'identity').trim().toLowerCase()
    if (value === '' || value === 'identity') return body
    const options = { maxOutputLength }
    try {
        if (value === 'gzip' || value === 'x-gzip') return gunzipSync(body, options)
        if (value === 'deflate') return inflateSync(body, options)
        if (value === 'br') return brotliDecompressSync(body, options)
    } catch {
        throw new SourceHttpError(
            'too_large',
            'The response is too large or its encoding is invalid.'
        )
    }
    throw new SourceHttpError('unsupported', 'The response uses an unsupported encoding.')
}

export function decodeHttpText(body: Uint8Array, contentType: string | undefined): string {
    const charset = (contentType ?? '')
        .split(';')
        .map(part => part.trim())
        .find(part => part.toLowerCase().startsWith('charset='))
        ?.slice(8)
        .replace(/"/g, '')
    try {
        return new TextDecoder((charset ?? 'utf-8') as 'utf-8').decode(body)
    } catch {
        return new TextDecoder('utf-8').decode(body)
    }
}

export function createSourceHttpClient(options: SourceHttpOptions) {
    const limits: ProjectSourceLimits = { ...projectSourceLimits, ...options.limits }
    const ownHosts = new Set(options.ownOrigins.map(hostOf).filter(host => host !== null))

    function makeFetcher(maxResponseBytes: number) {
        return createNetworkControlledBinaryFetcher({
            privateDestinations: [],
            maxResponseBytes,
            ...(options.network?.resolveHostname === undefined
                ? {}
                : { resolveHostname: options.network.resolveHostname }),
            ...(options.network?.requester === undefined
                ? {}
                : { requester: options.network.requester }),
        })
    }

    const pageFetcher = makeFetcher(limits.maxPageResponseBytes)
    const archiveFetcher = makeFetcher(limits.maxArchiveDownloadBytes)

    async function request(
        address: string,
        init: {
            readonly accept?: string
            readonly etag?: string | null
            readonly lastModified?: string | null
            readonly githubAccess?: string
            readonly mode?: 'page' | 'archive'
            readonly signal?: AbortSignal
        } = {}
    ): Promise<SourceHttpResponse> {
        let url = normalizePublicSourceUrl(address.trim())
        const fetcher = init.mode === 'archive' ? archiveFetcher : pageFetcher
        const timeout = AbortSignal.timeout(limits.requestTimeoutMs)
        const combined =
            init.signal === undefined ? timeout : AbortSignal.any([init.signal, timeout])

        for (let redirects = 0; ; redirects += 1) {
            if (ownHosts.has(normalizeHost(url.hostname))) {
                throw new SourceHttpError(
                    'blocked',
                    'Sources cannot point at this Postdot installation.'
                )
            }
            const headers: Record<string, string> = {
                accept:
                    init.accept ??
                    'text/html,application/xhtml+xml,text/plain;q=0.9,text/markdown;q=0.9,application/xml;q=0.8',
                'accept-encoding': 'identity',
                'user-agent': userAgent,
            }
            if (init.githubAccess !== undefined) {
                if (
                    url.origin !==
                        (redirects === 0
                            ? 'https://api.github.com'
                            : 'https://codeload.github.com') ||
                    (redirects > 0 && init.mode !== 'archive')
                )
                    throw new SourceHttpError(
                        'blocked',
                        'GitHub redirected to an unsupported address.'
                    )
                if (redirects === 0) headers.authorization = 'Bearer ' + init.githubAccess
            }
            if (redirects === 0) {
                if (init.etag !== undefined && init.etag !== null)
                    headers['if-none-match'] = init.etag
                if (init.lastModified !== undefined && init.lastModified !== null)
                    headers['if-modified-since'] = init.lastModified
            }

            let raw
            try {
                raw = await fetcher(url, { method: 'GET', headers, signal: combined })
            } catch (error) {
                if (error instanceof SourceHttpError) throw error
                if (error instanceof CustomHttpPolicyError)
                    throw new SourceHttpError(
                        'blocked',
                        'Only public web addresses can be read as sources.'
                    )
                if (error instanceof CustomHttpResolutionError)
                    throw new SourceHttpError('unavailable', 'That site could not be found.')
                if (error instanceof Error && error.name === 'TimeoutError')
                    throw new SourceHttpError('unavailable', 'The server did not answer in time.')
                if (combined.aborted)
                    throw new SourceHttpError('unavailable', 'The server did not answer in time.')
                throw new SourceHttpError('unavailable', 'The server could not be reached.')
            }

            const normalizedHeaders: Record<string, string> = {}
            for (const [key, value] of Object.entries(raw.headers)) {
                normalizedHeaders[key.toLowerCase()] = value
            }

            if (raw.status >= 300 && raw.status < 400 && raw.status !== 304) {
                const location = normalizedHeaders.location
                if (location === undefined)
                    throw new SourceHttpError('unavailable', 'The site redirected nowhere.')
                if (redirects >= limits.maxRedirects)
                    throw new SourceHttpError(
                        'too_many_redirects',
                        'The address redirects too many times.'
                    )
                if (
                    init.githubAccess !== undefined &&
                    !location.startsWith('https://codeload.github.com/')
                )
                    throw new SourceHttpError('blocked', 'Unsupported GitHub redirect.')
                url = normalizePublicSourceUrl(location, url)
                continue
            }

            return {
                status: raw.status,
                url: url.href,
                headers: normalizedHeaders,
                body: raw.body,
                bodyTruncated: raw.bodyTruncated,
            }
        }
    }

    return { request, limits }
}

export type SourceHttpClient = ReturnType<typeof createSourceHttpClient>
