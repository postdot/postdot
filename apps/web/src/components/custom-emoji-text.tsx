import { splitCustomEmojiText, useCustomEmojiRegistryVersion } from '@/lib/custom-emoji-registry'

/**
 * Preview text with the custom emoji the composer loaded drawn as their image.
 * Unknown `:shortcode:` stay plain text, so a server that removed an emoji
 * degrades to what the person typed. The registry only holds the emoji of the
 * selected fediverse channels, so other platforms' previews are unaffected
 * unless a shortcode collides with a loaded set.
 */
export function CustomEmojiText({ text }: { readonly text: string }) {
    useCustomEmojiRegistryVersion()
    const segments = splitCustomEmojiText(text)
    if (segments.length === 0) return <>{text}</>
    if (segments.every(segment => segment.kind === 'text')) return <>{text}</>
    return (
        <>
            {segments.map((segment, index) =>
                segment.kind === 'text' ? (
                    <span key={index}>{segment.value}</span>
                ) : (
                    <img
                        key={index}
                        src={segment.imageUrl}
                        alt={segment.shortcode}
                        title={`:${segment.shortcode}:`}
                        className="inline-block max-h-5 max-w-5 align-text-bottom object-contain"
                    />
                )
            )}
        </>
    )
}
