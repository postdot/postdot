/**
 * One or two uppercase initials for a channel display name, without a
 * leading `@`: the first letters of the first two name segments, where a
 * segment ends at whitespace or a `.`, `_` or `-` separator. A handle such
 * as `@northwind.builds` reads `NB`, never a clipped `@N`, and a one-word
 * name keeps its single initial.
 */
export function channelMonogram(name: string): string {
    const segments = name
        .trim()
        .replace(/^@/, '')
        .split(/[\s._-]+/)
        .map(segment => segment.replace(/^@/, ''))
        .filter(segment => segment.length > 0)
    if (segments.length === 0) return '?'
    return segments
        .slice(0, 2)
        .map(segment => segment.charAt(0))
        .join('')
        .toUpperCase()
}
