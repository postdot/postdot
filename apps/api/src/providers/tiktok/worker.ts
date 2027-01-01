import type { ExternalEffectOutcome } from '@postdot/core'
import {
    TIKTOK_MAX_PHOTO_BYTES,
    TIKTOK_MAX_PHOTO_UPLOAD_BYTES,
    TIKTOK_PROVIDER,
    createTikTokPublisher,
    planTikTokVideoChunks,
    isTikTokMediaUrl,
    isTikTokPrivacyLevel,
    normalizeTikTokPostOptions,
    type TikTokFailure,
    type TikTokPostOptions,
} from '@postdot/tiktok'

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
import { resolveTikTokAccessToken } from './credential-access'
import type { TikTokPublishCheckpoint, TikTokPublishClaim } from './publish-checkpoints'

const retryDelayMs = 30_000
// The same upload window the YouTube worker gives a resumable session:
//
// deferred attempts never spend the job's tries and keep moving its due
// time, so without a bound anchored at the checkpoint a TikTok upload or
// processing wait would defer forever and the publication would sit ready
// saying nothing. After the window the post may exist, so it is ambiguous.
const uploadWindowMs = 48 * 60 * 60 * 1000
const chunkBatchSize = 4
const videoMimeTypes = ['video/mp4', 'video/quicktime']
const photoMimeTypes = ['image/jpeg', 'image/png', 'image/webp']

type TikTokWorkerRuntime = Pick<PublisherRuntime, 'tiktokPublishCheckpoints' | 'tiktokFetcher'>

function deferred(errorMessage: string, resumeAfterMs = retryDelayMs): ExternalEffectOutcome {
    return { type: 'deferred', effectOccurred: false, errorMessage, resumeAfterMs }
}

function readPostOptions(
    content: BuiltInProviderExecutionInput['target']['content']
): TikTokPostOptions | null {
    const privacyLevel = content.privacyLevel ?? 'SELF_ONLY'
    if (!isTikTokPrivacyLevel(privacyLevel)) return null
    for (const field of [
        'disableComment',
        'disableDuet',
        'disableStitch',
        'brandContentToggle',
        'brandOrganicToggle',
        'isAigc',
    ] as const) {
        const value = content[field]
        if (value !== undefined && typeof value !== 'boolean') return null
    }
    if (content.title !== undefined && typeof content.title !== 'string') return null
    if (content.description !== undefined && typeof content.description !== 'string') return null
    if (typeof content.title === 'string' && Array.from(content.title).length > 2200) return null
    if (typeof content.description === 'string' && Array.from(content.description).length > 2200)
        return null
    if (content.brandContentToggle === true && content.brandOrganicToggle === true) return null
    return {
        ...(typeof content.title === 'string' && content.title !== ''
            ? { title: content.title }
            : {}),
        ...(typeof content.description === 'string' && content.description !== ''
            ? { description: content.description }
            : {}),
        privacyLevel,
        ...(typeof content.disableComment === 'boolean'
            ? { disableComment: content.disableComment }
            : {}),
        ...(typeof content.disableDuet === 'boolean' ? { disableDuet: content.disableDuet } : {}),
        ...(typeof content.disableStitch === 'boolean'
            ? { disableStitch: content.disableStitch }
            : {}),
        ...(typeof content.brandContentToggle === 'boolean'
            ? { brandContentToggle: content.brandContentToggle }
            : {}),
        ...(typeof content.brandOrganicToggle === 'boolean'
            ? { brandOrganicToggle: content.brandOrganicToggle }
            : {}),
        ...(typeof content.isAigc === 'boolean' ? { isAigc: content.isAigc } : {}),
    }
}

async function readMediaRange(
    media: ProviderMediaContentStore,
    projectId: string,
    pinned: PinnedMedia,
    start: number,
    end: number,
    signal?: AbortSignal
): Promise<Uint8Array<ArrayBuffer> | null> {
    const opened = await media.openRepresentationContent(
        projectId,
        pinned.assetId,
        pinned.representationId,
        { start, end }
    )
    if (!matchesPinnedMediaMetadata(opened, pinned)) {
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

export function createTikTokProviderAdapter(runtime: TikTokWorkerRuntime): BuiltInProviderAdapter {
    const checkpoints = runtime.tiktokPublishCheckpoints
    return {
        providerId: TIKTOK_PROVIDER,
        contractId: TIKTOK_PROVIDER,
        revision: 'video-photo-v1',
        omitExternalReceiptInAudit: true,
        async execute(input) {
            const { target, claimToken, signal } = input
            if (!claimToken) {
                return permanentFailure(
                    'Review the TikTok channel, media and post choices before publishing'
                )
            }
            const claim: TikTokPublishClaim = {
                projectId: target.projectId,
                jobId: target.jobId,
                executionRevisionId: target.executionRevisionId,
                claimToken,
            }
            const checkpoint = await checkpoints.read(claim)
            if (checkpoint?.kind === 'complete') {
                return { type: 'published', externalId: checkpoint.publishId }
            }
            if (checkpoint?.kind === 'failed') {
                return permanentFailure(
                    'TikTok failed to publish this post. Review the media and post choices.'
                )
            }
            if (checkpoint && input.now - checkpoint.createdAt >= uploadWindowMs) {
                return ambiguousFailure(
                    'TikTok accepted the upload but did not finish it within two days; check TikTok before publishing again'
                )
            }

            const post = readPostOptions(target.content)
            const channel = target.destination
            const isVideo =
                target.media.length === 1 &&
                target.media[0]?.family === 'video' &&
                videoMimeTypes.includes(target.media[0]?.contentType ?? '')
            const isPhoto =
                target.media.length >= 1 &&
                target.media.length <= 35 &&
                target.media.every(
                    item => item.family === 'image' && photoMimeTypes.includes(item.contentType)
                )
            if (
                !post ||
                (!isVideo && !isPhoto) ||
                channel?.type !== 'account' ||
                channel.id !== target.externalAccountId
            ) {
                return permanentFailure(
                    'Review the TikTok channel, media and post choices before publishing'
                )
            }
            const photoBytes = target.media.reduce((total, item) => total + item.byteSize, 0)
            if (
                isPhoto &&
                (target.media.some(item => item.byteSize > TIKTOK_MAX_PHOTO_BYTES) ||
                    photoBytes > TIKTOK_MAX_PHOTO_UPLOAD_BYTES)
            ) {
                return permanentFailure(
                    'Review the TikTok channel, media and post choices before publishing'
                )
            }

            const fetcher = effectFetcher(
                signal,
                runtime.tiktokFetcher ?? fetch,
                input.assertActive
            )
            const credential = await resolveTikTokAccessToken({
                projectId: target.projectId,
                credentialId: target.credentialId,
                expectedOpenId: channel.id,
                fetcher,
                withPublisherCredentialRefresh: input.credentials.withPublisherCredentialRefresh,
                signal,
            })
            if (credential.kind === 'reconnect') {
                await input.credentials
                    .markPublisherCredentialReconnectRequired(target.projectId, target.credentialId)
                    .catch(() => undefined)
                return checkpoint
                    ? ambiguousFailure('Reconnect the TikTok channel and check the existing post.')
                    : permanentFailure('Reconnect the TikTok channel before publishing')
            }
            if (credential.kind === 'retry') {
                return checkpoint
                    ? deferred('Waiting to renew TikTok access')
                    : retryableFailure('TikTok access could not be renewed')
            }
            const accessToken = credential.accessToken
            const publisher = createTikTokPublisher({ fetcher, signal })

            const mapFailure = (failure: TikTokFailure): ExternalEffectOutcome => {
                if (failure.code === 'unauthorized' || failure.code === 'forbidden') {
                    void input.credentials.markPublisherCredentialReconnectRequired(
                        target.projectId,
                        target.credentialId
                    )
                }
                if (failure.type === 'permanent_failure' && checkpoint) {
                    return ambiguousFailure(failure.errorMessage)
                }
                if (failure.type === 'retryable_failure' && checkpoint) {
                    return deferred(failure.errorMessage)
                }
                return failure
            }

            const pollStatus = async (publishId: string): Promise<ExternalEffectOutcome> => {
                const status = await publisher.fetchPublishStatus({ accessToken, publishId })
                if (!status.ok) return mapFailure(status.outcome)
                if (
                    status.value.status === 'publish_complete' ||
                    status.value.status === 'send_to_user_inbox'
                ) {
                    if (!(await checkpoints.markComplete(claim))) {
                        return ambiguousFailure('The TikTok post receipt could not be saved.')
                    }
                    return { type: 'published', externalId: publishId }
                }
                if (status.value.status === 'fail') {
                    await checkpoints.markFailed(claim)
                    return permanentFailure(
                        'TikTok failed to publish this post. Review the media and post choices.'
                    )
                }
                return deferred('Waiting for TikTok to finish the post')
            }

            if (checkpoint?.kind === 'processing') {
                return pollStatus(checkpoint.publishId)
            }

            // Fresh publishes need creator restrictions; resumed uploads already passed them.
            let finalPost: TikTokPostOptions = post
            if (checkpoint?.kind !== 'uploading') {
                const creatorInfo = await publisher.readCreatorInfo({ accessToken })
                if (!creatorInfo.ok) return mapFailure(creatorInfo.outcome)
                const normalized = normalizeTikTokPostOptions(post, creatorInfo.value)
                if (!normalized.ok) return permanentFailure(normalized.outcome.errorMessage)
                finalPost = normalized.value
            }

            if (isVideo) {
                const video = target.media[0]!
                if (
                    !Number.isSafeInteger(video.byteSize) ||
                    video.byteSize <= 0 ||
                    video.byteSize > 4_294_967_296
                ) {
                    return permanentFailure(
                        'Review the TikTok channel, media and post choices before publishing'
                    )
                }
                if (checkpoint?.kind !== 'uploading' && !checkpoint && input.resolveMediaUrl) {
                    const url = await input.resolveMediaUrl(video, {
                        projectId: target.projectId,
                    })
                    if (url !== null && isTikTokMediaUrl(url)) {
                        const init = await publisher.initVideoPublish({
                            accessToken,
                            post: finalPost,
                            source: { kind: 'pull_from_url', videoUrl: url },
                        })
                        if (!init.ok) return mapFailure(init.outcome)
                        if (!(await checkpoints.recordProcessing(claim, init.value.publishId))) {
                            return ambiguousFailure('The TikTok post receipt could not be saved.')
                        }
                        return pollStatus(init.value.publishId)
                    }
                }
                return uploadVideo({
                    input,
                    claim,
                    checkpoint: checkpoint?.kind === 'uploading' ? checkpoint : null,
                    accessToken,
                    post: finalPost,
                    pollStatus,
                    mapFailure,
                })
            }
            return uploadPhoto({
                input,
                claim,
                checkpoint: checkpoint?.kind === 'uploading' ? checkpoint : null,
                accessToken,
                post: finalPost,
                pollStatus,
                mapFailure,
            })
        },
    }

    async function uploadVideo(args: {
        input: BuiltInProviderExecutionInput
        claim: TikTokPublishClaim
        checkpoint: Extract<TikTokPublishCheckpoint, { kind: 'uploading' }> | null
        accessToken: string
        post: TikTokPostOptions
        pollStatus: (publishId: string) => Promise<ExternalEffectOutcome>
        mapFailure: (failure: TikTokFailure) => ExternalEffectOutcome
    }): Promise<ExternalEffectOutcome> {
        const { input, claim } = args
        const { target, media, signal } = input
        const video = target.media[0]!
        if (!media)
            return permanentFailure('Replace the unavailable TikTok video before publishing')
        const publisher = createTikTokPublisher({
            fetcher: effectFetcher(signal, runtime.tiktokFetcher ?? fetch, input.assertActive),
            signal,
        })
        let publishId = args.checkpoint?.publishId
        let uploadUrl = args.checkpoint?.uploadUrl
        let uploadedBytes = args.checkpoint?.uploadedBytes ?? 0
        if (publishId === undefined || uploadUrl === undefined) {
            if (!(await verifyPinnedMediaContent(media, target.projectId, video))) {
                return permanentFailure('Replace the unavailable TikTok video before publishing')
            }
            const plan = planTikTokVideoChunks(video.byteSize)
            const init = await publisher.initVideoPublish({
                accessToken: args.accessToken,
                post: args.post,
                source: {
                    kind: 'file_upload',
                    videoSize: video.byteSize,
                    chunkSize: plan.chunkSize,
                    totalChunkCount: plan.totalChunkCount,
                },
            })
            if (!init.ok) return args.mapFailure(init.outcome)
            publishId = init.value.publishId
            uploadUrl = init.value.uploadUrl!
            if (!(await checkpoints.startUpload(claim, publishId, uploadUrl))) {
                return ambiguousFailure('The TikTok upload session could not be saved.')
            }
            uploadedBytes = 0
        }
        if (publishId === undefined || uploadUrl === undefined) {
            return ambiguousFailure('The TikTok upload session could not be saved.')
        }
        const plan = planTikTokVideoChunks(video.byteSize)
        let chunks = 0
        while (uploadedBytes < video.byteSize && chunks < chunkBatchSize) {
            const current = plan.chunks.find(
                part => uploadedBytes >= part.start && uploadedBytes < part.start + part.size
            )
            if (!current || current.start !== uploadedBytes) {
                return ambiguousFailure(
                    'The TikTok upload progress does not match the video. Check the existing TikTok post before replacing it.'
                )
            }
            const chunk = await readMediaRange(
                media,
                target.projectId,
                video,
                current.start,
                current.start + current.size,
                signal
            )
            if (chunk === null) {
                return ambiguousFailure(
                    'The original video is unavailable. Check the existing TikTok post before replacing it.'
                )
            }
            const uploaded = await publisher.uploadVideoChunk({
                uploadUrl,
                chunk,
                start: uploadedBytes,
                totalSize: video.byteSize,
                contentType: video.contentType,
            })
            if (!uploaded.ok) {
                if (
                    uploaded.outcome.code === 'invalid_content' ||
                    uploaded.outcome.code === 'invalid_input'
                ) {
                    await checkpoints.markFailed(claim)
                }
                return args.mapFailure(uploaded.outcome)
            }
            uploadedBytes = uploaded.value.nextOffset
            chunks++
            if (uploadedBytes < video.byteSize) {
                if (!(await checkpoints.updateProgress(claim, uploadedBytes))) {
                    return ambiguousFailure('The TikTok upload progress could not be saved.')
                }
            }
        }
        if (uploadedBytes < video.byteSize) return deferred('Continuing the TikTok upload')
        if (!(await checkpoints.markProcessing(claim))) {
            return ambiguousFailure('The TikTok post receipt could not be saved.')
        }
        return args.pollStatus(publishId)
    }

    async function uploadPhoto(args: {
        input: BuiltInProviderExecutionInput
        claim: TikTokPublishClaim
        checkpoint: Extract<TikTokPublishCheckpoint, { kind: 'uploading' }> | null
        accessToken: string
        post: TikTokPostOptions
        pollStatus: (publishId: string) => Promise<ExternalEffectOutcome>
        mapFailure: (failure: TikTokFailure) => ExternalEffectOutcome
    }): Promise<ExternalEffectOutcome> {
        const { input, claim } = args
        const { target, media, signal } = input
        const publisher = createTikTokPublisher({
            fetcher: effectFetcher(signal, runtime.tiktokFetcher ?? fetch, input.assertActive),
            signal,
        })
        // Pull photos from signed URLs when every image has one.
        if (!args.checkpoint && input.resolveMediaUrl) {
            const urls: string[] = []
            let allPublic = true
            for (const item of target.media) {
                const url = await input.resolveMediaUrl(item, { projectId: target.projectId })
                if (url === null || !isTikTokMediaUrl(url)) {
                    allPublic = false
                    break
                }
                urls.push(url)
            }
            if (allPublic) {
                const init = await publisher.initPhotoPublish({
                    accessToken: args.accessToken,
                    post: args.post,
                    source: { kind: 'pull_from_url', photoImages: urls },
                })
                if (!init.ok) return args.mapFailure(init.outcome)
                if (!(await checkpoints.recordProcessing(claim, init.value.publishId))) {
                    return ambiguousFailure('The TikTok post receipt could not be saved.')
                }
                return args.pollStatus(init.value.publishId)
            }
        }
        if (!media)
            return permanentFailure('Replace the unavailable TikTok photos before publishing')
        let publishId = args.checkpoint?.publishId
        let uploadUrl = args.checkpoint?.uploadUrl
        if (publishId === undefined || uploadUrl === undefined) {
            const init = await publisher.initPhotoPublish({
                accessToken: args.accessToken,
                post: args.post,
                source: { kind: 'media_upload' },
            })
            if (!init.ok) return args.mapFailure(init.outcome)
            publishId = init.value.publishId
            uploadUrl = init.value.uploadUrl!
            if (!(await checkpoints.startUpload(claim, publishId, uploadUrl))) {
                return ambiguousFailure('The TikTok upload session could not be saved.')
            }
        }
        if (publishId === undefined || uploadUrl === undefined) {
            return ambiguousFailure('The TikTok upload session could not be saved.')
        }
        const photos: { fileName: string; bytes: Uint8Array<ArrayBuffer>; contentType: string }[] =
            []
        for (const item of target.media) {
            if (!(await verifyPinnedMediaContent(media, target.projectId, item))) {
                return permanentFailure('Replace the unavailable TikTok photos before publishing')
            }
            const bytes = await readMediaRange(
                media,
                target.projectId,
                item,
                0,
                item.byteSize,
                signal
            )
            if (bytes === null) {
                return ambiguousFailure(
                    'The original photos are unavailable. Check the existing TikTok post before replacing them.'
                )
            }
            photos.push({
                fileName: `photo-${photos.length + 1}.${item.contentType === 'image/png' ? 'png' : item.contentType === 'image/webp' ? 'webp' : 'jpg'}`,
                bytes,
                contentType: item.contentType,
            })
        }
        const uploaded = await publisher.uploadPhotoMedia({ uploadUrl, photos })
        if (!uploaded.ok) {
            if (
                uploaded.outcome.code === 'invalid_content' ||
                uploaded.outcome.code === 'invalid_input'
            ) {
                await checkpoints.markFailed(claim)
            }
            return args.mapFailure(uploaded.outcome)
        }
        if (!(await checkpoints.markProcessing(claim))) {
            return ambiguousFailure('The TikTok post receipt could not be saved.')
        }
        return args.pollStatus(publishId)
    }
}
