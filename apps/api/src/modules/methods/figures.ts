import type { ReadingFigures, ReadingKind } from '@postdot/core'
import type { ReadPost } from '@postdot/db'

/** What is counted of an account. Counted here on the posts that were read, never by a model. */

const day = 86_400_000
/** Nothing for so long: the account is silent there. */
const silence = 60 * day
/** Fewer posts of one kind are named, not compared. */
const comparable = 3
/** Below this, there is enough to hear how they speak, not to say what works. */
export const fewPosts = 20

const order: readonly ReadingKind[] = ['video', 'image', 'link', 'quote', 'text']
const mean = (values: readonly number[]) =>
    values.reduce((sum, value) => sum + value, 0) / values.length

export function figuresOf(posts: readonly ReadPost[], now: number): ReadingFigures {
    const dates = posts.flatMap(post => post.at ?? []).sort((a, b) => a - b)
    const from = dates[0] ?? null
    const to = dates.at(-1) ?? null
    const weeks = from === null || to === null ? 0 : (to - from) / (7 * day)
    const measured = posts.some(post => post.likes !== null)
    const kinds = order.flatMap(kind => {
        const group = posts.filter(post => post.kind === kind)
        const likes = group.flatMap(post => post.likes ?? [])
        return group.length === 0
            ? []
            : [
                  {
                      kind,
                      posts: group.length,
                      average: likes.length < comparable ? null : Math.round(mean(likes) * 10) / 10,
                  },
              ]
    })
    return {
        posts: posts.length,
        from,
        to,
        perWeek: weeks < 1 ? null : Math.round((posts.length / weeks) * 10) / 10,
        silentSince: to !== null && now - to > silence ? to : null,
        measure: measured ? 'likes' : null,
        // Where the place shows no reaction, or one kind of post, there is nothing to compare.
        kinds: measured ? kinds : kinds.map(kind => ({ ...kind, average: null })),
    }
}
