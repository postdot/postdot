import type { SharedConversationScope } from './assistant'
import { studioKey, type StudioMessageKey } from './studio-messages'

export const scopeWords: Readonly<
    Record<
        SharedConversationScope['kind'],
        { readonly name: StudioMessageKey; readonly readers: StudioMessageKey }
    >
> = {
    private: {
        name: studioKey('shared_scope_private'),
        readers: studioKey('shared_visible_private'),
    },
    project: {
        name: studioKey('shared_scope_project'),
        readers: studioKey('shared_visible_project'),
    },
    channel: {
        name: studioKey('shared_scope_channel'),
        readers: studioKey('shared_visible_channel'),
    },
    cross_project: {
        name: studioKey('shared_scope_cross_project'),
        readers: studioKey('shared_visible_cross'),
    },
}

/** What the server takes for a scope, at the start of a conversation. */
export type SharedScopeBody =
    | { readonly projectId: string; readonly channelId?: string }
    | { readonly projectIds: readonly string[] }

export function scopeBody(
    scope: Exclude<SharedConversationScope, { kind: 'private' }>
): SharedScopeBody {
    if (scope.kind === 'cross_project') return { projectIds: scope.projectIds }
    return scope.kind === 'channel'
        ? { projectId: scope.projectId, channelId: scope.channelId }
        : { projectId: scope.projectId }
}

export function sameScope(left: SharedConversationScope, right: SharedConversationScope): boolean {
    const parts = (scope: SharedConversationScope) =>
        scope.kind === 'private'
            ? []
            : scope.kind === 'cross_project'
              ? [...scope.projectIds].sort()
              : scope.kind === 'channel'
                ? [scope.projectId, scope.channelId]
                : [scope.projectId]
    return left.kind === right.kind && parts(left).join() === parts(right).join()
}

interface Named {
    readonly id: string
    readonly name: string
}

/** Who reads a conversation, by name when the phone knows it. */
export function scopeName(
    scope: SharedConversationScope,
    projects: readonly Named[],
    channels: readonly Named[],
    say: (key: StudioMessageKey, values?: { readonly count: number }) => string
): string {
    const named =
        scope.kind === 'project'
            ? projects.find(({ id }) => id === scope.projectId)
            : scope.kind === 'channel'
              ? channels.find(({ id }) => id === scope.channelId)
              : undefined
    if (scope.kind === 'cross_project')
        return say(studioKey('shared_pill_project_count'), { count: scope.projectIds.length })
    return named?.name ?? say(scopeWords[scope.kind].name)
}
