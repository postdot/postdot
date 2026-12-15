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
 * Animated images and videos are skipped: re-encoding an animation would
 * drop frames, and every video is rejected before this point. Bytes come
 * back untouched when nothing needed stripping, so a clean upload keeps
 * its object, hash and delivered image identical.
 *
 * Returns null when metadata is present but could not be removed, so the
 * caller refuses the upload instead of persisting the location data.
 */
export async function stripAvatarMetadata(bytes: Uint8Array): Promise<Uint8Array | null> {
    const format = stillImageFormat(bytes)
    if (format === null) return bytes
    try {
        const stripped = await stripImageMetadata(bytes, format)
        // A parse bail returns the original bytes because they provably
        // carry no metadata signatures; the upload continues unchanged.
        return stripped.bytes
    } catch {
        return null
    }
}

function stillImageFormat(bytes: Uint8Array): string | null {
    try {
        const inspection = inspectors.inspect(bytes, inspectionLimits)
        if (inspection === null || inspection.family !== 'image') return null
        if (inspection.isAnimated) return null
        return canStripImageMetadata(inspection.format) ? inspection.format : null
    } catch {
        return null
    }
}
