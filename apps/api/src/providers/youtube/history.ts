import {
    historyDate,
    historyInvalid,
    historyJson,
    historyList,
    historyMessage,
    historyReconnect,
    historyRecord,
    historyText,
    historyUrl,
    type HistoryFailure,
    type HistoryReader,
    type HistoryRequest,
} from '../history-contract'
import { resolveYouTubeAccessToken } from './credential-access'

const api = 'https://www.googleapis.com/youtube/v3'

async function ask(
    input: HistoryRequest,
    token: string,
    path: string,
    query: Record<string, string>
): Promise<Record<string, unknown> | HistoryFailure> {
    const url = new URL(`${api}/${path}`)
    for (const [name, value] of Object.entries(query)) url.searchParams.set(name, value)
    const answer = await historyJson(input, url, { headers: { authorization: `Bearer ${token}` } })
    if (answer.kind === 'json') return historyRecord(answer.body) ?? historyInvalid
    const reasons = historyList(historyRecord(historyRecord(answer.body)?.error)?.errors).map(
        error => error.reason
    )
    // The quota of a day starts again at midnight in California; a few hours are asked again.
    if (reasons.some(reason => reason === 'quotaExceeded' || reason === 'rateLimitExceeded'))
        return { kind: 'pause', until: input.now() + 3 * 60 * 60_000 }
    return reasons.includes('invalidPageToken') ? { kind: 'cursor_lost' } : answer
}
const failed = (value: Record<string, unknown> | HistoryFailure): value is HistoryFailure =>
    typeof value.kind === 'string' &&
    ['refused', 'pause', 'again', 'cursor_lost'].includes(value.kind)

/**
 * The uploads of the channel, then what each video says and who can watch it:
 * https://developers.google.com/youtube/v3/guides/implementation/videos
 */
export const youtubeHistory: HistoryReader = {
    id: 'youtube',
    pageSize: 50,
    provenance: 'youtube.data.videos',
    async read(input) {
        const { connection, projectId, publisher } = input
        const credential = await publisher.credentialStore.getPublisherCredential(
            projectId,
            connection.credentialId
        )
        const application = await publisher.resolveYouTubeApplication(
            credential?.providerApplicationId ?? null
        )
        if (!application) return historyReconnect
        const access = await resolveYouTubeAccessToken({
            projectId,
            credentialId: connection.credentialId,
            expectedChannelId: connection.externalAccountId,
            application,
            fetcher: input.fetcher as typeof fetch,
            withPublisherCredentialRefresh:
                publisher.credentialStore.withPublisherCredentialRefresh.bind(
                    publisher.credentialStore
                ),
            signal: input.signal,
        })
        if (access.kind === 'reconnect') return historyReconnect
        if (access.kind === 'retry') return { kind: 'again', problem: 'unavailable' }
        const token = access.accessToken

        const channels = await ask(input, token, 'channels', {
            part: 'contentDetails',
            id: connection.externalAccountId,
        })
        if (failed(channels)) return channels
        const lists = historyRecord(
            historyRecord(historyList(channels.items)[0]?.contentDetails)?.relatedPlaylists
        )
        const uploads = historyText(lists?.uploads)
        if (uploads === '') return historyInvalid
        const listed = await ask(input, token, 'playlistItems', {
            part: 'contentDetails',
            playlistId: uploads,
            maxResults: String(input.limit),
            ...(input.cursor === null ? {} : { pageToken: input.cursor }),
        })
        if (failed(listed)) return listed
        const ids = historyList(listed.items)
            .map(item => historyText(historyRecord(item.contentDetails)?.videoId))
            .filter(id => id !== '')
        const videos =
            ids.length === 0
                ? { items: [] }
                : await ask(input, token, 'videos', { part: 'snippet,status', id: ids.join(',') })
        if (failed(videos)) return videos
        const next = historyText(listed.nextPageToken)
        return {
            kind: 'page',
            messages: historyList(videos.items).flatMap(video => {
                const externalId = historyText(video.id)
                const snippet = historyRecord(video.snippet)
                const status = historyRecord(video.status)
                const publishedAt = historyDate(snippet?.publishedAt)
                const privacy = historyText(status?.privacyStatus)
                // A video that waits for its hour is not published yet.
                if (
                    externalId === '' ||
                    publishedAt === null ||
                    historyText(status?.publishAt) !== ''
                )
                    return []
                const sizes = historyRecord(snippet?.thumbnails)
                const cover = ['maxres', 'standard', 'high', 'medium', 'default']
                    .map(size => historyUrl(historyRecord(sizes?.[size])?.url))
                    .find(url => url !== null)
                const category = historyText(snippet?.categoryId)
                return [
                    historyMessage({
                        externalId,
                        externalUrl: `https://www.youtube.com/watch?v=${externalId}`,
                        title: historyText(snippet?.title),
                        text: historyText(snippet?.description),
                        publishedAt,
                        visibility: privacy === 'public' ? 'public' : 'restricted',
                        pictures: cover ? [{ url: cover, description: null }] : [],
                        video: true,
                        options: {
                            ...(privacy === '' ? {} : { privacy }),
                            ...(category === '' ? {} : { categoryId: category }),
                            ...(typeof status?.madeForKids === 'boolean'
                                ? { madeForKids: status.madeForKids }
                                : {}),
                        },
                    }),
                ]
            }),
            cursor: next === '' ? null : next,
            read: ids.length,
        }
    },
}
