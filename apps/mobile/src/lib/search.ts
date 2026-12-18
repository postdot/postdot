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

/** The server refuses a shorter query, so the screen waits for two characters. */
export function searchQueryReady(query: string): boolean {
    return query.trim().length >= 2
}

/** The small kind word over one result, reusing the catalog's own labels. */
export function searchKindLabelKey(result: SearchResultItem): MessageKey {
    switch (result.kind) {
        case 'post':
            return 'search_kind_post'
        case 'channel':
            return 'search_kind_channel'
        case 'project':
            return 'project_label'
        case 'media':
            return 'media_label'
        case 'publication':
            return 'inbox_publication'
    }
}

/** The project a result belongs to; a project result belongs to itself. */
export function searchResultProjectId(result: SearchResultItem): string {
    return result.kind === 'project' ? result.id : result.projectId
}

/**
 * The publication a post result opens: the first publication carrying that
 * post, in the order the queue lists them. Null when the loaded page holds
 * none, and the caller opens the Queue in that project instead.
 */
export function publicationForPost(
    publications: readonly { readonly id: string; readonly postId: string }[],
    postId: string
): string | null {
    return publications.find(publication => publication.postId === postId)?.id ?? null
}
