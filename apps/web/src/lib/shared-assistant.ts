import { client, unwrap } from '@/lib/api-transport'
import { lazyClient } from '@/lib/lazy-client'

type SharedAssistantApi = typeof client.api.assistant.shared

export const sharedAssistant: SharedAssistantApi = lazyClient(() => client.api.assistant.shared)
export const sharedAssistantKey = ['shared-assistant'] as const
export const sharedAssistantFeature = 'shared-assistant-conversations'

export async function listSharedConversations(signal: AbortSignal) {
    return unwrap(
        await sharedAssistant.conversations.get({ query: { archived: true }, fetch: { signal } })
    )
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
