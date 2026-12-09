/**
 * Generated fallback avatars, loaded on demand. The authenticated shell shows initials
 * first and swaps in the generated image once this module arrives, so Dicebear and its
 * style data stay out of the shell closure.
 */
const cache = new Map<string, Promise<string>>()

export function createDiceBearImage(seed: string): Promise<string> {
    const cached = cache.get(seed)
    if (cached !== undefined) return cached

    const created = (async () => {
        const { Avatar, Style } = await import('@dicebear/core')
        const { default: lorelei } = await import('@dicebear/styles/lorelei.json')

        return new Avatar(new Style(lorelei), {
            backgroundColor: ['b6e3f4', 'c0aede', 'ffd5dc', 'ffdfbf', 'd1f4dc'],
            borderRadius: 22,
            seed,
            size: 128,
        }).toDataUri()
    })()
    cache.set(seed, created)

    return created
}
