import type { PickedMediaFile } from './api'
import type { MessageKey } from './i18n'

/**
 * The picker asset fields the composer reads. This mirrors the
 * `expo-image-picker` asset shape so the mapping below is unit tested
 * without a device, permission prompt or image library.
 */
export interface PickerAssetLike {
    readonly uri: string
    readonly fileName?: string | null
    readonly mimeType?: string | null
    readonly fileSize?: number
    /** The real `expo-image-picker` asset discriminator: `'video'` for clips. */
    readonly type?: string | null
    readonly mediaType?: string | null
}

export type MediaPermissionKey = Extract<
    MessageKey,
    'media_permission_denied' | 'media_permission_denied_settings'
>

/**
 * Which message explains a denied photo library, by whether the system can
 * ask again. Once `canAskAgain` is false only the device settings can
 * re-enable access, so the plain retry message would loop forever.
 */
export function mediaPermissionDeniedKey(canAskAgain: boolean): MediaPermissionKey {
    return canAskAgain ? 'media_permission_denied' : 'media_permission_denied_settings'
}

const videoExtensions = ['.mp4', '.mov', '.webm', '.m4v', '.3gp']

export function isVideoPickerAsset(asset: PickerAssetLike): boolean {
    if (asset.type === 'video' || asset.type === 'pairedVideo') return true
    if (asset.mediaType === 'video') return true
    if (asset.mimeType !== undefined && asset.mimeType !== null) {
        return asset.mimeType.toLowerCase().startsWith('video/')
    }
    const name = (asset.fileName ?? asset.uri).toLowerCase()
    return videoExtensions.some(extension => name.endsWith(extension))
}

function fallbackFileName(asset: PickerAssetLike, isVideo: boolean, now: number): string {
    return isVideo ? `video-${now}.mp4` : `photo-${now}.jpg`
}

export function pickedMediaFile(asset: PickerAssetLike, now: number = Date.now()): PickedMediaFile {
    const isVideo = isVideoPickerAsset(asset)
    return {
        uri: asset.uri,
        fileName: asset.fileName ?? fallbackFileName(asset, isVideo, now),
        mimeType: asset.mimeType ?? null,
        mediaType: isVideo ? 'video' : 'image',
        ...(asset.fileSize === undefined ? {} : { size: asset.fileSize }),
    }
}

/**
 * Append picked assets to the current attachments, dropping any uri the
 * composer already holds (a repeated pick) or that repeats inside the same
 * selection. Order is the pick order, so thumbnails read left to right.
 */
export function appendPickedMedia(
    current: readonly PickedMediaFile[],
    assets: readonly PickerAssetLike[],
    now: number = Date.now()
): readonly PickedMediaFile[] {
    const seen = new Set(current.map(file => file.uri))
    const next = [...current]
    for (const asset of assets) {
        if (asset.uri.length === 0 || seen.has(asset.uri)) continue
        seen.add(asset.uri)
        next.push(pickedMediaFile(asset, now))
    }
    return next
}

export function removePickedMediaAt(
    current: readonly PickedMediaFile[],
    index: number
): readonly PickedMediaFile[] {
    if (index < 0 || index >= current.length) return current
    return current.filter((_, i) => i !== index)
}

export function isVideoPickedMedia(file: PickedMediaFile): boolean {
    if (file.mediaType !== undefined) return file.mediaType === 'video'
    if (file.mimeType !== undefined && file.mimeType !== null) {
        return file.mimeType.toLowerCase().startsWith('video/')
    }
    const name = file.fileName.toLowerCase()
    return videoExtensions.some(extension => name.endsWith(extension))
}
