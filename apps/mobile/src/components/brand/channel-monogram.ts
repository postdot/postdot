/** Two-letter monogram for a channel name: initials of the first two words. */
export function channelMonogram(name: string): string {
    const words = name
        .trim()
        .split(/\s+/)
        .filter(word => word.length > 0)
    if (words.length === 0) return '?'
    if (words.length === 1) return words[0]!.slice(0, 2).toUpperCase()
    return `${words[0]!.charAt(0)}${words[1]!.charAt(0)}`.toUpperCase()
}
