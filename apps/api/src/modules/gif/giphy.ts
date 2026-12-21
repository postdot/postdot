import { gifProviderAttributions, type GifReference } from '@postdot/core'
import {
    createNetworkControlledBinaryFetcher,
    type CustomHttpRequester,
    type NetworkControlledBinaryFetcher,
    type ResolveHostname,
} from '@postdot/custom-http'

/**
 * GIPHY GIF search, called from the server.
 *
 * The API key travels in the query string of the GIPHY address, so it never reaches a browser:
 * the browser asks Postdot and Postdot asks GIPHY. Results are proxied, never stored. Media is
 * handed to the browser by GIPHY's own address, which is what the provider asks for and keeps
 * Postdot free of a provider media cache.
 *
 * https://developers.giphy.com/docs/api/endpoint
 */

const giphyBaseUrl = 'https://api.giphy.com'
const userAgent = 'Postdot (+https://postdot.app/docs)'

/** The attribution GIPHY requires beside the search field and on every result. */
export const giphyAttribution = gifProviderAttributions.giphy

export const giphyLimits = {
    maxQueryLength: 100,
    perPage: 24,
    maxResponseBytes: 512 * 1024,
    timeoutMs: 10_000,
    /** GIPHY pages by offset and Postdot pages from 1. */
    firstPage: 1,
    /** GIPHY stops answering past an offset of 4999, and 200 pages of 24 stay inside that. */
    maxPage: 200,
} as const

export type GiphyErrorCode = 'unauthorized' | 'rate_limited' | 'unavailable' | 'invalid_response'

export class GiphyError extends Error {
    constructor(
        readonly code: GiphyErrorCode,
        message: string
    ) {
        super(message)
        this.name = 'GiphyError'
    }
}

export interface GiphyPage {
    readonly gifs: readonly GifReference[]
    readonly hasNext: boolean
}

export interface GiphyRequest {
    /** Search terms. Absent asks for trending GIFs. */
    readonly query?: string
    readonly page?: number
}

export interface GiphyClient {
    list(request: GiphyRequest, signal?: AbortSignal): Promise<GiphyPage>
}

export interface GiphyNetworkOptions {
    readonly resolveHostname?: ResolveHostname
    readonly requester?: CustomHttpRequester
    readonly fetcher?: NetworkControlledBinaryFetcher
    readonly baseUrl?: string
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value)

function parseJson(bytes: Uint8Array): unknown {
    try {
        return JSON.parse(new TextDecoder().decode(bytes))
    } catch {
        return null
    }
}

/** Absolute http(s) URLs only: a provider response cannot move a reader to another scheme. */
function publicUrl(value: unknown): string | null {
    if (typeof value !== 'string') return null
    try {
        const url = new URL(value)
        if (url.protocol !== 'https:' && url.protocol !== 'http:') return null
        if (url.username !== '' || url.password !== '') return null
        return url.href
    } catch {
        return null
    }
}

/** GIPHY states dimensions as decimal strings, so both shapes are read and bounded. */
function dimension(value: unknown): number | undefined {
    const parsed =
        typeof value === 'number'
            ? value
            : typeof value === 'string' && value.trim() !== ''
              ? Number(value)
              : Number.NaN
    return Number.isInteger(parsed) && parsed > 0 && parsed <= 100_000 ? parsed : undefined
}

interface GiphyFile {
    readonly url: string
    readonly width?: number
    readonly height?: number
}

function fileOf(image: unknown): GiphyFile | null {
    if (!isRecord(image)) return null
    const url = publicUrl(image.url)
    if (url === null) return null
    const width = dimension(image.width)
    const height = dimension(image.height)
    return {
        url,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
    }
}

/**
 * One GIPHY entry as Postdot stores it: the animation for the post and the small "fixed width"
 * rendition for the grid. `downsized_large` stands in when GIPHY offers no `original`, and
 * entries with no usable file are dropped.
 */
function gifOf(entry: Record<string, unknown>): GifReference | null {
    const id = typeof entry.id === 'string' ? entry.id.trim().slice(0, 200) : ''
    if (id === '') return null
    if (!isRecord(entry.images)) return null
    const full = fileOf(entry.images.original) ?? fileOf(entry.images.downsized_large)
    if (full === null) return null
    const preview = fileOf(entry.images.fixed_width_small) ?? fileOf(entry.images.preview_gif)
    return {
        provider: 'giphy',
        id,
        url: full.url,
        title:
            typeof entry.title === 'string'
                ? entry.title.replace(/\s+/g, ' ').trim().slice(0, 500)
                : '',
        previewUrl: preview?.url ?? full.url,
        ...(full.width === undefined ? {} : { width: full.width }),
        ...(full.height === undefined ? {} : { height: full.height }),
    }
}

function normalizeQuery(query: string): string {
    return query.replace(/\s+/g, ' ').trim().slice(0, giphyLimits.maxQueryLength)
}

/** GIPHY reports how many GIFs match, so a page short of the total has another after it. */
function hasNext(pagination: unknown, returned: number, page: number): boolean {
    if (isRecord(pagination)) {
        const total = dimension(pagination.total_count)
        if (total !== undefined) return page * giphyLimits.perPage < total
    }
    return returned === giphyLimits.perPage
}

function failure(status: number): GiphyError {
    if (status === 401 || status === 403)
        return new GiphyError(
            'unauthorized',
            'GIPHY refused the API key. An administrator can check it in Settings.'
        )
    if (status === 429)
        return new GiphyError('rate_limited', 'The GIPHY limit is reached. Try again later.')
    return new GiphyError('unavailable', `GIPHY answered ${status}.`)
}

export function createGiphyClient(apiKey: string, options: GiphyNetworkOptions = {}): GiphyClient {
    const baseUrl = options.baseUrl ?? giphyBaseUrl
    const fetcher =
        options.fetcher ??
        createNetworkControlledBinaryFetcher({
            ...(options.resolveHostname === undefined
                ? {}
                : { resolveHostname: options.resolveHostname }),
            ...(options.requester === undefined ? {} : { requester: options.requester }),
            maxResponseBytes: giphyLimits.maxResponseBytes,
        })

    return {
        async list(request, signal) {
            const page = Math.min(
                Math.max(request.page ?? giphyLimits.firstPage, giphyLimits.firstPage),
                giphyLimits.maxPage
            )
            const query = request.query === undefined ? '' : normalizeQuery(request.query)
            const endpoint = query === '' ? 'trending' : 'search'
            const url = new URL(`${baseUrl}/v1/gifs/${endpoint}`)
            url.searchParams.set('api_key', apiKey)
            if (query !== '') url.searchParams.set('q', query)
            url.searchParams.set('limit', String(giphyLimits.perPage))
            url.searchParams.set('offset', String((page - 1) * giphyLimits.perPage))
            // The picker is for every audience, so GIPHY answers with the general rating only.
            url.searchParams.set('rating', 'g')
            const timeout = AbortSignal.timeout(giphyLimits.timeoutMs)
            let response
            try {
                response = await fetcher(url, {
                    method: 'GET',
                    headers: { accept: 'application/json', 'user-agent': userAgent },
                    signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
                })
            } catch (error) {
                // Transport errors can echo the address, and the address holds the key.
                if (error instanceof Error && error.name === 'TimeoutError')
                    throw new GiphyError('unavailable', 'GIPHY did not answer in time.')
                throw new GiphyError('unavailable', 'GIPHY could not be reached.')
            }
            if (response.status >= 300) throw failure(response.status)
            const body = parseJson(response.body)
            if (response.bodyTruncated || !isRecord(body) || !Array.isArray(body.data))
                throw new GiphyError('invalid_response', 'GIPHY answered oddly.')
            const gifs = body.data
                .filter(isRecord)
                .map(gifOf)
                .filter((gif): gif is GifReference => gif !== null)
            return { gifs, hasNext: hasNext(body.pagination, gifs.length, page) }
        },
    }
}
