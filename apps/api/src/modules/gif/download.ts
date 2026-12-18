import type { GifReference } from '@postdot/core'
import {
    createNetworkControlledBinaryFetcher,
    type NetworkControlledBinaryFetcher,
} from '@postdot/custom-http'

/**
 * Downloads a provider GIF at publish time, in memory.
 *
 * Nothing is written to disk and nothing is stored as a media asset, so a crash can never
 * leave a temporary file behind for a later run to trip over. The bytes live only for the
 * length of one publish attempt: they are handed to the platform's own media upload and then
 * dropped with the request. The request goes through the same egress policy as every other
 * outbound call, so a link cannot point the server at a private address.
 */
export const gifDownloadLimits = {
    maxBytes: 16 * 1024 * 1024,
    timeoutMs: 20_000,
    maxFilenameLength: 120,
} as const

export interface DownloadedGif {
    readonly bytes: Uint8Array
    readonly contentType: string
    /** The provider's own file name where it has one, so the platform shows something legible. */
    readonly filename: string
}

export type GifDownloader = (gif: GifReference, signal?: AbortSignal) => Promise<DownloadedGif>

export type GifDownloadErrorCode = 'unavailable' | 'too_large' | 'not_an_image'

export class GifDownloadError extends Error {
    constructor(
        readonly code: GifDownloadErrorCode,
        message: string
    ) {
        super(message)
        this.name = 'GifDownloadError'
    }
}

export interface GifDownloaderOptions {
    readonly fetcher?: NetworkControlledBinaryFetcher
}

const imageTypes = new Set(['image/gif', 'image/webp', 'image/png', 'image/jpeg'])

function filenameOf(gif: GifReference, contentType: string): string {
    const [family, subtype] = contentType.split('/')
    const extension = family === 'image' && subtype !== undefined ? subtype : 'gif'
    let candidate = ''
    try {
        const path = new URL(gif.url).pathname
        candidate = path.slice(path.lastIndexOf('/') + 1)
    } catch {
        candidate = ''
    }
    const safe = /^[A-Za-z0-9._-]{1,120}$/.test(candidate) ? candidate : ''
    if (safe !== '' && safe.includes('.')) return safe
    return `${gif.id.replace(/[^A-Za-z0-9._-]/g, '') || 'gif'}.${extension}`
}

export function createGifDownloader(options: GifDownloaderOptions = {}): GifDownloader {
    const fetcher =
        options.fetcher ??
        createNetworkControlledBinaryFetcher({
            maxResponseBytes: gifDownloadLimits.maxBytes + 1,
        })

    return async (gif, signal) => {
        const timeout = AbortSignal.timeout(gifDownloadLimits.timeoutMs)
        let response: Awaited<ReturnType<NetworkControlledBinaryFetcher>>
        try {
            response = await fetcher(gif.url, {
                method: 'GET',
                headers: { accept: 'image/gif,image/webp,image/png,image/jpeg' },
                signal: signal === undefined ? timeout : AbortSignal.any([signal, timeout]),
            })
        } catch {
            // The address is provider-owned; echoing it could leak a signed query.
            throw new GifDownloadError('unavailable', 'The GIF could not be downloaded')
        }
        if (response.status >= 300)
            throw new GifDownloadError(
                'unavailable',
                `The GIF download answered ${response.status}`
            )
        if (response.bodyTruncated || response.body.byteLength > gifDownloadLimits.maxBytes)
            throw new GifDownloadError('too_large', 'The GIF exceeds the download limit')
        const contentType = ((response.headers['content-type'] ?? '').split(';')[0] ?? '')
            .trim()
            .toLowerCase()
        if (!imageTypes.has(contentType))
            throw new GifDownloadError('not_an_image', 'The GIF download is not an image')
        return {
            bytes: response.body,
            contentType,
            filename: filenameOf(gif, contentType),
        }
    }
}
