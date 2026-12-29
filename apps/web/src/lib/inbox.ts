interface CommentIdentity {
    readonly publicationId: string
    readonly id: string
}

/**
 * A comment URI is unique on its platform, not across channels: two channels can
 * carry the same id, so every per-comment interaction keys on both.
 */
export function inboxCommentKey(comment: CommentIdentity) {
    return `${comment.publicationId}:${comment.id}`
}

export function mergeInboxPages<T extends CommentIdentity>(
    pages: readonly { readonly comments: readonly T[] }[]
): T[] {
    // New arrivals can shift the offset. Keep the first position and the latest copy.
    const comments = new Map<string, T>()
    for (const page of pages) {
        for (const comment of page.comments) comments.set(inboxCommentKey(comment), comment)
    }
    return [...comments.values()]
}
