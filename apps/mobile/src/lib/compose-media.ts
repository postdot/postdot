import { mediaAccessibilityRule } from '@postdot/core'

import type { PickedMediaFile } from './api'
import { isVideoPickedMedia } from './media-attachments'
import type { LibraryAttachment } from './media-library'

/** One attached file or library asset in its current position in the composer. */
export type ComposeMediaItem =
    | {
          readonly kind: 'picked'
          readonly key: string
          readonly file: PickedMediaFile
          readonly fileName: string
          readonly isVideo: boolean
          readonly accessibilityText: string
      }
    | {
          readonly kind: 'library'
          readonly key: string
          readonly attachment: LibraryAttachment
          readonly fileName: string
          readonly isVideo: boolean
          readonly accessibilityText: string
      }

export function pickedMediaKey(uri: string): string {
    return `picked:${uri}`
}

export function libraryMediaKey(assetId: string): string {
    return `library:${assetId}`
}

/**
 * Merge local picks and library assets into one ordered list.
 * Unknown or stale keys in `order` are ignored; new items not yet listed follow at the end.
 */
export function orderedComposeMedia(
    media: readonly PickedMediaFile[],
    libraryMedia: readonly LibraryAttachment[],
    order: readonly string[] = []
): readonly ComposeMediaItem[] {
    const byKey = new Map<string, ComposeMediaItem>()
    const naturalKeys: string[] = []

    for (const file of media) {
        const key = pickedMediaKey(file.uri)
        if (byKey.has(key)) continue
        naturalKeys.push(key)
        byKey.set(key, {
            kind: 'picked',
            key,
            file,
            fileName: file.fileName,
            isVideo: isVideoPickedMedia(file),
            accessibilityText: file.accessibilityText ?? '',
        })
    }

    for (const attachment of libraryMedia) {
        const key = libraryMediaKey(attachment.assetId)
        if (byKey.has(key)) continue
        naturalKeys.push(key)
        byKey.set(key, {
            kind: 'library',
            key,
            attachment,
            fileName: attachment.fileName,
            isVideo: isVideoPickedMedia({ uri: '', fileName: attachment.fileName }),
            accessibilityText: attachment.accessibilityText ?? '',
        })
    }

    const ordered: ComposeMediaItem[] = []
    const placed = new Set<string>()

    for (const key of order) {
        const item = byKey.get(key)
        if (item === undefined || placed.has(key)) continue
        placed.add(key)
        ordered.push(item)
    }
    for (const key of naturalKeys) {
        if (placed.has(key)) continue
        const item = byKey.get(key)
        if (item !== undefined) ordered.push(item)
    }

    return ordered
}

/** Move one item earlier or later in the unified media order. */
export function moveComposeMediaKey(
    currentKeys: readonly string[],
    key: string,
    direction: 'earlier' | 'later'
): readonly string[] {
    const index = currentKeys.indexOf(key)
    if (index < 0) return currentKeys
    const target = direction === 'earlier' ? index - 1 : index + 1
    if (target < 0 || target >= currentKeys.length) return currentKeys
    const next = [...currentKeys]
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved!)
    return next
}

/** Replace one key with another at the same position (e.g. after editing a picked photo into a library asset). */
export function replaceComposeMediaKey(
    currentKeys: readonly string[],
    fromKey: string,
    toKey: string
): readonly string[] {
    const index = currentKeys.indexOf(fromKey)
    if (index < 0) return currentKeys
    return currentKeys.map((item, position) => (position === index ? toKey : item))
}

export interface ComposeMediaAltState {
    /** True when at least one selected channel requires alt text on attached media. */
    readonly required: boolean
    /** Channel IDs whose profile requires alt text. */
    readonly requiredChannelIds: readonly string[]
    /** Strictest alt-text character limit among selected channels, or null when unbounded. */
    readonly maxLength: number | null
    /** Keys of attached items missing required alt text. */
    readonly missingKeys: readonly string[]
    /** Keys of attached items whose alt text exceeds `maxLength`. */
    readonly overLimitKeys: readonly string[]
}

/** Alt-text requirements and limits derived from the selected channels' profiles. */
export function composeMediaAltState(
    items: readonly ComposeMediaItem[],
    selectedChannelIds: Iterable<string>,
    profiles: ReadonlyMap<string, unknown>
): ComposeMediaAltState {
    const requiredChannelIds: string[] = []
    let maxLength: number | null = null

    for (const channelId of selectedChannelIds) {
        const rule = mediaAccessibilityRule(profiles.get(channelId))
        if (rule.required) requiredChannelIds.push(channelId)
        if (rule.maxLength !== null) {
            maxLength = maxLength === null ? rule.maxLength : Math.min(maxLength, rule.maxLength)
        }
    }

    const required = requiredChannelIds.length > 0
    const missingKeys: string[] = []
    const overLimitKeys: string[] = []

    for (const item of items) {
        const trimmed = item.accessibilityText.trim()
        if (required && trimmed.length === 0) missingKeys.push(item.key)
        if (maxLength !== null && item.accessibilityText.length > maxLength) {
            overLimitKeys.push(item.key)
        }
    }

    return { required, requiredChannelIds, maxLength, missingKeys, overLimitKeys }
}

/** The one attached file, for a network that asks consent for exactly that file. */
export function onlyMediaId(items: readonly ComposeMediaItem[]): string | null {
    const only = items.length === 1 ? items[0]! : null
    if (only === null) return null
    return only.kind === 'library' ? only.attachment.assetId : only.key
}
