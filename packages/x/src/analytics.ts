import type { XFetcher } from './contract'

export const xPostMetrics = [
    'impression_count',
    'like_count',
    'reply_count',
    'retweet_count',
    'quote_count',
    'bookmark_count',
    'url_link_clicks',
    'user_profile_clicks',
    'organic_impression_count',
] as const
export const xAccountMetrics = [
    'followers_count',
    'following_count',
    'tweet_count',
    'listed_count',
] as const

export async function readXMetrics(
    input: {
        id: string
        post: boolean
        privateMetrics: boolean
        token: string
    },
    fetcher: XFetcher = fetch
) {
    if (!/^\d{1,19}$/.test(input.id)) return { status: 404 } as const
    const field = input.post ? 'tweet.fields' : 'user.fields'
    const fields =
        input.post && input.privateMetrics
            ? 'public_metrics,non_public_metrics,organic_metrics'
            : 'public_metrics'
    const response = await fetcher(
        `https://api.x.com/2/${input.post ? 'tweets' : 'users'}/${input.id}?${field}=${fields}`,
        {
            headers: { authorization: `Bearer ${input.token}` },
            redirect: 'error',
            signal: AbortSignal.timeout(10_000),
        }
    )
    if (!response.ok) return { status: response.status } as const
    const { data } = (await response.json()) as {
        data?: {
            id?: string
            public_metrics?: Record<string, unknown>
            non_public_metrics?: Record<string, unknown>
            organic_metrics?: Record<string, unknown>
        }
    }
    if (data?.id !== input.id) return { status: 502 } as const
    return {
        metrics: {
            ...data.public_metrics,
            url_link_clicks: data.non_public_metrics?.url_link_clicks,
            user_profile_clicks: data.non_public_metrics?.user_profile_clicks,
            organic_impression_count: data.organic_metrics?.impression_count,
        },
    } as const
}
