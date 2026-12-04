import { readXMetrics, xAccountMetrics, xPostMetrics } from '@postdot/x'

import type { ProjectModuleOptions } from '../../modules/projects'
import { analyticsHttpFailure, createConnectedAnalytics } from '../connected-analytics'
import { xMeteredReadsEnabled } from './read-access'
import { prepareXAccessToken } from './removal'

export const createXAnalytics = (options: ProjectModuleOptions) =>
    createConnectedAnalytics(options, {
        id: 'x',
        metrics: ({ publication }) => (publication ? xPostMetrics : xAccountMetrics),
        async read({ publisher, projectId, connection, postId, publishedAt, at }) {
            if (!(await xMeteredReadsEnabled(publisher, projectId, connection.credentialId)))
                return 'disabled'
            if (!connection.scopes.includes(postId ? 'tweet.read' : 'users.read'))
                return 'not_authorized'
            const token = await prepareXAccessToken({
                projectId,
                credentialId: connection.credentialId,
                publisher,
                now: at,
                signal: AbortSignal.timeout(10_000),
                forceRefresh: false,
            })
            if (token.kind === 'failed') return 'not_authorized'
            const result = await readXMetrics({
                id: postId ?? connection.externalAccountId,
                post: postId !== undefined,
                privateMetrics:
                    publishedAt !== null &&
                    publishedAt <= at &&
                    at - publishedAt < 30 * 24 * 60 * 60 * 1000,
                token: token.accessToken,
            })
            return result.metrics ?? analyticsHttpFailure(result.status)
        },
    })
