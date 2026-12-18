import type { GifReference } from '@postdot/core'
import {
    createNetworkControlledBinaryFetcher,
    type CustomHttpRequester,
    type NetworkControlledBinaryFetcher,
    type ResolveHostname,
} from '@postdot/custom-http'

/**
 * Klipy GIF search, called from the server.
 *
 * The API key travels in the Klipy URL path, so it never reaches a browser: the browser asks
 * Postdot and Postdot asks Klipy. Results are proxied, never stored. Media is handed to the
 * browser by Klipy's own address, which is what the provider asks for and keeps Postdot free of
 * a provider media cache.
 *
 * https://docs.klipy.com/gifs-api
 */

const klipyBaseUrl = 'https://api.klipy.com/api/v1'
const userAgent = 'Postdot (+https://postdot.app/docs)'

/** The attribution Klipy requires beside the search field and on every result. */
export const klipyAttribution = {
    /** Klipy's terms name this placeholder verbatim. */
    searchPlaceholder: 'Search KLIPY',
    siteName: 'KLIPY',
    siteUrl: 'https://klipy.com',
} as const

export const klipyLimits = {
    maxQueryLength: 100,
    perPage: 24,
    maxResponseBytes: 512 * 1024,
    timeoutMs: 10_000,
    /** Klipy pages from 1. */
    firstPage: 1,
    maxPage: 200,
} as const

export type KlipyErrorCode = 'unauthorized' | 'rate_limited' | 'unavailable' | 'invalid_response'

export class KlipyError extends Error {
    constructor(
        readonly code: KlipyErrorCode,
        message: string
    ) {
        super(message)
        this.name = 'KlipyError'
    }
}

export interface KlipyPage {
    readonly gifs: readonly GifReference[]
    readonly hasNext: boolean
}

export interface KlipyRequest {
    /** Search terms. Absent asks for trending GIFs. */
    readonly query?: string
    readonly page?: number
}

export interface KlipyClient {
    list(request: KlipyRequest, signal?: AbortSignal): Promise<KlipyPage>
}

export interface KlipyNetworkOptions {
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

function positiveInteger(value: unknown): number | undefined {
    return typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : undefined
}

interface KlipyFile {
    readonly url: string
    readonly width?: number
    readonly height?: number
}

/** The sizes Klipy returns, largest first; the poster takes the best one it is offered. */
const klipySizes = ['hd', 'md', 'sm', 'xs'] as const

function fileOf(entry: Record<string, unknown>, size: (typeof klipySizes)[number]) {
    if (!isRecord(entry.file)) return null
    const candidate = entry.file[size]
    if (!isRecord(candidate)) return null
    const gif = candidate.gif
    if (!isRecord(gif)) return null
    const url = publicUrl(gif.url)
    if (url === null) return null
    const file: KlipyFile = {
        url,
        ...(positiveInteger(gif.width) === undefined ? {} : { width: positiveInteger(gif.width) }),
        ...(positiveInteger(gif.height) === undefined
            ? {}
            : { height: positiveInteger(gif.height) }),
    }
    return file
}

function sizesOf(entry: Record<string, unknown>) {
    return klipySizes
        .map(size => fileOf(entry, size))
        .filter((file): file is KlipyFile => file !== null)
}

/**
 * One Klipy entry as Postdot stores it: the animated file for the post, the smallest for the
 * grid. Entries Klipy marks as ads, and entries without a usable file, are dropped.
 */
function gifOf(entry: Record<string, unknown>): GifReference | null {
    if (entry.type !== 'gif') return null
    const id = typeof entry.id === 'string' ? entry.id.trim().slice(0, 200) : ''
    if (id === '') return null
    const sizes = sizesOf(entry)
    const full = sizes[0]
    if (full === undefined) return null
    const thumbnail = sizes[sizes.length - 1] ?? full
    const width = positiveInteger(entry.width) ?? full.width
    const height = positiveInteger(entry.height) ?? full.height
    return {
        provider: 'klipy',
        id,
        url: full.url,
        title:
            typeof entry.title === 'string'
                ? entry.title.replace(/\s+/g, ' ').trim().slice(0, 500)
                : '',
        previewUrl: thumbnail.url,
        ...(width === undefined ? {} : { width }),
        ...(height === undefined ? {} : { height }),
    }
}

function normalizeQuery(query: string): string {
    return query.replace(/\s+/g, ' ').trim().slice(0, klipyLimits.maxQueryLength)
}

function failure(status: number): KlipyError {
    if (status === 401 || status === 403)
        return new KlipyError(
            'unauthorized',
            'Klipy refused the API key. An administrator can check it in Settings.'
        )
    if (status === 429)
        return new KlipyError('rate_limited', 'The Klipy limit is reached. Try again later.')
    return new KlipyError('unavailable', `Klipy answered ${status}.`)
}

export function createKlipyClient(apiKey: string, options: KlipyNetworkOptions = {}): KlipyClient {
    const baseUrl = options.baseUrl ?? klipyBaseUrl
    const fetcher =
        options.fetcher ??
        createNetworkControlledBinaryFetcher({
            ...(options.resolveHostname === undefined
                ? {}
                : { resolveHostname: options.resolveHostname }),
            ...(options.requester === undefined ? {} : { requester: options.requester }),
            maxResponseBytes: klipyLimits.maxResponseBytes,
        })

    return {
        async list(request, signal) {
            const page = Math.min(
                Math.max(request.page ?? klipyLimits.firstPage, klipyLimits.firstPage),
                klipyLimits.maxPage
            )
            const query = request.query === undefined ? '' : normalizeQuery(request.query)
            const endpoint = query === '' ? 'trending' : 'search'
            const url = new URL(`${baseUrl}/${encodeURIComponent(apiKey)}/gifs/${endpoint}`)
            if (query !== '') url.searchParams.set('q', query)
            url.searchParams.set('page', String(page))
            url.searchParams.set('per_page', String(klipyLimits.perPage))
            const timeout = AbortSignal.timeout(klipyLimits.timeoutMs)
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
                    throw new KlipyError('unavailable', 'Klipy did not answer in time.')
                throw new KlipyError('unavailable', 'Klipy could not be reached.')
            }
            if (response.status >= 300) throw failure(response.status)
            const body = parseJson(response.body)
            if (response.bodyTruncated || !isRecord(body) || body.result !== true)
                throw new KlipyError('invalid_response', 'Klipy answered oddly.')
            const data = body.data
            if (!isRecord(data) || !Array.isArray(data.data))
                throw new KlipyError('invalid_response', 'Klipy answered oddly.')
            return {
                gifs: data.data
                    .filter(isRecord)
                    .map(gifOf)
                    .filter((gif): gif is GifReference => gif !== null),
                hasNext: data.has_next === true,
            }
        },
    }
}
