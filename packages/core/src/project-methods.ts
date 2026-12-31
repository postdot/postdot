import { postWords } from './post-versions'

/**
 * Methods: ways of going about a post that a project keeps (ADR-122). Text only, no right. Ours,
 * those drawn from accounts and those made from the project's own posts are the same object.
 */

/** The methods Postdot comes with, in the order they are shown. */
export const libraryMethodKeys = [
    'developers',
    'neighborhood_shop',
    'new_version',
    'when_it_breaks',
    'in_public',
    'plain_spoken',
] as const
export type LibraryMethodKey = (typeof libraryMethodKeys)[number]

/** In use at once in a project: a writer follows a few ways, not ten. */
export const projectMethodsMax = 4
export const methodNameMax = 60
export const methodServesMax = 200
export const methodLineMax = 240
export const methodLinesMin = 2
export const methodLinesMax = 8

export type ProjectMethodOrigin =
    /** Written by Postdot. */
    | 'postdot'
    /** Drawn from what other accounts publish. */
    | 'accounts'
    /** Drawn from what worked for the project itself. */
    | 'project'
    /** Written or dictated by a person. */
    | 'person'
export type ProjectMethodState = 'waiting' | 'kept' | 'refused' | 'removed'

export const readingNetworks = [
    /** An account of a social network that anybody may read. */
    'account',
    'site',
    'repository',
    /** Posts the person pasted. */
    'pasted',
    /** A channel of the project itself. */
    'project',
] as const
export type ReadingNetwork = (typeof readingNetworks)[number]
export type ReadingKind = 'video' | 'image' | 'link' | 'quote' | 'text'

/** Counted by the server on the posts it read, never by a model. */
export interface ReadingFigures {
    readonly posts: number
    readonly from: number | null
    readonly to: number | null
    /** Posts for each week between the first and the last. */
    readonly perWeek: number | null
    /** Since when nothing came, once that is long; null while the account is active. */
    readonly silentSince: number | null
    /** What average counts; null when the place shows no reaction. */
    readonly measure: 'likes' | null
    /** What the posts show; average is null for too few posts of a kind. */
    readonly kinds: {
        readonly kind: ReadingKind
        readonly posts: number
        readonly average: number | null
    }[]
}

/** A post that shows something, named and linked, never copied at length. */
export interface MethodMoment {
    readonly shows: string
    readonly excerpt: string
    readonly url: string | null
    readonly at: number | null
}

/** One account: how it goes about it, in plain words, then what was counted. */
export interface MethodPortrait {
    readonly id: string
    readonly name: string
    readonly network: ReadingNetwork
    /** The name of the social network or the service; null when it has none. */
    readonly place: string | null
    readonly url: string | null
    readonly readAt: number
    readonly figures: ReadingFigures
    readonly does: string
    readonly sounds: string
    readonly never: string
    readonly moments: MethodMoment[]
    /** What so little does not allow to say; empty when there is enough. */
    readonly unsure: string
}

/** The same post, written by two requests that know nothing of each other. */
export interface MethodTrial {
    readonly without: string
    readonly with: string
    /** The versions these two texts are, to go on with the one they choose. */
    readonly versionsId: string | null
}

export interface ProjectMethod {
    readonly id: string
    readonly projectId: string
    readonly projectName: string
    /** One of ours; null for the others. */
    readonly key: LibraryMethodKey | null
    readonly origin: ProjectMethodOrigin
    readonly name: string
    /** When it serves, for whoever writes. */
    readonly serves: string
    readonly lines: string[]
    readonly state: ProjectMethodState
    readonly portraits: MethodPortrait[]
    readonly trial: MethodTrial | null
    readonly canDecide: boolean
    readonly revision: number
    readonly createdAt: number
}

/** One of ours, in the language of the reader. */
export interface LibraryMethod {
    readonly key: LibraryMethodKey
    readonly name: string
    /** A post written with it. */
    readonly example: string
    readonly lines: string[]
    /** The method of the project it became, while it is in use. */
    readonly methodId: string | null
}

const copiedWords = 8
const copiedLetters = 16

/**
 * The first passage of a text that is word for word in one of the others; null when it says things
 * its own way. Compared without a model, so it costs nothing.
 */
export function copiedPassage(text: string, others: readonly string[]): string | null {
    const read = (value: string) => {
        const list = postWords(value)
        // Written without spaces, the letters are compared.
        const letters = list.join('').length / Math.max(1, list.length) > 12
        return { list: letters ? [...list.join('')] : list, letters }
    }
    const mine = read(text)
    const length = mine.letters ? copiedLetters : copiedWords
    const glue = mine.letters ? '' : ' '
    if (mine.list.length < length) return null
    const theirs = new Set<string>()
    for (const other of others) {
        const { list, letters } = read(other)
        if (letters !== mine.letters) continue
        for (let at = 0; at + length <= list.length; at += 1)
            theirs.add(list.slice(at, at + length).join(glue))
    }
    for (let at = 0; at + length <= mine.list.length; at += 1) {
        if (!theirs.has(mine.list.slice(at, at + length).join(glue))) continue
        let end = at + length
        while (
            end < mine.list.length &&
            theirs.has(mine.list.slice(end - length + 1, end + 1).join(glue))
        )
            end += 1
        return mine.list.slice(at, end).join(glue)
    }
    return null
}
