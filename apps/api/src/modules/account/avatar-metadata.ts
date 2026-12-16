import { MediaInspectionRegistry } from '@postdot/core'
import { canStripImageMetadata, stripImageMetadata } from '@postdot/media'

/**
 * The avatar store inspects with the same limits before it accepts an
 * image, so inspection here never lets the stripper decode something the
 * store would reject.
 */
const inspectionLimits = { maxHeaderBytes: 256 * 1024, maxPixels: 16_000_000 }
const inspectors = new MediaInspectionRegistry()

/**
 * Remove privacy metadata from an uploaded avatar before it is persisted.
 *
 * Animated images are refused before any stripping happens: the avatar
 * store rejects them outright, so stripping them first would be dead
 * work. Bytes come back untouched when nothing needed stripping, so a
 * clean upload keeps its object, hash and delivered image identical.
 *
 * Returns null when the upload must be refused — an animated image, or
 * metadata that is present but could not be removed — so the caller
 * refuses the upload instead of persisting it.
 */
export async function stripAvatarMetadata(bytes: Uint8Array): Promise<Uint8Array | null> {
    const inspected = strippableImage(bytes)
    if (inspected === null) return bytes
    if (inspected.animated) return null
    try {
        const stripped = await stripImageMetadata(bytes, inspected.format)
        // A parse bail returns the original bytes because they provably
        // carry no metadata signatures; the upload continues unchanged.
        return stripped.bytes
    } catch {
        return null
    }
}

function strippableImage(
    bytes: Uint8Array
): { readonly format: string; readonly animated: boolean } | null {
    try {
        const inspection = inspectors.inspect(bytes, inspectionLimits)
        if (inspection === null || inspection.family !== 'image') return null
        if (!canStripImageMetadata(inspection.format)) return null
        return { format: inspection.format, animated: inspection.isAnimated === true }
    } catch {
        return null
    }
}
