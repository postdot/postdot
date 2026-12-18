/**
 * The project trash as the API prints it (post-trash routes): deleted posts
 * with who deleted them and when, when they are deleted permanently, and
 * their channels. Pure helpers the trash screen renders from; shapes mirror
 * the trashed-post schema field for field.
 */

import type { ProjectPostPolicy, TrashedPost } from '@postdot/client'

export type { ProjectPostPolicy, TrashedPost }

/** The row headline: the post title, else its opening words, else Untitled. */
export function trashedPostTitle(post: TrashedPost, untitledLabel: string): string {
    const title = post.title?.trim() ?? ''
    if (title.length > 0) return title
    const excerpt = post.sourceExcerpt?.trim() ?? ''
    return excerpt.length > 0 ? excerpt : untitledLabel
}

/**
 * Whether the Restore action shows, mirroring Studio: deleting needs the
 * delete permission, and a post with a published channel additionally needs
 * the remove-published permission (the server enforces both either way).
 */
export function canRestoreTrashedPost(
    post: TrashedPost,
    permissions: ProjectPostPolicy['permissions']
): boolean {
    if (!permissions.canDeletePosts) return false
    const hasPublished = post.publications.some(item => item.state === 'published')
    return !hasPublished || permissions.canRemovePublishedPosts
}

/** Fill a `{name}` style catalog template, as the client-review line does. */
export function fillTrashTemplate(
    template: string,
    values: Readonly<Record<string, string>>
): string {
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name: string) =>
        Object.hasOwn(values, name) ? (values[name] ?? match) : match
    )
}
