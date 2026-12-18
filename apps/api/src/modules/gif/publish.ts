import type { GifDeliveryKind, GifOmissionReason, GifReference } from '@postdot/core'

import type { ProviderGifInput } from '../workflow/providers/registry'
import type { GifDownloader } from './download'

/**
 * Turns a publication's pinned GIF into something a provider adapter can upload.
 *
 * Called from inside the claimed publication effect, after the durable effect boundary and
 * while the claim is active, so the download and the upload are fenced by the same claim as the
 * post itself. A failure here never fails the publication: the channel published without the
 * GIF, the reason is recorded on the publication's GIF row, and the result can say so.
 */

export interface PinnedPublicationGif {
    readonly publicationId: string
    readonly gif: GifReference
    readonly delivery: GifDeliveryKind
    readonly omittedReason: GifOmissionReason | null
}

export interface PublicationGifDecisionStore {
    setDelivery(
        publicationId: string,
        delivery: GifDeliveryKind,
        omittedReason?: GifOmissionReason | null
    ): Promise<void>
}

export interface ResolvePublishGifInput {
    readonly pinned: PinnedPublicationGif | null
    readonly downloader?: GifDownloader
    readonly store?: PublicationGifDecisionStore
    readonly signal?: AbortSignal
}

/**
 * The GIF to upload with this publication, or undefined when the channel's copy carries none.
 *
 * Only a channel whose publish-time decision was `reupload` reaches the downloader. Channels
 * that got the link already have it in their content and are not touched here, and omitted
 * channels are never downloaded, so a channel that did not opt in costs the provider nothing.
 */
export async function resolvePublishGif(
    input: ResolvePublishGifInput
): Promise<ProviderGifInput | undefined> {
    const { pinned } = input
    if (pinned === null || pinned.delivery !== 'reupload') return undefined
    if (input.downloader === undefined) {
        await recordOmission(input, 'reupload_failed')
        return undefined
    }
    let downloaded: Awaited<ReturnType<GifDownloader>>
    try {
        downloaded = await input.downloader(pinned.gif, input.signal)
    } catch {
        // A refused address, a broken connection and a huge file all end the same way: publish
        // the rest of the post and say the GIF could not be fetched.
        await recordOmission(input, 'reupload_failed')
        return undefined
    }
    return {
        reference: pinned.gif,
        bytes: downloaded.bytes,
        contentType: downloaded.contentType,
        filename: downloaded.filename,
        accessibilityText: pinned.gif.title,
    }
}

async function recordOmission(
    input: ResolvePublishGifInput,
    reason: GifOmissionReason
): Promise<void> {
    if (input.pinned === null || input.store === undefined) return
    await input.store.setDelivery(input.pinned.publicationId, 'omitted', reason)
}
