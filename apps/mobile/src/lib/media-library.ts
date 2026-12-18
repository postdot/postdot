import type { MediaReference } from './api'

/**
 * Pure shaping for the media library: one grid cell per asset, page
 * merging, and the library attachments Compose holds beside device picks.
 * The server owns library order and asset state; this module only picks
 * the representation a cell describes and keeps selections duplicate-free.
 */

export type LibraryMediaFamily = 'image' | 'video' | 'audio' | 'document' | null

export interface LibraryMediaItem {
    readonly assetId: string
    readonly fileName: string
    readonly family: LibraryMediaFamily
    readonly state: MediaReference['asset']['state']
    readonly width: number | null
    readonly height: number | null
    readonly byteSize: number | null
    readonly accessibilityText: string | null
}

/** One library asset attached to a draft post, by its server id. */
export interface LibraryAttachment {
    readonly assetId: string
    readonly fileName: string
}

/**
 * The cell view of one library reference. The original representation
 * carries the family and dimensions the grid shows; a reference with no
 * representations yet still lists by filename.
 */
export function libraryMediaItem(reference: MediaReference): LibraryMediaItem {
    const original =
        reference.representations.find(representation => representation.kind === 'original') ??
        reference.representations[0] ??
        null
    return {
        assetId: reference.asset.id,
        fileName: reference.asset.originalFilename,
        family: original?.family ?? null,
        state: reference.asset.state,
        width: original?.width ?? null,
        height: original?.height ?? null,
        byteSize: original?.byteSize ?? null,
        accessibilityText: reference.asset.defaultAccessibilityText,
    }
}

export function isLibraryImage(item: LibraryMediaItem): boolean {
    return item.family === 'image'
}

/** Only a ready asset can be attached to a post. */
export function canAttachLibraryItem(item: LibraryMediaItem): boolean {
    return item.state === 'ready'
}

/**
 * Append one library page, dropping assets already on screen. Cursor pages
 * can overlap after a new upload, and a grid must never show a twin.
 */
export function appendLibraryPage(
    current: readonly LibraryMediaItem[],
    next: readonly MediaReference[]
): readonly LibraryMediaItem[] {
    const seen = new Set(current.map(item => item.assetId))
    const merged = [...current]
    for (const reference of next) {
        if (seen.has(reference.asset.id)) continue
        seen.add(reference.asset.id)
        merged.push(libraryMediaItem(reference))
    }
    return merged
}

/**
 * Attach library items to a draft, in pick order, dropping any asset the
 * draft already holds. Mirrors the device-picker append rule.
 */
export function appendLibraryAttachments(
    current: readonly LibraryAttachment[],
    items: readonly Pick<LibraryMediaItem, 'assetId' | 'fileName'>[]
): readonly LibraryAttachment[] {
    const seen = new Set(current.map(attachment => attachment.assetId))
    const next = [...current]
    for (const item of items) {
        if (seen.has(item.assetId)) continue
        seen.add(item.assetId)
        next.push({ assetId: item.assetId, fileName: item.fileName })
    }
    return next
}

export function removeLibraryAttachment(
    current: readonly LibraryAttachment[],
    assetId: string
): readonly LibraryAttachment[] {
    return current.filter(attachment => attachment.assetId !== assetId)
}

/** The asset ids a draft sends with its post, in attach order. */
export function libraryAttachmentIds(attachments: readonly LibraryAttachment[]): readonly string[] {
    return attachments.map(attachment => attachment.assetId)
}
