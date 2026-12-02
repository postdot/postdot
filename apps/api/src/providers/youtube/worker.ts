import type { ExternalEffectOutcome } from '@postdot/core'
import {
    createYouTubeUploadClient,
    readYouTubeChannel,
    refreshYouTubeAuthorization,
    youtubeExecutionRevision,
    youtubePublishingScopes,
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
        async execute(input) {
            const { target, media, claimToken, signal } = input
            const channel = target.destination
            const video = target.media[0]
            const draft = readMetadata(target.content)
            if (
                !claimToken ||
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

            const claim = {
                projectId: target.projectId,
                jobId: target.jobId,
                executionRevisionId: target.executionRevisionId,
                claimToken,
            }
            const checkpoint = await checkpoints.read(claim)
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
            const fetcher = effectFetcher(signal, application.fetcher, input.assertActive)
            const client = createYouTubeUploadClient(fetcher)
            const credential = await input.credentials.withPublisherCredentialRefresh(
                target.projectId,
                target.credentialId,
                async current => {
                    if (
                        !current ||
                        current.credential.state !== 'active' ||
                        current.credential.externalAccountId !== channel.id ||
                        current.credential.providerApplicationId !== application.applicationId ||
                        !youtubePublishingScopes.every(scope =>
                            current.credential.scopes.includes(scope)
                        )
                    )
                        return { kind: 'reconnect' } as const
                    if (
                        current.credential.expiresAt !== null &&
                        current.credential.expiresAt > current.now() + 120_000
                    ) {
                        return { kind: 'ready', accessToken: current.secrets.accessToken } as const
                    }
                    if (!current.secrets.refreshToken) return { kind: 'reconnect' } as const
                    const refreshed = await refreshYouTubeAuthorization({
                        ...application,
                        refreshToken: current.secrets.refreshToken,
                        fetcher,
                        signal,
                    })
                    if (refreshed.kind === 'reconnect-required') {
                        await current.markReconnectRequired()
                        return { kind: 'reconnect' } as const
                    }
                    if (refreshed.kind !== 'refreshed') return { kind: 'retry' } as const
                    const refreshedChannel = await readYouTubeChannel({
                        accessToken: refreshed.tokens.accessToken,
                        fetcher,
                        signal,
                    })
                    if (
                        refreshedChannel.kind === 'unconfirmed' ||
                        refreshedChannel.kind === 'throttled'
                    ) {
                        return { kind: 'retry' } as const
                    }
                    if (
                        refreshedChannel.kind !== 'found' ||
                        refreshedChannel.channel.id !== channel.id
                    ) {
                        await current.markReconnectRequired()
                        return { kind: 'reconnect' } as const
                    }
                    const expiresAt =
                        current.now() + (refreshed.tokens.expiresInSeconds ?? 0) * 1000
                    if (!Number.isSafeInteger(expiresAt)) return { kind: 'retry' } as const
                    const saved = await current.replaceTokens({
                        accessToken: refreshed.tokens.accessToken,
                        refreshToken: refreshed.tokens.refreshToken,
                        expiresAt,
                    })
                    return saved.kind === 'updated'
                        ? ({ kind: 'ready', accessToken: refreshed.tokens.accessToken } as const)
                        : ({ kind: 'retry' } as const)
                },
                signal
            )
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
            async function checkReceipt(videoId: string) {
                const state = await client.readVideoStatus({
                    ...request,
                    videoId,
                    expectedChannelId: channel!.id,
                })
                if (state.kind === 'processed' && state.privacy === draft!.metadata.privacy) {
                    return {
                        type: 'published',
                        externalId: videoId,
                        externalUrl: `https://www.youtube.com/watch?v=${videoId}`,
                    } as const
                }
                if (
                    state.kind === 'processing' ||
                    state.kind === 'unconfirmed' ||
                    state.kind === 'throttled'
                ) {
                    const delay = 'retryAfterMs' in state ? state.retryAfterMs : undefined
                    return deferred(
                        'Waiting for YouTube to confirm the video',
                        Math.max(retryDelayMs, delay ?? 0)
                    )
                }
                if (
                    state.kind === 'failed' ||
                    state.kind === 'processing-rejected' ||
                    state.kind === 'deleted'
                ) {
                    const label = state.kind === 'processing-rejected' ? 'rejected' : state.kind
                    return ambiguousFailure(
                        `YouTube reports this upload as ${label}. Review it in YouTube Studio before uploading again.`
                    )
                }
                if (state.kind === 'rejected' || state.kind === 'missing') {
                    return ambiguousFailure(
                        'YouTube could not confirm the uploaded video status. Review the existing upload in YouTube Studio.'
                    )
                }
                return ambiguousFailure(
                    'YouTube reported an unexpected channel or visibility. Review the existing upload in YouTube Studio.'
                )
            }
            if (checkpoint?.kind === 'received') return checkReceipt(checkpoint.videoId)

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
                if (!(await checkpoints.recordVideo(claim, progress.videoId))) {
                    return ambiguousFailure('The YouTube video receipt could not be saved.')
                }
                if (progress.channelId !== null && progress.channelId !== channel.id) {
                    return ambiguousFailure(
                        'YouTube returned a video on a different channel. Check the existing upload.'
                    )
                }
                return checkReceipt(progress.videoId)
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
