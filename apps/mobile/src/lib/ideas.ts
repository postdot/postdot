/** An idea as the list shows it. */
export interface IdeaCard {
    readonly id: string
    /** Its title, or its words when it has none. */
    readonly heading: string
    readonly text: string
    /** Null for an idea still on the phone. */
    readonly updatedAt: number | null
    readonly assignee: string | null
    readonly tags: readonly string[]
}

export interface ProjectIdea {
    readonly post: {
        readonly id: string
        readonly title: string | null
        readonly sourceContent: { readonly body?: { readonly text: string } }
        readonly updatedAt: number
        readonly assigneeUserId: string | null
    }
    readonly tagIds: readonly string[]
}

export function ideaCards(
    ideas: readonly ProjectIdea[],
    tags: readonly { readonly id: string; readonly name: string }[],
    members: readonly { readonly userId: string; readonly name: string }[]
): readonly IdeaCard[] {
    const tagNames = new Map(tags.map(({ id, name }) => [id, name]))
    const memberNames = new Map(members.map(({ userId, name }) => [userId, name]))
    return ideas.map(({ post, tagIds }) => {
        const text = post.sourceContent.body?.text.trim() ?? ''
        return {
            id: post.id,
            heading: post.title?.trim() || text,
            text,
            updatedAt: post.updatedAt,
            assignee:
                post.assigneeUserId === null
                    ? null
                    : (memberNames.get(post.assigneeUserId) ?? null),
            tags: tagIds.flatMap(id => tagNames.get(id) ?? []),
        }
    })
}
