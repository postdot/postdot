import { readAssistantBlock, type AssistantBlock } from '@postdot/core'

export type { AssistantBlock }

/**
 * The rich blocks carried on one shared assistant answer, validated with the
 * shared schema from `@postdot/core`. Anything the phone does not know yet
 * (a kind added server-side first) is dropped here; the answer text beside
 * the blocks stays the fallback every client can read.
 */
export function parseAssistantBlocks(value: unknown): readonly AssistantBlock[] {
    if (!Array.isArray(value)) return []
    const blocks: AssistantBlock[] = []
    for (const item of value) {
        const block = readAssistantBlock(item)
        if (block !== undefined && blocks.length < 10) blocks.push(block)
    }
    return blocks
}

/** The queue order a publication-list block asks for, as Studio fetches it. */
export function publicationBlockSort(
    state: 'draft' | 'scheduled' | 'published' | undefined
): 'queue' | 'updated_desc' | 'scheduled_desc' {
    if (state === 'draft') return 'updated_desc'
    if (state === 'published') return 'scheduled_desc'
    return 'queue'
}

/** A provider metric key in words: `likeCount` becomes `Like count`. */
export function metricLabel(metricName: string): string {
    const words = metricName
        .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
        .trim()
        .split(/\s+/)
        .filter(word => word.length > 0)
    if (words.length === 0) return metricName
    const [first, ...rest] = words
    return [
        first!.charAt(0).toUpperCase() + first!.slice(1),
        ...rest.map(word => word.charAt(0).toLowerCase() + word.slice(1)),
    ].join(' ')
}
