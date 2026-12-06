import type { AssistantSearchStore } from '@postdot/db'
import { Type } from 'typebox'

import { errorResponse } from '../projects/models'
import type { AuthenticatedElysia } from '../projects/types'

const nullableText = Type.Union([Type.String(), Type.Null()])

export function registerAssistantSearchRoutes<const Routes extends Record<string, unknown>>(
    app: AuthenticatedElysia<Routes>,
    store?: AssistantSearchStore
) {
    return app.get(
        '/api/assistant/search',
        {
            auth: true,
            query: Type.Object({ q: Type.String({ minLength: 1, maxLength: 200 }) }),
            response: {
                200: Type.Object({
                    conversations: Type.Array(
                        Type.Object({
                            id: Type.String(),
                            title: Type.String(),
                            messageId: nullableText,
                            snippet: nullableText,
                        })
                    ),
                }),
                401: errorResponse,
                403: errorResponse,
                503: errorResponse,
            },
            detail: {
                operationId: 'searchAssistantConversations',
                summary: "Search the caller's Assistant conversations",
                description:
                    'Search titles and message text. Title matches come first. ' +
                    'A message match includes its ID and a short excerpt. ' +
                    'Requires a session or an API key with conversation:read and all projects.',
                tags: ['Assistant'],
            },
        },
        async ({ user, query, status, set }) => {
            set.headers['cache-control'] = 'no-store'
            if (store === undefined)
                return status(503, {
                    error: { code: 'unavailable', message: 'Assistant search is unavailable' },
                })
            return { conversations: await store.search(user.id, query.q) }
        }
    )
}
