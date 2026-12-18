import { useSyncExternalStore } from 'react'

/**
 * The custom emoji the composer loaded for the selected fediverse channels,
 * keyed by shortcode. The platform preview reads this registry to draw known
 * `:shortcode:` as their image; the picker writes it whenever a set arrives.
 * One entry per shortcode: when two selected servers share a shortcode the
 * first set loaded wins, which the PR body records as a known limit.
 */
const images = new Map<string, string>()
let version = 0
const listeners = new Set<() => void>()

function emit() {
    version += 1
    for (const listener of listeners) listener()
}

export function registerCustomEmojiImages(
    items: readonly { readonly shortcode: string; readonly imageUrl: string }[]
) {
    let changed = false
    for (const item of items) {
        if (images.get(item.shortcode) === item.imageUrl) continue
        if (!images.has(item.shortcode)) {
            images.set(item.shortcode, item.imageUrl)
            changed = true
        }
    }
    if (changed) emit()
}

export function lookupCustomEmojiImage(shortcode: string): string | null {
    return images.get(shortcode) ?? null
}

export function subscribeCustomEmojiRegistry(listener: () => void): () => void {
    listeners.add(listener)
    return () => listeners.delete(listener)
}

export function getCustomEmojiRegistryVersion(): number {
    return version
}

/** Reads the registry in a component so a late set repaints the preview. */
export function useCustomEmojiRegistryVersion(): number {
    return useSyncExternalStore(
        subscribeCustomEmojiRegistry,
        getCustomEmojiRegistryVersion,
        getCustomEmojiRegistryVersion
    )
}

export type CustomEmojiSegment =
    | { readonly kind: 'text'; readonly value: string }
    | { readonly kind: 'emoji'; readonly shortcode: string; readonly imageUrl: string }

const shortcodePattern = /:([A-Za-z0-9_+-]+):/g

/**
 * Splits text into plain runs and the `:shortcode:` the registry knows.
 * Unknown shortcodes stay plain text, so a server that removed an emoji
 * degrades to what the person typed.
 */
export function splitCustomEmojiText(text: string): readonly CustomEmojiSegment[] {
    const segments: CustomEmojiSegment[] = []
    let cursor = 0
    for (const match of text.matchAll(shortcodePattern)) {
        const index = match.index
        const shortcode = match[1] ?? ''
        const imageUrl = images.get(shortcode)
        if (imageUrl === undefined) continue
        if (index > cursor) segments.push({ kind: 'text', value: text.slice(cursor, index) })
        segments.push({ kind: 'emoji', shortcode, imageUrl })
        cursor = index + match[0].length
    }
    if (cursor < text.length) segments.push({ kind: 'text', value: text.slice(cursor) })
    return segments
}
