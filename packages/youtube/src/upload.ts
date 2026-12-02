import { readYouTubeChannel } from './oauth'
import { requestFailure, retryHint, type YouTubeRequestFailure } from './request-failure'

const uploadEndpoint = 'https://www.googleapis.com/upload/youtube/v3/videos'
const chunkAlignment = 256 * 1024
export const youtubeUploadChunkBytes = 8 * 1024 * 1024

type Privacy = 'private' | 'unlisted' | 'public'

export interface YouTubeUploadMetadata {
    title: string
    description: string
    categoryId: string
    privacy: Privacy
    madeForKids: boolean
    containsSyntheticMedia: boolean
}

export type YouTubeUploadProgress =
    | { kind: 'incomplete'; nextOffset: number; retryAfterMs?: number }
    | {
          kind: 'complete'
          videoId: string
          channelId: string | null
          privacy: Privacy | null
      }
    | { kind: 'session-lost' }
    | YouTubeRequestFailure

const uploadFailureReasons = [
    'codec',
    'conversion',
    'emptyFile',
    'invalidFile',
    'tooSmall',
    'uploadAborted',
] as const
const uploadRejectionReasons = [
    'claim',
    'copyright',
    'duplicate',
    'inappropriate',
    'legal',
    'length',
    'termsOfUse',
    'trademark',
    'uploaderAccountClosed',
    'uploaderAccountSuspended',
] as const
type UploadFailureReason = (typeof uploadFailureReasons)[number]
type UploadRejectionReason = (typeof uploadRejectionReasons)[number]

export type YouTubeVideoStatus =
    | { kind: 'processing' | 'processed'; privacy: Privacy }
    | { kind: 'failed'; reason: UploadFailureReason | null }
    | { kind: 'processing-rejected'; reason: UploadRejectionReason | null }
    | { kind: 'deleted' }
    | { kind: 'missing' }
    | { kind: 'channel-mismatch' }
    | YouTubeRequestFailure

export type YouTubeUploadStart =
    | { kind: 'started'; sessionUrl: string }
    | { kind: 'invalid-session-response' }
    | { kind: 'channel-mismatch' }
    | { kind: 'channel-missing' }
    | { kind: 'channel-ambiguous' }
    | YouTubeRequestFailure

type RequestOptions = { accessToken: string; signal?: AbortSignal }

function isPrivacy(value: unknown): value is Privacy {
    return value === 'private' || value === 'unlisted' || value === 'public'
}

function isUploadSize(value: number) {
    return Number.isSafeInteger(value) && value > 0
}

function validatedSessionUrl(value: string | null) {
    if (value === null) return null
    const url = URL.parse(value)
    if (
        url?.origin !== new URL(uploadEndpoint).origin ||
        url.pathname !== new URL(uploadEndpoint).pathname ||
        url.username ||
        url.password ||
        url.hash ||
        !url.searchParams.get('upload_id')
    ) {
        return null
    }
    return url.href
}

async function readProgress(
    response: Response | null,
    byteSize: number,
    maximumOffset: number,
    minimumOffset: number
): Promise<YouTubeUploadProgress> {
    if (response?.status === 308) {
        const range = response.headers.get('range')
        const match = range?.match(/^bytes=0-(\d+)$/)
        const nextOffset = range === null ? 0 : match ? Number(match[1]) + 1 : NaN
        await response.body?.cancel().catch(() => undefined)
        if (
            Number.isSafeInteger(nextOffset) &&
            nextOffset >= minimumOffset &&
            nextOffset <= maximumOffset &&
            nextOffset < byteSize
        ) {
            return { kind: 'incomplete', nextOffset, ...retryHint(response) }
        }
        return { kind: 'unconfirmed', ...retryHint(response) }
    }
    if (response?.status === 404 || response?.status === 410) {
        await response.body?.cancel().catch(() => undefined)
        return { kind: 'session-lost' }
    }
    if (response && (response.status === 200 || response.status === 201)) {
        const data = (await response.json().catch(() => null)) as {
            id?: unknown
            snippet?: { channelId?: unknown }
            status?: { privacyStatus?: unknown }
        } | null
        const videoId = data?.id
        const privacy = data?.status?.privacyStatus
        const channelId = data?.snippet?.channelId
        if (
            maximumOffset === byteSize &&
            typeof videoId === 'string' &&
            /^[A-Za-z0-9_-]{11}$/.test(videoId)
        ) {
            return {
                kind: 'complete',
                videoId,
                channelId:
                    typeof channelId === 'string' && /^UC[A-Za-z0-9_-]{22}$/.test(channelId)
                        ? channelId
                        : null,
                privacy: isPrivacy(privacy) ? privacy : null,
            }
        }
    }
    return requestFailure(response)
}

/**
 * The caller persists the session before sending bytes. Following an unconfirmed
 * result, probe the same session before sending another chunk. A rejected
 * request does not invalidate previously accepted bytes or a possible receipt.
 */
export function createYouTubeUploadClient(
    request: (url: string, init: RequestInit) => Promise<Response> = fetch
) {
    async function send(url: string, options: RequestOptions, init: RequestInit) {
        const headers = new Headers(init.headers)
        headers.set('Authorization', `Bearer ${options.accessToken}`)
        const timeout = AbortSignal.timeout(90_000)
        try {
            return await request(url, {
                ...init,
                headers,
                redirect: 'manual',
                credentials: 'omit',
                signal: options.signal ? AbortSignal.any([options.signal, timeout]) : timeout,
            })
        } catch {
            return null
        }
    }

    return {
        async start(
            options: RequestOptions & {
                metadata: YouTubeUploadMetadata
                byteSize: number
                notifySubscribers: boolean
                expectedChannelId: string
            }
        ): Promise<YouTubeUploadStart> {
            if (!isUploadSize(options.byteSize)) throw new RangeError('Invalid upload size')
            const channel = await readYouTubeChannel({
                accessToken: options.accessToken,
                signal: options.signal,
                fetcher: request,
            })
            if (channel.kind !== 'found') return channel
            if (channel.channel.id !== options.expectedChannelId)
                return { kind: 'channel-mismatch' }
            const { metadata } = options
            const query = new URLSearchParams({
                part: 'snippet,status',
                uploadType: 'resumable',
                notifySubscribers: String(options.notifySubscribers),
            })
            const response = await send(`${uploadEndpoint}?${query}`, options, {
                method: 'POST',
                headers: {
                    'Content-Type': 'application/json',
                    'X-Upload-Content-Length': String(options.byteSize),
                    'X-Upload-Content-Type': 'video/mp4',
                },
                body: JSON.stringify({
                    snippet: {
                        title: metadata.title,
                        description: metadata.description,
                        categoryId: metadata.categoryId,
                    },
                    status: {
                        privacyStatus: metadata.privacy,
                        selfDeclaredMadeForKids: metadata.madeForKids,
                        containsSyntheticMedia: metadata.containsSyntheticMedia,
                    },
                }),
            })
            if (!response?.ok) return requestFailure(response)
            const sessionUrl = validatedSessionUrl(response.headers.get('location'))
            await response.body?.cancel().catch(() => undefined)
            return sessionUrl === null
                ? { kind: 'invalid-session-response' }
                : { kind: 'started', sessionUrl }
        },

        async probe(
            options: RequestOptions & { sessionUrl: string; byteSize: number }
        ): Promise<YouTubeUploadProgress> {
            if (!isUploadSize(options.byteSize)) throw new RangeError('Invalid upload size')
            const sessionUrl = validatedSessionUrl(options.sessionUrl)
            if (!sessionUrl) return { kind: 'unconfirmed' }
            const response = await send(sessionUrl, options, {
                method: 'PUT',
                headers: {
                    'Content-Length': '0',
                    'Content-Range': `bytes */${options.byteSize}`,
                },
            })
            return readProgress(response, options.byteSize, options.byteSize, 0)
        },

        async readVideoStatus(
            options: RequestOptions & { videoId: string; expectedChannelId: string }
        ): Promise<YouTubeVideoStatus> {
            if (!/^[A-Za-z0-9_-]{11}$/.test(options.videoId)) {
                throw new RangeError('Invalid video ID')
            }
            const query = new URLSearchParams({
                part: 'snippet,status',
                id: options.videoId,
                fields: 'items(id,snippet(channelId),status(uploadStatus,privacyStatus,failureReason,rejectionReason))',
            })
            const response = await send(
                `https://www.googleapis.com/youtube/v3/videos?${query}`,
                options,
                { method: 'GET' }
            )
            if (!response?.ok) return requestFailure(response)
            const data = (await response.json().catch(() => null)) as {
                items?: {
                    id?: unknown
                    snippet?: { channelId?: unknown }
                    status?: {
                        uploadStatus?: unknown
                        privacyStatus?: unknown
                        failureReason?: unknown
                        rejectionReason?: unknown
                    }
                }[]
            } | null
            if (!Array.isArray(data?.items)) return { kind: 'unconfirmed' }
            if (data.items.length === 0) return { kind: 'missing' }
            const item = data.items[0]
            if (data.items.length !== 1 || item?.id !== options.videoId) {
                return { kind: 'unconfirmed' }
            }
            if (typeof item.snippet?.channelId !== 'string') return { kind: 'unconfirmed' }
            if (item.snippet.channelId !== options.expectedChannelId) {
                return { kind: 'channel-mismatch' }
            }
            const uploadStatus = item.status?.uploadStatus
            if (uploadStatus === 'deleted') return { kind: 'deleted' }
            if (uploadStatus === 'failed') {
                const reason = uploadFailureReasons.find(
                    value => value === item.status?.failureReason
                )
                return { kind: 'failed', reason: reason ?? null }
            }
            if (uploadStatus === 'rejected') {
                const reason = uploadRejectionReasons.find(
                    value => value === item.status?.rejectionReason
                )
                return { kind: 'processing-rejected', reason: reason ?? null }
            }
            const privacy = item.status?.privacyStatus
            if (
                isPrivacy(privacy) &&
                (uploadStatus === 'uploaded' || uploadStatus === 'processed')
            ) {
                return { kind: uploadStatus === 'uploaded' ? 'processing' : 'processed', privacy }
            }
            return { kind: 'unconfirmed' }
        },

        async transfer(
            options: RequestOptions & {
                sessionUrl: string
                byteSize: number
                offset: number
                chunk: Uint8Array<ArrayBuffer>
            }
        ): Promise<YouTubeUploadProgress> {
            const { byteSize, offset, chunk } = options
            const end = offset + chunk.byteLength
            if (
                !isUploadSize(byteSize) ||
                !Number.isSafeInteger(offset) ||
                offset < 0 ||
                chunk.byteLength === 0 ||
                chunk.byteLength > youtubeUploadChunkBytes ||
                end > byteSize ||
                (end < byteSize && chunk.byteLength % chunkAlignment !== 0)
            ) {
                throw new RangeError('Invalid upload chunk')
            }
            const sessionUrl = validatedSessionUrl(options.sessionUrl)
            if (!sessionUrl) return { kind: 'unconfirmed' }
            const response = await send(sessionUrl, options, {
                method: 'PUT',
                headers: {
                    'Content-Type': 'video/mp4',
                    'Content-Length': String(chunk.byteLength),
                    'Content-Range': `bytes ${offset}-${end - 1}/${byteSize}`,
                },
                body: chunk,
            })
            return readProgress(response, byteSize, end, offset + 1)
        },
    }
}
