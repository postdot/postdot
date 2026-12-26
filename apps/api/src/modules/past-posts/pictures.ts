import { pastPostsLimits } from '@postdot/core'
import type { MediaAssetStore } from '@postdot/db'

import { createMediaUrlImporter, type MediaUrlImporterOptions } from '../media/url-import'

const pictureTypes = ['image/jpeg', 'image/png', 'image/webp']

/** A picture no larger than an import keeps, in the format it came in. */
export async function reducePastPicture(
    bytes: Uint8Array,
    contentType: string
): Promise<Uint8Array> {
    const edge = pastPostsLimits.pictureEdge
    const image = new Bun.Image(bytes)
    const { height, width } = await image.metadata()
    if (width <= edge && height <= edge) return bytes
    const reduced = image.resize(edge, edge, { fit: 'inside', withoutEnlargement: true })
    const written =
        contentType === 'image/png'
            ? reduced.png()
            : contentType === 'image/webp'
              ? reduced.webp({ quality: 85 })
              : reduced.jpeg({ quality: 85 })
    return new Uint8Array(await (await written.blob()).arrayBuffer())
}

/** Copies the pictures of past posts into the library, under its usual rules. */
export function createPastPictureCopier(options: {
    readonly media: MediaUrlImporterOptions['media'] & Pick<MediaAssetStore, 'requestDeletion'>
    readonly fetcher: MediaUrlImporterOptions['fetcher']
}) {
    const importer = createMediaUrlImporter({
        media: options.media,
        fetcher: options.fetcher,
        contentTypes: pictureTypes,
        prepare: reducePastPicture,
    })
    return {
        /** The identifier of the copy, or null when the network would not give the picture. */
        async copy(projectId: string, subjectId: string, url: string): Promise<string | null> {
            try {
                const copied = await importer.importUrl({ projectId, subjectId, url })
                const { id } = copied.reservation.asset
                if (copied.kind === 'ready') return id
                await options.media.requestDeletion(projectId, id, subjectId)
                return null
            } catch {
                return null
            }
        },
        /** Gives back pictures no post uses. One that is used stays. */
        async release(projectId: string, subjectId: string, assetIds: readonly string[]) {
            for (const id of assetIds) await options.media.requestDeletion(projectId, id, subjectId)
        },
    }
}

export type PastPictureCopier = ReturnType<typeof createPastPictureCopier>
