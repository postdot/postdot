import type { MessageKey } from './i18n'

/**
 * One row of the shared search endpoint (GET /api/search): content only,
 * never people. The shape mirrors the server response schema field for
 * field.
 */
export interface SearchResultItem {
    readonly kind: 'post' | 'channel' | 'project' | 'media' | 'publication'
    readonly id: string
    readonly projectId: string
    readonly projectName: string
    readonly title: string
    readonly description: string
    readonly contentType?: string | null
}

/** Somebody of a project or a workspace. The server lists them apart, to who may see them. */
export interface SearchPerson {
    readonly kind: 'person'
    readonly id: string
    readonly entry: 'member' | 'invitation'
    readonly scope: 'project' | 'workspace'
    readonly scopeId: string
    readonly scopeName: string
    readonly title: string
    readonly description: string
}

/** Studio's kinds, in its order. */
export const searchScopes = [
    'all',
    'settings',
    'post',
    'channel',
    'media',
    'project',
    'person',
] as const
export type SearchScope = (typeof searchScopes)[number]

/** The server refuses a shorter query, so the screen waits for two characters. */
export function searchQueryReady(query: string): boolean {
    return query.trim().length >= 2
}

/** The project a result belongs to; a project result belongs to itself. */
export function searchResultProjectId(result: SearchResultItem): string {
    return result.kind === 'project' ? result.id : result.projectId
}

/**
 * The publication a post result opens: the first publication carrying that
 * post, in the order the queue lists them. Null when the post has none,
 * and the caller opens the Queue in that project instead.
 */
export function publicationForPost(
    publications: readonly { readonly id: string; readonly postId: string }[],
    postId: string
): string | null {
    return publications.find(publication => publication.postId === postId)?.id ?? null
}

/** What the queue page knows about one publication the search cannot name: its post, state and channel. */
export interface SearchPublicationInfo {
    readonly postId: string
    readonly state: string
    readonly channelName: string
    readonly channelProfileId: string
}

export interface SearchPostChannel {
    readonly publicationId: string
    readonly channelName: string
    readonly channelProfileId: string
    readonly state: string
}

/**
 * One post in the results: the post row (when search returned one) merged
 * with every publication row of that post, so a post appears once with its
 * channel marks instead of once per channel.
 */
export interface SearchPostGroup {
    readonly key: string
    readonly postId: string | null
    readonly projectId: string
    readonly projectName: string
    readonly title: string
    readonly excerpt: string
    readonly channels: readonly SearchPostChannel[]
    readonly state: string | null
}

export interface GroupedSearchResults {
    readonly posts: readonly SearchPostGroup[]
    readonly channels: readonly SearchResultItem[]
    readonly media: readonly SearchResultItem[]
    readonly projects: readonly SearchResultItem[]
}

/**
 * The one state word a grouped post carries: a failure anywhere speaks
 * first, then an ambiguous delivery, else the first channel's state.
 */
export function summarizeGroupState(states: readonly string[]): string | null {
    if (states.includes('failed')) return 'failed'
    if (states.includes('ambiguous')) return 'ambiguous'
    return states.find(state => state.length > 0) ?? null
}

/** The catalog word for one publication state, as the sheet prints it. */
export function searchStateLabelKey(state: string): MessageKey {
    switch (state) {
        case 'planned':
            return 'state_planned'
        case 'scheduled':
            return 'state_scheduled'
        case 'ready':
            return 'state_ready'
        case 'publishing':
            return 'state_publishing'
        case 'published':
            return 'state_published'
        case 'failed':
            return 'state_failed'
        case 'ambiguous':
            return 'state_ambiguous'
        case 'cancelled':
            return 'state_cancelled'
        default:
            return 'state_draft'
    }
}

/**
 * Group raw results by post. Publication rows join their post through the
 * publication index (the search response does not name the post a
 * publication belongs to); a publication with no index entry stands alone. Channel,
 * media and project rows keep their own sections in server order.
 */
export function groupSearchResults(
    results: readonly SearchResultItem[],
    publicationIndex: ReadonlyMap<string, SearchPublicationInfo>
): GroupedSearchResults {
    const posts: SearchPostGroup[] = []
    const byKey = new Map<string, SearchPostGroup>()
    const channels: SearchResultItem[] = []
    const media: SearchResultItem[] = []
    const projects: SearchResultItem[] = []

    function groupFor(key: string, seed: SearchPostGroup): SearchPostGroup {
        const existing = byKey.get(key)
        if (existing !== undefined) return existing
        byKey.set(key, seed)
        posts.push(seed)
        return seed
    }

    for (const result of results) {
        if (result.kind === 'channel') {
            channels.push(result)
            continue
        }
        if (result.kind === 'media') {
            media.push(result)
            continue
        }
        if (result.kind === 'project') {
            projects.push(result)
            continue
        }
        if (result.kind === 'post') {
            const existing = byKey.get(`post:${result.id}`)
            if (existing !== undefined) {
                // The post row carries the excerpt the publication rows lack.
                const enriched: SearchPostGroup = {
                    ...existing,
                    title: result.title.length > 0 ? result.title : existing.title,
                    excerpt: result.description.length > 0 ? result.description : existing.excerpt,
                }
                byKey.set(existing.key, enriched)
                posts[posts.indexOf(existing)] = enriched
            } else {
                groupFor(`post:${result.id}`, {
                    key: `post:${result.id}`,
                    postId: result.id,
                    projectId: result.projectId,
                    projectName: result.projectName,
                    title: result.title,
                    excerpt: result.description,
                    channels: [],
                    state: null,
                })
            }
            continue
        }
        // publication
        const info = publicationIndex.get(result.id)
        const key = info !== undefined ? `post:${info.postId}` : `publication:${result.id}`
        const existing = byKey.get(key)
        const channel: SearchPostChannel = {
            publicationId: result.id,
            channelName: info?.channelName ?? result.description,
            channelProfileId: info?.channelProfileId ?? '',
            state: info?.state ?? '',
        }
        if (existing !== undefined) {
            const merged: SearchPostGroup = {
                ...existing,
                channels: [...existing.channels, channel],
                state: summarizeGroupState(
                    [...existing.channels, channel].map(entry => entry.state)
                ),
            }
            byKey.set(key, merged)
            posts[posts.indexOf(existing)] = merged
        } else {
            groupFor(key, {
                key,
                postId: info?.postId ?? null,
                projectId: result.projectId,
                projectName: result.projectName,
                title: result.title,
                excerpt: '',
                channels: [channel],
                state: summarizeGroupState([channel.state]),
            })
        }
    }

    // A post found by its text brings the channels it goes to, found or not.
    const complete = posts.map((group): SearchPostGroup => {
        if (group.postId === null) return group
        const known = new Set(group.channels.map(({ publicationId }) => publicationId))
        const all = [
            ...group.channels,
            ...[...publicationIndex]
                .filter(
                    ([id, { postId, state }]) =>
                        postId === group.postId && state !== 'cancelled' && !known.has(id)
                )
                .map(([publicationId, info]) => ({
                    publicationId,
                    channelName: info.channelName,
                    channelProfileId: info.channelProfileId,
                    state: info.state,
                })),
        ]
        return all.length === known.size
            ? group
            : { ...group, channels: all, state: summarizeGroupState(all.map(({ state }) => state)) }
    })
    return { posts: complete, channels, media, projects }
}
