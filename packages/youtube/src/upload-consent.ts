/** A versioned snapshot of the choices covered by the user's upload confirmation. */
export function youtubeUploadConsent(target: Readonly<Record<string, unknown>>): string | null {
    if (typeof target.title !== 'string' || !target.title.trim()) return null
    if (!Array.isArray(target.media) || target.media.length !== 1) return null
    const media = target.media[0]
    if (
        typeof media !== 'object' ||
        media === null ||
        !('assetId' in media) ||
        typeof media.assetId !== 'string' ||
        !media.assetId
    )
        return null
    return JSON.stringify([
        1,
        media.assetId,
        target.title,
        target.description ?? '',
        target.categoryId ?? '22',
        target.privacy ?? 'private',
        target.madeForKids,
        target.containsSyntheticMedia,
        target.notifySubscribers ?? false,
    ])
}
