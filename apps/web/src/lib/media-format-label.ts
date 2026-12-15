/**
 * One word for a file's format (audit M2). A person reads "WebP", never
 * "image/webp", and the word is the same in the card, the information dialog
 * and anywhere else a format is named.
 */
const mediaFormatNames: Record<string, string> = {
    'image/gif': 'GIF',
    'image/jpeg': 'JPEG',
    'image/png': 'PNG',
    'image/svg+xml': 'SVG',
    'image/webp': 'WebP',
    'video/mp4': 'MP4',
    'video/quicktime': 'MOV',
    'video/webm': 'WebM',
}

export function mediaFormatLabel(contentType: string | null | undefined): string | undefined {
    if (!contentType) return undefined
    const base = contentType.split(';')[0]!.trim().toLowerCase()
    return mediaFormatNames[base] ?? base.split('/').pop()?.toUpperCase()
}
