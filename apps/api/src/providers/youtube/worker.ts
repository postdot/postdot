import type { ExternalEffectOutcome } from '@postdot/core'
import {
    createYouTubeUploadClient,
    youtubeExecutionRevision,
    youtubeUploadChunkBytes,
    youtubeUploadConsent,
    type YouTubeUploadMetadata,
    type YouTubeUploadProgress,
} from '@postdot/youtube'

import type { PublisherRuntime } from '../../modules/publishers/runtime'
import {
    ambiguousFailure,
    permanentFailure,
    retryableFailure,
} from '../../modules/workflow/outcomes'
import { effectFetcher } from '../../modules/workflow/providers/effect-fetcher'
import {
    cancelMediaStream,
    matchesPinnedMediaMetadata,
    verifyPinnedMediaContent,
    type PinnedMedia,
} from '../../modules/workflow/providers/media-integrity'
import type {
    BuiltInProviderAdapter,
    BuiltInProviderExecutionInput,
    ProviderMediaContentStore,
} from '../../modules/workflow/providers/registry'
import { resolveYouTubeAccessToken } from './credential-access'

const chunkBatchSize = 4
const retryDelayMs = 30_000
const uploadWindowMs = 48 * 60 * 60 * 1000

type YouTubeWorkerRuntime = Pick<
    PublisherRuntime,
    'youtubeUploadCheckpoints' | 'resolveYouTubeApplication'
>

function deferred(errorMessage: string, resumeAfterMs = retryDelayMs): ExternalEffectOutcome {
    return { type: 'deferred', effectOccurred: false, errorMessage, resumeAfterMs }
}

function readMetadata(content: BuiltInProviderExecutionInput['target']['content']) {
    const {
        title,
        description = '',
        categoryId = '22',
        privacy = 'private',
        madeForKids,
        containsSyntheticMedia,
        notifySubscribers = false,
    } = content
    if (
        typeof title !== 'string' ||
        title.trim().length === 0 ||
        [...title].length > 100 ||
        typeof description !== 'string' ||
        new TextEncoder().encode(description).byteLength > 5000 ||
        /[<>]/.test(title) ||
        /[<>]/.test(description) ||
        typeof categoryId !== 'string' ||
        !/^[1-9][0-9]{0,5}$/.test(categoryId) ||
        (privacy !== 'private' && privacy !== 'unlisted' && privacy !== 'public') ||
        typeof madeForKids !== 'boolean' ||
        typeof containsSyntheticMedia !== 'boolean' ||
        typeof notifySubscribers !== 'boolean' ||
        typeof content.agreeToYouTubeUploadTerms !== 'string' ||
        content.agreeToYouTubeUploadTerms !== youtubeUploadConsent(content)
    )
        return null
    return {
        metadata: {
            title,
            description,
            categoryId,
            privacy,
            madeForKids,
            containsSyntheticMedia,
        } satisfies YouTubeUploadMetadata,
        notifySubscribers,
    }
}

async function readUploadChunk(
    media: ProviderMediaContentStore,
    projectId: string,
    video: PinnedMedia,
    start: number,
    signal?: AbortSignal
) {
    const end = Math.min(start + youtubeUploadChunkBytes, video.byteSize)
    const opened = await media.openRepresentationContent(
        projectId,
        video.assetId,
        video.representationId,
        { start, end }
    )
    if (!matchesPinnedMediaMetadata(opened, video)) {
        await cancelMediaStream(opened)
        return null
    }
    const reader = opened.stream.getReader()
    const bytes = new Uint8Array(end - start)
    let offset = 0
    try {
        for (;;) {
            signal?.throwIfAborted()
            const { done, value } = await reader.read()
            if (done) return offset === bytes.length ? bytes : null
            if (value.byteLength > bytes.length - offset) return null
            bytes.set(value, offset)
            offset += value.byteLength
        }
    } finally {
        await reader.cancel().catch(() => undefined)
        reader.releaseLock()
    }
}

export function createYouTubeProviderAdapter(
    runtime: YouTubeWorkerRuntime
): BuiltInProviderAdapter {
    const { youtubeUploadCheckpoints: checkpoints } = runtime
    return {
        providerId: 'youtube',
        contractId: 'youtube',
        revision: youtubeExecutionRevision,
        // YouTube API data belongs in mutable delivery records, outside the journal.
        omitExternalReceiptInAudit: true,
        async execute(input) {
            const { target, media, claimToken, signal } = input
            if (!claimToken) {
                return permanentFailure(
                    'Review the YouTube channel, video and upload choices before publishing'
                )
            }
            const claim = {
                projectId: target.projectId,
                jobId: target.jobId,
                executionRevisionId: target.executionRevisionId,
                claimToken,
            }
            const checkpoint = await checkpoints.read(claim)
            if (checkpoint?.kind === 'received' && checkpoint.confirmation !== 'legacy') {
                if (checkpoint.confirmation === 'channel_mismatch')
                    return ambiguousFailure(
                        'YouTube returned a video on a different channel. Check the existing upload.'
                    )
                return {
                    type: 'published',
                    externalId: checkpoint.videoId,
                    externalUrl: `https://www.youtube.com/watch?v=${checkpoint.videoId}`,
                }
            }

            const channel = target.destination
            const video = target.media[0]
            const draft = readMetadata(target.content)
            if (
                !draft ||
                !media ||
                target.media.length !== 1 ||
                target.mediaReferenceCount !== 1 ||
                !video ||
                video.contentType !== 'video/mp4' ||
                video.family !== 'video' ||
                !Number.isSafeInteger(video.byteSize) ||
                video.byteSize <= 0 ||
                video.byteSize > 256_000_000_000 ||
                channel?.type !== 'channel' ||
                channel.id !== target.externalAccountId
            )
                return permanentFailure(
                    'Review the YouTube channel, video and upload choices before publishing'
                )

            if (
                !checkpoint &&
                target.scheduledAt !== null &&
                input.now - target.scheduledAt >= uploadWindowMs
            ) {
                return permanentFailure(
                    'The YouTube upload window has expired. Schedule the video again.'
                )
            }
            if (checkpoint && input.now - checkpoint.createdAt >= uploadWindowMs) {
                return ambiguousFailure(
                    'The YouTube upload has not been confirmed. Check YouTube before publishing again.'
                )
            }

            const application = await runtime.resolveYouTubeApplication(
                target.providerApplicationId ?? null
            )
            if (!application)
                return checkpoint
                    ? ambiguousFailure(
                          'Restore the YouTube platform setup and check the existing upload.'
                      )
                    : permanentFailure('Configure the YouTube application before publishing')
            // The provider-issued upload URL includes a resumable session credential.
            const fetcher = effectFetcher(signal, application.fetcher ?? fetch, input.assertActive)
            const client = createYouTubeUploadClient(fetcher)
            const credential = await resolveYouTubeAccessToken({
                projectId: target.projectId,
                credentialId: target.credentialId,
                expectedChannelId: channel.id,
                application,
                fetcher,
                withPublisherCredentialRefresh: input.credentials.withPublisherCredentialRefresh,
                signal,
            })
            if (credential.kind === 'reconnect')
                return checkpoint
                    ? ambiguousFailure(
                          'Reconnect the YouTube channel and check the existing upload.'
                      )
                    : permanentFailure('Reconnect the YouTube channel before publishing')
            if (credential.kind === 'retry')
                return checkpoint
                    ? deferred('Waiting to renew YouTube access')
                    : retryableFailure('YouTube access could not be renewed')

            const request = { accessToken: credential.accessToken, signal }

            // Older receipts did not distinguish an upload on the wrong channel.
            // Verify ownership once when resuming an upload from before processing tracking.
            if (checkpoint?.kind === 'received') {
                const status = await client.readVideoStatus({
                    ...request,
                    videoId: checkpoint.videoId,
                    expectedChannelId: channel.id,
                })
                if (status.kind === 'unconfirmed' || status.kind === 'throttled')
                    return deferred(
                        'Waiting to confirm the existing YouTube upload',
                        Math.max(retryDelayMs, status.retryAfterMs ?? 0)
                    )
                if (status.kind === 'channel-mismatch' || status.kind === 'missing')
                    return ambiguousFailure(
                        'YouTube could not confirm the existing upload on this channel.'
                    )
                if (status.kind === 'rejected')
                    return ambiguousFailure(
                        'Reconnect the YouTube channel and check the existing upload.'
                    )
                if (
                    !(await checkpoints.recordVideo(claim, checkpoint.videoId, {
                        privacy: 'privacy' in status ? status.privacy : null,
                    }))
                ) {
                    return ambiguousFailure('The YouTube video receipt could not be saved.')
                }
                return {
                    type: 'published',
                    externalId: checkpoint.videoId,
                    externalUrl: `https://www.youtube.com/watch?v=${checkpoint.videoId}`,
                }
            }

            let sessionUrl: string
            let progress: YouTubeUploadProgress
            if (checkpoint) {
                sessionUrl = checkpoint.sessionUrl
                progress = await client.probe({ ...request, sessionUrl, byteSize: video.byteSize })
            } else {
                if (!(await verifyPinnedMediaContent(media, target.projectId, video))) {
                    return permanentFailure(
                        'Replace the unavailable YouTube video before publishing'
                    )
                }
                const session = await client.start({
                    ...request,
                    ...draft,
                    expectedChannelId: channel.id,
                    byteSize: video.byteSize,
                })
                if (session.kind === 'throttled')
                    return deferred(
                        'YouTube is limiting uploads',
                        Math.min(uploadWindowMs, Math.max(retryDelayMs, session.retryAfterMs ?? 0))
                    )
                if (session.kind === 'unconfirmed')
                    return retryableFailure('YouTube did not confirm the upload session')
                if (session.kind !== 'started')
                    return permanentFailure(
                        'YouTube refused the upload session. Check the channel, its permissions and video details.'
                    )
                sessionUrl = session.sessionUrl
                if (!(await checkpoints.start(claim, sessionUrl))) {
                    return ambiguousFailure('The YouTube upload session could not be saved.')
                }
                progress = { kind: 'incomplete', nextOffset: 0 }
            }

            for (
                let chunk = 0;
                chunk < chunkBatchSize && progress.kind === 'incomplete' && !progress.retryAfterMs;
                chunk++
            ) {
                const offset: number = progress.nextOffset
                const bytes = await readUploadChunk(media, target.projectId, video, offset, signal)
                if (!bytes)
                    return ambiguousFailure(
                        'The original video is unavailable. Check the existing YouTube upload before replacing it.'
                    )
                progress = await client.transfer({
                    ...request,
                    sessionUrl,
                    byteSize: video.byteSize,
                    offset,
                    chunk: bytes,
                })
            }
            if (progress.kind === 'complete') {
                if (progress.channelId !== null && progress.channelId !== channel.id) {
                    await checkpoints.recordVideo(claim, progress.videoId, {
                        privacy: progress.privacy,
                        channelMismatch: true,
                    })
                    return ambiguousFailure(
                        'YouTube returned a video on a different channel. Check the existing upload.'
                    )
                }
                if (
                    !(await checkpoints.recordVideo(claim, progress.videoId, {
                        privacy: progress.privacy,
                    }))
                ) {
                    return ambiguousFailure('The YouTube video receipt could not be saved.')
                }
                return {
                    type: 'published',
                    externalId: progress.videoId,
                    externalUrl: `https://www.youtube.com/watch?v=${progress.videoId}`,
                }
            }
            if (progress.kind === 'incomplete')
                return deferred(
                    'Continuing the YouTube upload',
                    Math.max(1000, progress.retryAfterMs ?? 0)
                )
            if (progress.kind === 'unconfirmed' || progress.kind === 'throttled') {
                return deferred(
                    'Waiting to check the YouTube upload',
                    Math.max(retryDelayMs, progress.retryAfterMs ?? 0)
                )
            }
            return ambiguousFailure(
                'YouTube could not confirm the existing upload. Check the channel before publishing again.'
            )
        },
    }
}
