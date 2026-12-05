import type { XFetcher } from './contract'

interface SearchPost {
    id: string
    text: string
    author_id?: string
    created_at?: string
    referenced_tweets?: { type: string; id: string }[]
}

export async function searchXReplies(
    rootId: string,
    accessToken: string,
    fetcher: XFetcher = fetch
) {
    const url = new URL('https://api.x.com/2/tweets/search/recent')
    url.search = new URLSearchParams({
        query: `conversation_id:${rootId} is:reply`,
        max_results: '100',
        'tweet.fields': 'author_id,created_at,referenced_tweets',
        expansions: 'author_id',
    }).toString()
    const response = await fetcher(url, {
        headers: { authorization: `Bearer ${accessToken}` },
        redirect: 'error',
        signal: AbortSignal.timeout(10_000),
    })
    if (!response.ok) return { status: response.status } as const
    const body = (await response.json()) as {
        data?: SearchPost[]
        meta?: { result_count?: number; next_token?: string }
        includes?: { users?: { id: string; username: string }[] }
    }
    if (!Array.isArray(body.data) && body.meta?.result_count !== 0) return { status: 502 } as const
    const usernames = new Map(body.includes?.users?.map(user => [user.id, user.username]))
    return {
        truncated: typeof body.meta?.next_token === 'string',
        posts: (body.data ?? []).slice(0, 100).flatMap(post => {
            if (
                typeof post?.id !== 'string' ||
                !/^\d{1,19}$/.test(post.id) ||
                typeof post.text !== 'string'
            )
                return []
            const parent = post.referenced_tweets?.find(
                reference => reference.type === 'replied_to'
            )
            if (!parent || !/^\d{1,19}$/.test(parent.id)) return []
            return [
                {
                    id: post.id,
                    parentId: parent.id,
                    authorId: post.author_id ?? null,
                    username: usernames.get(post.author_id ?? '') ?? null,
                    text: post.text,
                    createdAt: Date.parse(post.created_at ?? ''),
                },
            ]
        }),
    } as const
}
