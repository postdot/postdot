import { HASHNODE_API_URL } from '@postdot/hashnode'

import {
    historyDate,
    historyInvalid,
    historyJson,
    historyList,
    historyMessage,
    historyReconnect,
    historyRecord,
    historyText,
    historyToken,
    historyUrl,
    type HistoryReader,
} from '../history-contract'

const query = `query PastPosts($id: ObjectId!, $first: Int!, $after: String) {
  publication(id: $id) {
    posts(first: $first, after: $after) {
      pageInfo { hasNextPage endCursor }
      edges { node {
        id title subtitle url publishedAt content { markdown } coverImage { url }
        tags { slug }
      } }
    }
  }
}`

/** https://apidocs.hashnode.com: twenty posts are the most one page gives. */
export const hashnodeHistory: HistoryReader = {
    id: 'hashnode',
    pageSize: 20,
    provenance: 'hashnode.graphql.posts',
    async read(input) {
        const token = await historyToken(input)
        if (token === null) return historyReconnect
        const answer = await historyJson(input, HASHNODE_API_URL, {
            method: 'POST',
            headers: { 'content-type': 'application/json', authorization: token },
            body: JSON.stringify({
                query,
                variables: {
                    id: input.connection.externalAccountId,
                    first: input.limit,
                    after: input.cursor,
                },
            }),
        })
        if (answer.kind !== 'json') return answer
        const body = historyRecord(answer.body)
        // GraphQL refuses with a status of 200 and a code inside.
        const codes = historyList(body?.errors).map(error =>
            historyText(historyRecord(error.extensions)?.code)
        )
        if (codes.includes('UNAUTHENTICATED')) return historyReconnect
        if (codes.includes('FORBIDDEN')) return { kind: 'refused', problem: 'missing_permission' }
        const posts = historyRecord(historyRecord(historyRecord(body?.data)?.publication)?.posts)
        const pageInfo = historyRecord(posts?.pageInfo)
        if (posts === null || pageInfo === null) return historyInvalid
        const nodes = historyList(historyList(posts.edges).map(edge => edge.node))
        const next = historyText(pageInfo.endCursor)
        return {
            kind: 'page',
            messages: nodes.flatMap(node => {
                const externalId = historyText(node.id)
                const publishedAt = historyDate(node.publishedAt)
                if (externalId === '' || publishedAt === null) return []
                const cover = historyUrl(historyRecord(node.coverImage)?.url)
                const subtitle = historyText(node.subtitle)
                const tags = historyList(node.tags).map(tag => historyText(tag.slug))
                return [
                    historyMessage({
                        externalId,
                        externalUrl: historyUrl(node.url),
                        title: historyText(node.title),
                        text: historyText(historyRecord(node.content)?.markdown),
                        publishedAt,
                        pictures: cover === null ? [] : [{ url: cover, description: null }],
                        options: {
                            ...(subtitle === '' ? {} : { subtitle }),
                            ...(tags.length === 0 ? {} : { tags }),
                        },
                    }),
                ]
            }),
            cursor: pageInfo.hasNextPage === true && next !== '' ? next : null,
            read: nodes.length,
        }
    },
}
