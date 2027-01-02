import type { ProjectSourceKind } from './project-sources'

/** A page of a project source that a conversation read, as the person may see it. */
export interface SourcePage {
    readonly id: string
    readonly projectId: string
    readonly sourceId: string
    readonly sourceName: string
    readonly kind: ProjectSourceKind
    readonly title: string
    /** Null for what has no address of its own: a note, a file. */
    readonly address: string | null
    /** The words that were read; empty when the page changed since. */
    readonly passage: string
    /** It was opened, and not only found by a search. */
    readonly opened: boolean
    /** Read through a connection, or a library file: its copy opens inside Postdot. */
    readonly private?: boolean
    /** Character offset of the read passage in the document, while it is unchanged. */
    readonly offset?: number
    /** Length of the read passage in the document. */
    readonly length?: number
}

/** The most pages named under one answer. */
export const sourcePagesMax = 6

/**
 * The pages an answer stands on. A search brings back more passages than an answer uses: what was
 * opened or named in the answer counts, and the first ones found when nothing says more.
 */
export function pagesOfAnswer(text: string, read: readonly SourcePage[]): readonly SourcePage[] {
    const pages = new Map<string, SourcePage>()
    for (const page of read) {
        const known = pages.get(page.id)
        pages.set(page.id, {
            ...page,
            opened: page.opened || known?.opened === true,
            // Every passage read there may hold the words the answer stands on.
            passage: [known?.passage ?? '', page.passage].filter(Boolean).join('\n'),
        })
    }
    const all = [...pages.values()]
    const used = all.filter(
        page =>
            page.opened ||
            (page.address !== null && text.includes(page.address)) ||
            (page.title.length > 5 && text.includes(page.title))
    )
    return (used.length > 0 ? used : all.slice(0, 2))
        .slice(0, sourcePagesMax)
        .map(page => ({ ...page, passage: quoteFor(text, page.passage) }))
}

const quoteMax = 220
const shortest = 30
/** Thai, Chinese and Japanese put no space between words: there, two signs side by side count. */
const packed = /[\u0e00-\u0e7f\u3040-\u30ff\u3400-\u9fff]/u
const pairsOf = (word: string) =>
    [...word].slice(1).map((sign, index) => `${[...word][index]}${sign}`)
const wordsOf = (text: string) =>
    new Set(
        text
            .normalize('NFKD')
            .replace(/\p{M}/gu, '')
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .flatMap(word =>
                packed.test(word)
                    ? pairsOf(word)
                    : word.length > 3 || /\p{N}/u.test(word)
                      ? [word]
                      : []
            )
    )

/**
 * The sentence of a passage that the answer stands on: the one that shares its rarest words. A word
 * that comes back all along the page says nothing, and a sentence that shares less than two telling
 * words is not shown.
 */
export function quoteFor(answer: string, passage: string): string {
    // The address of a page is not what is said of it.
    const said = wordsOf(answer.replace(/https?:\/\/\S+/gu, ''))
    const sentences = passage
        .split(/(?<=[.!?؟])\s+|(?<=[。！？])\s*|\n+/u)
        .map(part => part.replace(/^…|…$/gu, '').trim())
        .filter(part => part !== '')
        .map(text => ({ text, words: wordsOf(text) }))
    const held = new Map<string, number>()
    for (const { words } of sentences)
        for (const word of words) held.set(word, (held.get(word) ?? 0) + 1)
    const common = Math.ceil(sentences.length / 4)
    let best = ''
    let most = 0
    // A setting or a heading says little by itself.
    const whole = sentences.filter(({ text }) => text.length >= shortest)
    for (const { text, words } of whole.length > 0 ? whole : sentences) {
        const telling = [...words].filter(word => said.has(word) && held.get(word)! <= common)
        const weight = telling.reduce((sum, word) => sum + 1 / held.get(word)!, 0)
        if (telling.length > 1 && weight > most) {
            most = weight
            best = text
        }
    }
    return best.length <= quoteMax ? best : `${best.slice(0, quoteMax).replace(/\s+\S*$/u, '')}…`
}

/** A source whose copy is private, or kept here: it is read inside Postdot. */
export const readInPostdot = (page: SourcePage): boolean =>
    page.private === true || page.kind === 'file' || page.kind === 'note'

/** The private page a link of an answer leads to: its parts share one address. */
export function pageOfLink(
    pages: readonly SourcePage[] | undefined,
    href: string | undefined
): SourcePage | undefined {
    const whole = (address: string) => address.split('#')[0]
    if (href === undefined) return undefined
    const same = (pages ?? []).filter(
        page => readInPostdot(page) && page.address !== null && whole(page.address) === whole(href)
    )
    return same.find(page => page.address === href) ?? same[0]
}
