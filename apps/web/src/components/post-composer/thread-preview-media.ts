import { useMemo } from 'react'

import type { MediaReference } from '@/lib/api'

import { useMediaReferences } from './use-media-references'

/**
 * The media of each reply of a thread, by reply index, read from the target the preview
 * draws. Items the reader cannot see are left out: the preview then shows the message with
 * the attachments it can, and the left-out line names the rest.
 */
export function useThreadPreviewMedia(
    projectId: string,
    thread: unknown
): readonly (readonly MediaReference[])[] | undefined {
    const groups = useMemo(() => threadAssetIds(thread), [thread])
    const references = useMediaReferences(projectId, groups.flat(), groups.length > 0)
    return useMemo(() => {
        if (groups.length === 0) return undefined
        const byId = new Map(references.map(reference => [reference.asset.id, reference]))
        return groups.map(ids =>
            ids.flatMap(id => {
                const reference = byId.get(id)
                return reference === undefined ? [] : [reference]
            })
        )
    }, [groups, references])
}

/** The asset ids each message attaches, in message order, skipping anything malformed. */
function threadAssetIds(thread: unknown): string[][] {
    if (!Array.isArray(thread)) return []
    return thread.map(message => {
        if (!message || typeof message !== 'object') return []
        const media = (message as { media?: unknown }).media
        if (!Array.isArray(media)) return []
        return media.flatMap(item => {
            const assetId =
                item && typeof item === 'object' ? (item as { assetId?: unknown }).assetId : ''
            return typeof assetId === 'string' && assetId !== '' ? [assetId] : []
        })
    })
}
