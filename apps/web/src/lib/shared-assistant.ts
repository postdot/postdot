import { client, unwrap } from '@/lib/api-transport'
import { lazyClient } from '@/lib/lazy-client'

type SharedAssistantApi = typeof client.api.assistant.shared

export const sharedAssistant: SharedAssistantApi = lazyClient(() => client.api.assistant.shared)
export const sharedAssistantKey = ['shared-assistant'] as const
export const sharedAssistantFeature = 'shared-assistant-conversations'

const SHARED_CONVERSATIONS_MAX_PAGES = 20

export async function listSharedConversations(signal: AbortSignal) {
    type Page = Awaited<ReturnType<typeof sharedAssistant.conversations.get>>['data'] & {
        readonly nextCursor?: string | null
    }
    const first = unwrap(
        await sharedAssistant.conversations.get({ query: { archived: true }, fetch: { signal } })
    )
    const conversations = [...first.conversations]
    const seen = new Set(conversations.map(item => item.id))
    let cursor = (first as Page | null)?.nextCursor ?? null
    for (let page = 1; cursor !== null && page < SHARED_CONVERSATIONS_MAX_PAGES; page++) {
        const next = unwrap(
            await sharedAssistant.conversations.get({
                query: { archived: true, cursor },
                fetch: { signal },
            })
        )
        for (const item of next.conversations) {
            if (!seen.has(item.id)) {
                seen.add(item.id)
                conversations.push(item)
            }
        }
        cursor = (next as Page | null)?.nextCursor ?? null
    }
    return { conversations, nextCursor: cursor }
}

export async function searchSharedConversations(q: string, signal: AbortSignal) {
    return unwrap(await sharedAssistant.search.get({ query: { q }, fetch: { signal } }))
}

export function sharedConversationRoute(
    id: string
): ReturnType<SharedAssistantApi['conversations']> {
    return sharedAssistant.conversations({ conversationId: id })
}

export type SharedScope = Awaited<
    ReturnType<typeof listSharedConversations>
>['conversations'][number]['scope']

export function scopeProjects(scope: SharedScope): readonly string[] {
    if (scope.kind === 'private') return []
    if (scope.kind === 'cross_project') return scope.projectIds
    return [scope.projectId]
}

export function scopeBody(scope: SharedScope) {
    switch (scope.kind) {
        case 'private':
            return { private: true }
        case 'project':
            return { projectId: scope.projectId }
        case 'channel':
            return { projectId: scope.projectId, channelId: scope.channelId }
        case 'cross_project':
            return { projectIds: scope.projectIds }
    }
}
