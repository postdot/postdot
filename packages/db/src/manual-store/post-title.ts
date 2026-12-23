import type { SourceContent } from '@postdot/core'

/**
 * The name a post keeps in lists once its shared content is saved. A post is created with
 * one title that serves both as its name and as the headline of its text, so a later change
 * of the headline renames the post. A name chosen apart from the headline, through the API,
 * is left alone, and so is the name of a post whose headline did not change.
 */
export function postTitleAfter(
    title: string | null,
    previous: SourceContent,
    next: SourceContent
): string | null {
    const before = previous.headline?.trim() || null
    const after = next.headline?.trim() || null
    if (before === after) return title
    const chosenApart = before !== null && title !== null && title.trim() !== before
    return chosenApart ? title : after
}
