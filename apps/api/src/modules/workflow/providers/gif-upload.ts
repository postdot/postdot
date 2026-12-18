import type { ProviderGifInput } from './registry'

/**
 * A platform's own limits for an uploaded GIF. Each adapter states its own, because the shared
 * module knows no provider.
 */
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
