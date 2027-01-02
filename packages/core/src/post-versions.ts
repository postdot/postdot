import type { AssistantBlock } from './assistant-block'
import type { ProjectGuideline, ProjectGuidelineOrigin } from './project-guidelines'

/**
 * Versions of one post to choose from, and what a project keeps of how it speaks (ADR-121). Studio,
 * the phone, the bots and the Assistant read the same record.
 */

export const postVersionsMin = 2
export const postVersionsMax = 4
/** Choices of the same way, on different posts, before a sentence is proposed. */
export const voiceChoicesNeeded = 3

export type PostVersionsState =
    /** Nothing was taken. */
    | 'open'
    /** They said that none suits, or refused the one they had taken. */
    | 'left'
    /** One is a draft of the project. */
    | 'taken'
    /** It has a date. The others may still take its place. */
    | 'planned'
    /** It went out, or is on its way: only reading is left. */
    | 'published'

export interface PostVersionChannel {
    readonly id: string
    readonly name: string
    readonly profileId: string
    readonly imageUrl: string | null
    /** When it would go out. */
    readonly scheduledAt: number
    /** The publication, once a version was taken. */
    readonly publicationId: string | null
}

export interface PostVersion {
    readonly name: string
    /** The text for each channel, by channel id. */
    readonly texts: Record<string, string>
}

export interface PostVersions {
    readonly id: string
    readonly projectId: string
    readonly projectName: string
    readonly timeZone: string
    /** What the post is about, in a few words. */
    readonly subject: string
    readonly channels: PostVersionChannel[]
    readonly media: string[]
    readonly versions: PostVersion[]
    /** The position of the taken one, from 0. */
    readonly chosen: number | null
    readonly edited?: boolean
    readonly state: PostVersionsState
    readonly postId: string | null
    /** The method these show without and with (ADR-122); null for plain versions. */
    readonly methodId?: string | null
    readonly revision: number
    readonly createdAt: number
}

/** The two texts of a method, named by what they are and not by whoever wrote them. */
export const namedVersions = (
    set: PostVersions,
    names: { readonly without: string; readonly with: string }
): PostVersions =>
    set.methodId == null
        ? set
        : {
              ...set,
              versions: set.versions.map((version, index) =>
                  index > 1
                      ? version
                      : { ...version, name: index === 0 ? names.without : names.with }
              ),
          }

/** Something a project may keep of how it speaks. */
export interface VoiceNote {
    readonly id: string
    readonly projectId: string
    readonly projectName: string
    readonly kind: 'way' | 'language'
    readonly statement: string
    readonly state: 'waiting' | 'kept' | 'refused'
    readonly origins: ProjectGuidelineOrigin[]
    readonly guidelineId: ProjectGuideline['id'] | null
    /** Whether the person who reads may decide: the same people as on the page of the guidelines. */
    readonly canDecide: boolean
}

/** The words of a text, whatever the accents, case and punctuation. */
export const postWords = (text: string) =>
    text
        .normalize('NFKD')
        .replace(/\p{M}/gu, '')
        .toLowerCase()
        .match(/[\p{L}\p{N}]+/gu) ?? []

/** Languages written without spaces give few words: their letters are compared instead. */
const unspaced = (list: readonly string[]) => list.join('').length / Math.max(1, list.length) > 12

/** Pairs of neighbors: two texts share their facts, not the way they are put. */
function pairs(text: string): ReadonlySet<string> {
    const list = postWords(text)
    const units = unspaced(list) ? [...list.join('')] : list
    return new Set(units.slice(1).map((word, index) => `${units[index]} ${word}`))
}

/** What a text tells, whatever the order: its longer words by their beginning, and its numbers. */
function told(text: string): ReadonlySet<string> {
    const list = postWords(text)
    return unspaced(list)
        ? pairs(text)
        : new Set(
              list
                  .filter(word => word.length >= 4 || /\p{N}/u.test(word))
                  .map(word => word.slice(0, 5))
          )
}

/** How much of the longer text the other one tells, from 0 to 1; null for too few words. */
function tellsTheSame(left: string, right: string): number | null {
    const [a, b] = [told(left), told(right)]
    const most = Math.max(a.size, b.size)
    return most < 6 ? null : [...a].filter(word => b.has(word)).length / most
}

/** How much two texts are the same one, from 0 to 1: their facts alone never reach a half. */
export function postTextLikeness(left: string, right: string): number {
    const [a, b] = [pairs(left), pairs(right)]
    if (a.size === 0 || b.size === 0)
        return postWords(left).join(' ') === postWords(right).join(' ') ? 1 : 0
    let shared = 0
    for (const pair of a) if (b.has(pair)) shared += 1
    // The same text with one sentence more is the same text; a short one shares its facts.
    return shared >= 0.9 * Math.min(a.size, b.size) ? 1 : shared / Math.max(a.size, b.size)
}

const opening = (text: string) => {
    const first = postWords(text).slice(0, 5)
    return first.length < 5 ? null : first.join(' ')
}

/**
 * Whether a reader would say that these are the same post. Asked `strictly`, most of the same facts
 * in another order are the same post too. Otherwise a version only has to add something: news that
 * needs a day, a place and a price takes much of a short post.
 */
export function samePostText(left: string, right: string, strictly = false): boolean {
    const same = tellsTheSame(left, right)
    if (!strictly) return same === null ? postTextLikeness(left, right) >= 0.5 : same >= 0.8
    const opens = opening(left) !== null && opening(left) === opening(right)
    return postTextLikeness(left, right) >= 0.5 || (same ?? 0) >= (opens ? 0.5 : 0.6)
}

/** The positions of those that repeat an earlier one. */
export function repeatedVersions(texts: readonly string[], strictly = false): readonly number[] {
    const distinct: number[] = []
    return texts.flatMap((text, index) => {
        if (distinct.some(other => samePostText(texts[other]!, text, strictly))) return [index]
        distinct.push(index)
        return []
    })
}

/** The name of a way, as it is compared: "Dead-pan" and "dead pan" are one. */
export const voiceWayKey = (name: string) => postWords(name).join(' ').slice(0, 80)

/** Whether somebody wrote these words, whatever the accents, case and punctuation. */
export function wroteWords(said: string, quoted: unknown): boolean {
    const wanted = typeof quoted === 'string' ? postWords(quoted).join(' ') : ''
    return wanted !== '' && ` ${postWords(said).join(' ')} `.includes(` ${wanted} `)
}

/** Where a block stands in its conversation. */
export interface BlockPlace {
    /** Changes when something was said or done: what is shown live is read again. */
    readonly moved: unknown
    /** They wrote after it. */
    readonly followed: boolean
    /** The same thing is shown again further down: here, it only stays reachable. */
    readonly again: boolean
}
export const nowhere: BlockPlace = { moved: null, followed: false, again: false }

/** Where each block stands, from what comes after it in the conversation. */
export function placesOf<Item>(
    items: readonly Item[],
    read: (item: Item) => { readonly block?: AssistantBlock | null; readonly theirs: boolean },
    moved: unknown
): {
    readonly of: (index: number) => BlockPlace
    /** The versions nobody wrote after. */
    readonly last: Extract<AssistantBlock, { kind: 'versions' }> | null
} {
    const list = items.map(read)
    const idOf = (block: AssistantBlock | null | undefined) =>
        block?.kind === 'versions'
            ? block.versionsId
            : block?.kind === 'voice-note'
              ? block.noteId
              : block?.kind === 'method'
                ? block.methodId
                : block?.kind === 'connect'
                  ? `connect:${block.projectId}:${block.what}:${block.about ?? ''}`
                  : null
    const spoke = list.map(item => item.theirs).lastIndexOf(true)
    const last = list
        .slice(spoke + 1)
        .filter(item => item.block?.kind === 'versions')
        .at(-1)
    return {
        of: index => ({
            moved,
            followed: index < spoke,
            again: list.some(
                (item, other) => other > index && idOf(item.block) === idOf(list[index]!.block)
            ),
        }),
        last: last?.block?.kind === 'versions' ? last.block : null,
    }
}
