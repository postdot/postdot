import { searchXReplies } from '@postdot/x'

import {
    commentReadFailure,
    connectedCommentsReader,
    unavailableComments,
} from '../connected-comments-reader'
import { xMeteredReadsEnabled } from './read-access'
import { prepareXAccessToken } from './removal'

export const xCommentsReader = connectedCommentsReader({
    id: 'x',
    validRoot: id => /^\d{1,19}$/.test(id),
    async access(context, connection) {
        if (
            !(await xMeteredReadsEnabled(
                context.publisher!,
                context.projectId,
                connection.credentialId
            ))
        )
            return 'application_disabled'
        return connection.scopes.includes('tweet.read') ? 'ok' : 'reconnect_required'
    },
    async read(context, connection, at) {
        const root = context.externalId
        try {
            const token = await prepareXAccessToken({
                publisher: context.publisher!,
                projectId: context.projectId,
                credentialId: connection.credentialId,
                forceRefresh: false,
                now: at,
                signal: AbortSignal.timeout(10_000),
            })
            if (token.kind === 'failed') return unavailableComments(root, at, 'not_authorized')
            const result = await searchXReplies(root, token.accessToken)
            if ('status' in result && result.status !== undefined)
                return unavailableComments(root, at, commentReadFailure(result.status))
            const posts = result.posts
            const byId = new Map(posts.map(post => [post.id, post]))
            return {
                fetchedAt: at,
                rootUri: root,
                availability: 'available',
                // Recent Search covers seven days; Studio explains that window separately.
                truncated: result.truncated,
                comments: posts
                    .filter(post => post.id !== root)
                    .map(post => {
                        let parent = post.parentId
                        let depth = 0
                        while (parent !== root && depth < 6) {
                            const next = byId.get(parent)
                            if (!next) break
                            parent = next.parentId
                            depth += 1
                        }
                        return {
                            id: post.id,
                            parentUri: post.parentId,
                            depth,
                            availability: 'available',
                            authorDid: post.authorId,
                            authorHandle: post.username,
                            text: post.text,
                            createdAt:
                                Number.isFinite(post.createdAt) && post.createdAt >= 0
                                    ? post.createdAt
                                    : null,
                            externalUrl: `https://x.com/i/web/status/${post.id}`,
                        }
                    }),
            }
        } catch {
            return unavailableComments(root, at, 'temporarily_unavailable')
        }
    },
})
