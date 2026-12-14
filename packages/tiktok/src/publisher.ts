import {
    TIKTOK_API_ORIGIN,
    classifyTikTokFailure,
    codePointLength,
    readJsonCapped,
    readNonBlank,
    readTikTokData,
    readTikTokErrorCode,
    retryAfterMs,
    tiktokAmbiguous,
    tiktokPermanent,
    tiktokRetryable,
    validTikTokToken,
    type TikTokFailure,
    type TikTokFetcher,
    type TikTokResult,
} from './errors'
import { readTikTokProfile, type TikTokProfile } from './oauth'

export const TIKTOK_MAX_TITLE_LENGTH = 90
export const TIKTOK_MAX_DESCRIPTION_LENGTH = 2200
export const TIKTOK_MAX_PHOTOS = 35
export const TIKTOK_VIDEO_CHUNK_BYTES = 10 * 1024 * 1024
export const TIKTOK_MAX_VIDEO_BYTES = 4_294_967_296
export const TIKTOK_MAX_PHOTO_BYTES = 104_857_600
export const TIKTOK_MAX_PHOTO_UPLOAD_BYTES = 1_073_741_824
export const TIKTOK_MIN_CHUNK_BYTES = 5 * 1024 * 1024
export const TIKTOK_MAX_FINAL_CHUNK_BYTES = 128 * 1024 * 1024
export const TIKTOK_MAX_VIDEO_TITLE_LENGTH = 2200

export const tiktokPrivacyLevels = [
    'PUBLIC_TO_EVERYONE',
    'MUTUAL_FOLLOW_FRIENDS',
    'FOLLOWER_OF_CREATOR',
    'SELF_ONLY',
] as const
export type TikTokPrivacyLevel = (typeof tiktokPrivacyLevels)[number]

export function isTikTokPrivacyLevel(value: unknown): value is TikTokPrivacyLevel {
    return typeof value === 'string' && (tiktokPrivacyLevels as readonly string[]).includes(value)
}

export interface TikTokVideoChunkPlan {
    readonly chunkSize: number
    readonly totalChunkCount: number
    readonly chunks: readonly { readonly start: number; readonly size: number }[]
}

/**
 * TikTok chunking rule: for videos larger than one chunk, the chunk count is
 * floor(videoSize / chunkSize) and the final chunk absorbs the remainder.
 * Every non-final chunk is chunkSize (at least 5 MiB); the final chunk may
 * reach 128 MiB. Videos at or below chunkSize upload as a single chunk.
 */
export function planTikTokVideoChunks(
    videoSize: number,
    chunkSize: number = TIKTOK_VIDEO_CHUNK_BYTES
): TikTokVideoChunkPlan {
    if (
        !Number.isSafeInteger(videoSize) ||
        videoSize <= 0 ||
        videoSize > TIKTOK_MAX_VIDEO_BYTES ||
        !Number.isSafeInteger(chunkSize) ||
        chunkSize <= 0
    ) {
        throw new RangeError('Invalid TikTok video chunk plan input')
    }
    if (videoSize <= chunkSize) {
        return {
            chunkSize: videoSize,
            totalChunkCount: 1,
            chunks: [{ start: 0, size: videoSize }],
        }
    }
    if (chunkSize < TIKTOK_MIN_CHUNK_BYTES) {
        throw new RangeError('TikTok chunks must be at least 5 MiB')
    }
    const totalChunkCount = Math.floor(videoSize / chunkSize)
    const finalSize = videoSize - (totalChunkCount - 1) * chunkSize
    if (finalSize > TIKTOK_MAX_FINAL_CHUNK_BYTES) {
        throw new RangeError('TikTok final chunk exceeds 128 MiB')
    }
    const chunks: { start: number; size: number }[] = []
    for (let index = 0; index < totalChunkCount - 1; index++) {
        chunks.push({ start: index * chunkSize, size: chunkSize })
    }
    chunks.push({ start: (totalChunkCount - 1) * chunkSize, size: finalSize })
    return { chunkSize, totalChunkCount, chunks }
}

/** The video caption sent as post_info.title (up to 2,200 characters). */
export function tiktokVideoCaption(post: TikTokPostOptions): string {
    return [post.title, post.description]
        .filter(value => value !== undefined && value !== '')
        .join('\n')
}

export interface TikTokCreatorInfo {
    readonly maxVideoPostDurationSeconds: number | null
    readonly privacyLevelOptions: readonly TikTokPrivacyLevel[]
    readonly commentDisabled: boolean
    readonly duetDisabled: boolean
    readonly stitchDisabled: boolean
}

export interface TikTokPostOptions {
    readonly title?: string
    readonly description?: string
    readonly privacyLevel: TikTokPrivacyLevel
    readonly disableComment?: boolean
    readonly disableDuet?: boolean
    readonly disableStitch?: boolean
    readonly brandContentToggle?: boolean
    readonly brandOrganicToggle?: boolean
    readonly isAigc?: boolean
}

export type TikTokPublishStatus =
    | 'processing_download'
    | 'processing_upload'
    | 'processing'
    | 'publish_complete'
    | 'send_to_user_inbox'
    | 'fail'

export interface TikTokVideoInit {
    readonly publishId: string
    readonly uploadUrl: string | null
}

export interface TikTokPhotoInit {
    readonly publishId: string
    readonly uploadUrl: string | null
    readonly postMode: 'DIRECT_POST' | 'MEDIA_UPLOAD'
}

export interface TikTokPublishState {
    readonly publishId: string
    readonly status: TikTokPublishStatus
    readonly failReason: string | null
}

export type TikTokVideoSource =
    | { readonly kind: 'pull_from_url'; readonly videoUrl: string }
    | {
          readonly kind: 'file_upload'
          readonly videoSize: number
          readonly chunkSize: number
          readonly totalChunkCount: number
      }

export type TikTokPhotoSource =
    | { readonly kind: 'pull_from_url'; readonly photoImages: readonly string[] }
    | { readonly kind: 'media_upload' }

export interface TikTokPublisherOptions {
    readonly fetcher?: TikTokFetcher
    readonly timeoutMs?: number
    readonly signal?: AbortSignal
    readonly apiOrigin?: string
}

const publishIdPattern = /^[\x21-\x7e]{1,256}$/

export function isTikTokPublishId(value: unknown): value is string {
    return typeof value === 'string' && publishIdPattern.test(value)
}

export function createTikTokPublisher(options: TikTokPublisherOptions = {}) {
    const fetcher = options.fetcher ?? fetch
    const timeoutMs = options.timeoutMs ?? 30_000
    const apiOrigin = options.apiOrigin ?? TIKTOK_API_ORIGIN
    if (apiOrigin !== TIKTOK_API_ORIGIN) throw new Error('TikTok API origin is invalid')
    if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 300_000)
        throw new Error('TikTok timeout must be between 1 and 300000 milliseconds')

    async function call(input: {
        readonly token: string
        readonly method: 'GET' | 'POST'
        readonly path: string
        readonly body?: Record<string, unknown>
        readonly writing: boolean
        readonly signal?: AbortSignal
    }): Promise<TikTokResult<Record<string, unknown>>> {
        const caller = input.signal ?? options.signal
        if (caller?.aborted)
            return {
                ok: false,
                outcome: input.writing
                    ? tiktokAmbiguous(
                          'cancelled',
                          'The TikTok request was cancelled; the write outcome is unknown'
                      )
                    : tiktokRetryable('cancelled', 'The TikTok request was cancelled'),
            }
        const controller = new AbortController()
        const timer = setTimeout(() => controller.abort(), timeoutMs)
        const onCallerAbort = () => controller.abort()
        caller?.addEventListener('abort', onCallerAbort, { once: true })
        try {
            let response: Response
            try {
                response = await fetcher(new URL(`${apiOrigin}${input.path}`), {
                    method: input.method,
                    redirect: 'error',
                    credentials: 'omit',
                    signal: controller.signal,
                    headers: {
                        authorization: `Bearer ${input.token}`,
                        accept: 'application/json',
                        ...(input.body === undefined ? {} : { 'content-type': 'application/json' }),
                    },
                    ...(input.body === undefined ? {} : { body: JSON.stringify(input.body) }),
                })
            } catch {
                if (caller?.aborted)
                    return {
                        ok: false,
                        outcome: input.writing
                            ? tiktokAmbiguous(
                                  'cancelled',
                                  'The TikTok request was cancelled; the write outcome is unknown'
                              )
                            : tiktokRetryable(
                                  'cancelled',
                                  'The TikTok request was cancelled before it completed'
                              ),
                    }
                return input.writing
                    ? {
                          ok: false,
                          outcome: tiktokAmbiguous(
                              'ambiguous',
                              'The TikTok write outcome is unknown; inspect it before retrying'
                          ),
                      }
                    : { ok: false, outcome: tiktokRetryable('retryable', 'TikTok is unavailable') }
            }
            const envelope: unknown = await readJsonCapped(response)
            const errorCode = readTikTokErrorCode(envelope)
            if (response.ok && errorCode === null) {
                const data = readTikTokData(envelope)
                if (data === null)
                    return {
                        ok: false,
                        outcome: unreadable(input.writing),
                    }
                return { ok: true, value: data }
            }
            return {
                ok: false,
                outcome: classifyTikTokFailure({
                    status: response.status,
                    errorCode,
                    writing: input.writing,
                    retryAfterMs: retryAfterMs(response),
                }),
            }
        } finally {
            clearTimeout(timer)
            caller?.removeEventListener('abort', onCallerAbort)
        }
    }

    function unreadable(writing: boolean): TikTokFailure {
        return writing
            ? tiktokAmbiguous(
                  'ambiguous',
                  'The TikTok write outcome is unknown; inspect it before retrying'
              )
            : tiktokRetryable('retryable', 'TikTok returned an unreadable response')
    }

    async function readCreatorInfo(input: {
        readonly accessToken: string
        readonly signal?: AbortSignal
    }): Promise<TikTokResult<TikTokCreatorInfo>> {
        if (!validTikTokToken(input.accessToken))
            return invalidInput('TikTok access token input is invalid')
        const result = await call({
            token: input.accessToken,
            method: 'POST',
            path: '/v2/post/publish/creator_info/query/',
            body: {},
            writing: false,
            ...(input.signal ? { signal: input.signal } : {}),
        })
        if (!result.ok) return result
        const data = result.value
        const options = Array.isArray(data.privacy_level_options)
            ? data.privacy_level_options.filter(isTikTokPrivacyLevel)
            : []
        const duration = data.max_video_post_duration_sec
        return {
            ok: true,
            value: {
                maxVideoPostDurationSeconds:
                    typeof duration === 'number' && Number.isSafeInteger(duration) && duration > 0
                        ? duration
                        : null,
                privacyLevelOptions: options,
                commentDisabled: data.comment_disabled === true,
                duetDisabled: data.duet_disabled === true,
                stitchDisabled: data.stitch_disabled === true,
            },
        }
    }

    function invalidInput(message: string): TikTokResult<never> {
        return { ok: false, outcome: tiktokPermanent('invalid_input', message) }
    }

    function validPostOptions(post: TikTokPostOptions, photo: boolean): TikTokResult<true> {
        if (!isTikTokPrivacyLevel(post.privacyLevel))
            return invalidInput('TikTok privacy level is invalid')
        if (
            post.title !== undefined &&
            (typeof post.title !== 'string' ||
                codePointLength(post.title) >
                    (photo ? TIKTOK_MAX_TITLE_LENGTH : TIKTOK_MAX_VIDEO_TITLE_LENGTH))
        )
            return invalidInput('TikTok post title is invalid')
        if (!photo && codePointLength(tiktokVideoCaption(post)) > TIKTOK_MAX_VIDEO_TITLE_LENGTH)
            return invalidInput('TikTok video caption is too long')
        if (
            post.description !== undefined &&
            (typeof post.description !== 'string' ||
                codePointLength(post.description) > TIKTOK_MAX_DESCRIPTION_LENGTH)
        )
            return invalidInput('TikTok post description is invalid')
        for (const flag of [
            post.disableComment,
            post.disableDuet,
            post.disableStitch,
            post.brandContentToggle,
            post.brandOrganicToggle,
            post.isAigc,
        ]) {
            if (flag !== undefined && typeof flag !== 'boolean')
                return invalidInput('TikTok post options are invalid')
        }
        if (photo && (post.disableDuet === true || post.disableStitch === true)) {
            // Photo posts have no duet or stitch setting; the API ignores them, so accept but do not send.
        }
        return { ok: true, value: true }
    }

    function videoPostInfo(post: TikTokPostOptions): Record<string, unknown> {
        return {
            title: tiktokVideoCaption(post),
            privacy_level: post.privacyLevel,
            disable_comment: post.disableComment ?? false,
            disable_duet: post.disableDuet ?? false,
            disable_stitch: post.disableStitch ?? false,
            ...(post.brandContentToggle === undefined
                ? {}
                : { brand_content_toggle: post.brandContentToggle }),
            ...(post.brandOrganicToggle === undefined
                ? {}
                : { brand_organic_toggle: post.brandOrganicToggle }),
            ...(post.isAigc === undefined ? {} : { is_aigc: post.isAigc }),
        }
    }

    function photoPostInfo(post: TikTokPostOptions): Record<string, unknown> {
        return {
            title: post.title ?? '',
            description: post.description ?? '',
            privacy_level: post.privacyLevel,
            disable_comment: post.disableComment ?? false,
            ...(post.brandContentToggle === undefined
                ? {}
                : { brand_content_toggle: post.brandContentToggle }),
            ...(post.brandOrganicToggle === undefined
                ? {}
                : { brand_organic_toggle: post.brandOrganicToggle }),
            ...(post.isAigc === undefined ? {} : { is_aigc: post.isAigc }),
        }
    }

    return {
        async verifyConnection(input: {
            readonly accessToken: string
            readonly signal?: AbortSignal
        }): Promise<
            TikTokResult<{
                readonly profile: TikTokProfile
                readonly creatorInfo: TikTokCreatorInfo
            }>
        > {
            const profile = await readTikTokProfile({
                accessToken: input.accessToken,
                fetcher,
                ...(input.signal === undefined && options.signal === undefined
                    ? {}
                    : { signal: input.signal ?? options.signal }),
                timeoutMs,
            })
            if (!profile.ok) return profile
            const creatorInfo = await readCreatorInfo({
                accessToken: input.accessToken,
                ...(input.signal ? { signal: input.signal } : {}),
            })
            if (!creatorInfo.ok) return creatorInfo
            return {
                ok: true,
                value: { profile: profile.value, creatorInfo: creatorInfo.value },
            }
        },

        readCreatorInfo,

        async initVideoPublish(input: {
            readonly accessToken: string
            readonly post: TikTokPostOptions
            readonly source: TikTokVideoSource
            readonly signal?: AbortSignal
        }): Promise<TikTokResult<TikTokVideoInit>> {
            if (!validTikTokToken(input.accessToken))
                return invalidInput('TikTok access token input is invalid')
            const valid = validPostOptions(input.post, false)
            if (!valid.ok) return valid
            const source = input.source
            if (source.kind === 'pull_from_url') {
                if (!isTikTokMediaUrl(source.videoUrl))
                    return invalidInput('TikTok video URL is invalid')
            } else {
                let plan: TikTokVideoChunkPlan | null = null
                try {
                    plan = planTikTokVideoChunks(source.videoSize, source.chunkSize)
                } catch {
                    plan = null
                }
                if (
                    plan === null ||
                    source.totalChunkCount !== plan.totalChunkCount ||
                    (source.videoSize > source.chunkSize && source.chunkSize !== plan.chunkSize)
                )
                    return invalidInput('TikTok video upload input is invalid')
            }
            const result = await call({
                token: input.accessToken,
                method: 'POST',
                path: '/v2/post/publish/video/init/',
                body: {
                    post_info: videoPostInfo(input.post),
                    source_info:
                        source.kind === 'pull_from_url'
                            ? { source: 'PULL_FROM_URL', video_url: source.videoUrl }
                            : {
                                  source: 'FILE_UPLOAD',
                                  video_size: source.videoSize,
                                  chunk_size: source.chunkSize,
                                  total_chunk_count: source.totalChunkCount,
                              },
                },
                writing: true,
                ...(input.signal ? { signal: input.signal } : {}),
            })
            if (!result.ok) return result
            const publishId = readNonBlank(result.value.publish_id)
            const uploadUrl = readNonBlank(result.value.upload_url)
            if (!isTikTokPublishId(publishId))
                return {
                    ok: false,
                    outcome: tiktokAmbiguous(
                        'ambiguous',
                        'The TikTok publish identity is unknown; inspect it before retrying'
                    ),
                }
            if (source.kind === 'file_upload' && !isTikTokMediaUrl(uploadUrl))
                return {
                    ok: false,
                    outcome: tiktokAmbiguous(
                        'ambiguous',
                        'The TikTok upload address is unknown; inspect it before retrying'
                    ),
                }
            return {
                ok: true,
                value: { publishId, uploadUrl: uploadUrl ?? null },
            }
        },

        async uploadVideoChunk(input: {
            readonly uploadUrl: string
            readonly chunk: Uint8Array<ArrayBuffer>
            readonly start: number
            readonly totalSize: number
            readonly contentType?: string
            readonly signal?: AbortSignal
        }): Promise<TikTokResult<{ readonly nextOffset: number }>> {
            const end = input.start + input.chunk.byteLength
            const contentType = input.contentType ?? 'video/mp4'
            if (
                !isTikTokMediaUrl(input.uploadUrl) ||
                (contentType !== 'video/mp4' && contentType !== 'video/quicktime') ||
                input.chunk.byteLength === 0 ||
                !Number.isSafeInteger(input.start) ||
                input.start < 0 ||
                !Number.isSafeInteger(input.totalSize) ||
                input.totalSize <= 0 ||
                end > input.totalSize
            )
                return invalidInput('TikTok video chunk input is invalid')
            const caller = input.signal ?? options.signal
            if (caller?.aborted)
                return {
                    ok: false,
                    outcome: tiktokAmbiguous(
                        'cancelled',
                        'The TikTok chunk upload was cancelled; the outcome is unknown'
                    ),
                }
            const controller = new AbortController()
            const uploadTimeoutMs = Math.max(timeoutMs, 90_000)
            const timer = setTimeout(() => controller.abort(), uploadTimeoutMs)
            const onCallerAbort = () => controller.abort()
            caller?.addEventListener('abort', onCallerAbort, { once: true })
            try {
                let response: Response
                try {
                    response = await fetcher(input.uploadUrl, {
                        method: 'PUT',
                        redirect: 'error',
                        credentials: 'omit',
                        signal: controller.signal,
                        headers: {
                            'content-type': contentType,
                            'content-length': String(input.chunk.byteLength),
                            'content-range': `bytes ${input.start}-${end - 1}/${input.totalSize}`,
                        },
                        body: input.chunk,
                    })
                } catch {
                    return {
                        ok: false,
                        outcome: tiktokAmbiguous(
                            'ambiguous',
                            'The TikTok chunk upload outcome is unknown; inspect it before retrying'
                        ),
                    }
                }
                if (response.ok || response.status === 206 || response.status === 201) {
                    await response.body?.cancel().catch(() => undefined)
                    return { ok: true, value: { nextOffset: end } }
                }
                const envelope: unknown = await readJsonCapped(response)
                return {
                    ok: false,
                    outcome: classifyTikTokFailure({
                        status: response.status,
                        errorCode: readTikTokErrorCode(envelope),
                        writing: true,
                        retryAfterMs: retryAfterMs(response),
                    }),
                }
            } finally {
                clearTimeout(timer)
                caller?.removeEventListener('abort', onCallerAbort)
            }
        },

        async initPhotoPublish(input: {
            readonly accessToken: string
            readonly post: TikTokPostOptions
            readonly source: TikTokPhotoSource
            readonly signal?: AbortSignal
        }): Promise<TikTokResult<TikTokPhotoInit>> {
            if (!validTikTokToken(input.accessToken))
                return invalidInput('TikTok access token input is invalid')
            const valid = validPostOptions(input.post, true)
            if (!valid.ok) return valid
            const source = input.source
            if (source.kind === 'pull_from_url') {
                if (
                    !Array.isArray(source.photoImages) ||
                    source.photoImages.length < 1 ||
                    source.photoImages.length > TIKTOK_MAX_PHOTOS ||
                    source.photoImages.some(url => !isTikTokMediaUrl(url))
                )
                    return invalidInput('TikTok photo URLs are invalid')
            }
            const postMode = source.kind === 'pull_from_url' ? 'DIRECT_POST' : 'MEDIA_UPLOAD'
            const result = await call({
                token: input.accessToken,
                method: 'POST',
                path: '/v2/post/publish/content/init/',
                body: {
                    post_info: photoPostInfo(input.post),
                    media_type: 'PHOTO',
                    post_mode: postMode,
                    source_info:
                        source.kind === 'pull_from_url'
                            ? { source: 'PULL_FROM_URL' }
                            : { source: 'MEDIA_UPLOAD' },
                    ...(source.kind === 'pull_from_url'
                        ? { photo_images: [...source.photoImages] }
                        : {}),
                },
                writing: true,
                ...(input.signal ? { signal: input.signal } : {}),
            })
            if (!result.ok) return result
            const publishId = readNonBlank(result.value.publish_id)
            const uploadUrl = readNonBlank(result.value.upload_url)
            if (!isTikTokPublishId(publishId))
                return {
                    ok: false,
                    outcome: tiktokAmbiguous(
                        'ambiguous',
                        'The TikTok publish identity is unknown; inspect it before retrying'
                    ),
                }
            if (postMode === 'MEDIA_UPLOAD' && !isTikTokMediaUrl(uploadUrl))
                return {
                    ok: false,
                    outcome: tiktokAmbiguous(
                        'ambiguous',
                        'The TikTok upload address is unknown; inspect it before retrying'
                    ),
                }
            return {
                ok: true,
                value: { publishId, uploadUrl: uploadUrl ?? null, postMode },
            }
        },

        async uploadPhotoMedia(input: {
            readonly uploadUrl: string
            readonly photos: readonly {
                readonly fileName: string
                readonly bytes: Uint8Array<ArrayBuffer>
                readonly contentType: string
            }[]
            readonly signal?: AbortSignal
        }): Promise<TikTokResult<{ readonly uploaded: number }>> {
            if (
                !isTikTokMediaUrl(input.uploadUrl) ||
                !Array.isArray(input.photos) ||
                input.photos.length < 1 ||
                input.photos.length > TIKTOK_MAX_PHOTOS ||
                input.photos.some(
                    photo =>
                        photo.bytes.byteLength === 0 ||
                        photo.bytes.byteLength > TIKTOK_MAX_PHOTO_BYTES ||
                        !readNonBlank(photo.fileName)
                ) ||
                input.photos.reduce((total, photo) => total + photo.bytes.byteLength, 0) >
                    TIKTOK_MAX_PHOTO_UPLOAD_BYTES
            )
                return invalidInput('TikTok photo upload input is invalid')
            const form = new FormData()
            input.photos.forEach((photo, index) => {
                form.append(
                    `photo_${index + 1}`,
                    new Blob([photo.bytes], { type: photo.contentType }),
                    photo.fileName
                )
            })
            const caller = input.signal ?? options.signal
            if (caller?.aborted)
                return {
                    ok: false,
                    outcome: tiktokAmbiguous(
                        'cancelled',
                        'The TikTok photo upload was cancelled; the outcome is unknown'
                    ),
                }
            const controller = new AbortController()
            const uploadTimeoutMs = Math.max(timeoutMs, 90_000)
            const timer = setTimeout(() => controller.abort(), uploadTimeoutMs)
            const onCallerAbort = () => controller.abort()
            caller?.addEventListener('abort', onCallerAbort, { once: true })
            try {
                let response: Response
                try {
                    response = await fetcher(input.uploadUrl, {
                        method: 'PUT',
                        redirect: 'error',
                        credentials: 'omit',
                        signal: controller.signal,
                        body: form,
                    })
                } catch {
                    return {
                        ok: false,
                        outcome: tiktokAmbiguous(
                            'ambiguous',
                            'The TikTok photo upload outcome is unknown; inspect it before retrying'
                        ),
                    }
                }
                if (response.ok) {
                    await response.body?.cancel().catch(() => undefined)
                    return { ok: true, value: { uploaded: input.photos.length } }
                }
                const envelope: unknown = await readJsonCapped(response)
                return {
                    ok: false,
                    outcome: classifyTikTokFailure({
                        status: response.status,
                        errorCode: readTikTokErrorCode(envelope),
                        writing: true,
                        retryAfterMs: retryAfterMs(response),
                    }),
                }
            } finally {
                clearTimeout(timer)
                caller?.removeEventListener('abort', onCallerAbort)
            }
        },

        async fetchPublishStatus(input: {
            readonly accessToken: string
            readonly publishId: string
            readonly signal?: AbortSignal
        }): Promise<TikTokResult<TikTokPublishState>> {
            if (!validTikTokToken(input.accessToken) || !isTikTokPublishId(input.publishId))
                return invalidInput('TikTok publish status input is invalid')
            const result = await call({
                token: input.accessToken,
                method: 'POST',
                path: '/v2/post/publish/status/fetch/',
                body: { publish_id: input.publishId },
                writing: false,
                ...(input.signal ? { signal: input.signal } : {}),
            })
            if (!result.ok) return result
            const status = parsePublishStatus(result.value.status)
            if (status === null)
                return {
                    ok: false,
                    outcome: tiktokRetryable(
                        'retryable',
                        'TikTok returned an unknown publish status'
                    ),
                }
            return {
                ok: true,
                value: {
                    publishId: input.publishId,
                    status,
                    failReason: readNonBlank(result.value.fail_reason),
                },
            }
        },
    }
}

export type TikTokPublisher = ReturnType<typeof createTikTokPublisher>

const publishStatuses = new Map<string, TikTokPublishStatus>([
    ['PROCESSING_DOWNLOAD', 'processing_download'],
    ['PROCESSING_UPLOAD', 'processing_upload'],
    ['PROCESSING', 'processing'],
    ['PUBLISH_COMPLETE', 'publish_complete'],
    ['SEND_TO_USER_INBOX', 'send_to_user_inbox'],
    ['FAIL', 'fail'],
])

function parsePublishStatus(value: unknown): TikTokPublishStatus | null {
    return typeof value === 'string' ? (publishStatuses.get(value) ?? null) : null
}

/**
 * Applies creator restrictions to requested post options. Returns a permanent
 * invalid-content failure when the creator cannot use the requested privacy.
 */
export function normalizeTikTokPostOptions(
    requested: TikTokPostOptions,
    creatorInfo: TikTokCreatorInfo
): TikTokResult<TikTokPostOptions> {
    if (
        creatorInfo.privacyLevelOptions.length > 0 &&
        !creatorInfo.privacyLevelOptions.includes(requested.privacyLevel)
    ) {
        return {
            ok: false,
            outcome: tiktokPermanent(
                'invalid_content',
                'The TikTok creator cannot publish with the selected privacy level'
            ),
        }
    }
    return {
        ok: true,
        value: {
            ...requested,
            disableComment: Boolean(creatorInfo.commentDisabled || requested.disableComment),
            disableDuet: Boolean(creatorInfo.duetDisabled || requested.disableDuet),
            disableStitch: Boolean(creatorInfo.stitchDisabled || requested.disableStitch),
        },
    }
}

/**
 * Requires HTTPS and rejects known local hosts and literal private addresses.
 * Postdot mints these URLs from inspected project-owned media; this check does
 * not resolve DNS or prove public reachability. Signed query strings stay intact.
 */
export function isTikTokMediaUrl(value: unknown): value is string {
    if (typeof value !== 'string') return false
    if (value.length === 0 || value.length > 4096) return false
    if (value !== value.trim()) return false
    if (containsUnsafeCharacter(value)) return false
    let url: URL
    try {
        url = new URL(value)
    } catch {
        return false
    }
    if (url.protocol !== 'https:') return false
    if (url.username !== '' || url.password !== '') return false
    if (url.hash !== '') return false
    return isPublicHost(url.hostname)
}

function containsUnsafeCharacter(value: string): boolean {
    for (const character of value) {
        const code = character.codePointAt(0) ?? 0
        if (code <= 0x20 || code === 0x7f) return true
        if (character.trim().length === 0) return true
    }
    return false
}

function isPublicHost(hostname: string): boolean {
    const host = hostname.toLowerCase().replace(/\.$/, '')
    if (host === '') return false
    if (host === 'localhost' || host.endsWith('.localhost')) return false
    if (host.endsWith('.local') || host.endsWith('.internal')) return false
    if (host.startsWith('[')) return !isPrivateIpv6(host)
    if (isIpv4Literal(host)) return !isPrivateIpv4(host)
    return true
}

function isIpv4Literal(host: string): boolean {
    return /^\d{1,3}(?:\.\d{1,3}){3}$/.test(host)
}

function isPrivateIpv4(host: string): boolean {
    const octets = host.split('.').map(part => Number(part))
    const first = octets[0]
    const second = octets[1]
    if (first === undefined || second === undefined) return true
    if (first === 0 || first === 10 || first === 127) return true
    if (first === 100 && second >= 64 && second <= 127) return true
    if (first === 169 && second === 254) return true
    if (first === 172 && second >= 16 && second <= 31) return true
    if (first === 192 && (second === 0 || second === 168)) return true
    if (first === 198 && (second === 18 || second === 19)) return true
    if (first >= 224) return true
    return false
}

function isPrivateIpv6(host: string): boolean {
    const address = (
        host.startsWith('[') && host.endsWith(']') ? host.slice(1, -1) : host
    ).toLowerCase()
    if (address === '::' || address === '::1') return true
    const first = firstIpv6Group(address)
    if (first === null) return true
    if ((first & 0xfe00) === 0xfc00) return true
    if ((first & 0xffc0) === 0xfe80) return true
    if ((first & 0xff00) === 0xff00) return true
    const mapped = /^::ffff:(\d{1,3}(?:\.\d{1,3}){3})$/.exec(address)
    if (mapped && isPrivateIpv4(mapped[1]!)) return true
    return false
}

function firstIpv6Group(address: string): number | null {
    const head = address.split('::')[0] ?? ''
    const group = head.split(':')[0] ?? ''
    if (group === '') return null
    const value = Number.parseInt(group, 16)
    return Number.isInteger(value) ? value : null
}
