import type { ProviderGifInput } from './registry'

/**
 * What each platform will actually accept as an uploaded GIF.
 *
 * The download itself is already bounded by the egress fetcher; these are the platform's own
 * limits, and a file that misses one is left out of the post rather than failing the publish.
 */
export const gifUploadLimits = {
    x: { maxBytes: 5 * 1024 * 1024, contentTypes: ['image/gif'] },
    mastodon: { maxBytes: 16 * 1024 * 1024, contentTypes: ['image/gif'] },
} as const

export interface GifPlatformLimits {
    readonly maxBytes: number
    readonly contentTypes: readonly string[]
}

/** Whether these bytes can be handed to this platform at all. */
export function gifUploadAllowed(gif: ProviderGifInput, limits: GifPlatformLimits): boolean {
    return (
        gif.bytes.byteLength > 0 &&
        gif.bytes.byteLength <= limits.maxBytes &&
        limits.contentTypes.includes(gif.contentType)
    )
}

/** The file shape a provider's media upload takes, streamed from memory. */
export function gifUploadFile(gif: ProviderGifInput): {
    readonly bytes: Uint8Array
    readonly contentType: string
    readonly filename: string
    readonly accessibilityText: string
    readonly size: number
    readonly stream: ReadableStream<Uint8Array>
} {
    return {
        bytes: gif.bytes,
        contentType: gif.contentType,
        filename: gif.filename,
        accessibilityText: gif.accessibilityText,
        size: gif.bytes.byteLength,
        stream: new Blob([gif.bytes]).stream(),
    }
}
