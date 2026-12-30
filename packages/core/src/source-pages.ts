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
const wordsOf = (text: string) =>
    new Set(
        text
            .normalize('NFKD')
            .replace(/\p{M}/gu, '')
            .toLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .filter(word => word.length > 2 || /\p{N}/u.test(word))
    )

/** The sentence of a passage that shares the most words with the answer. */
export function quoteFor(answer: string, passage: string): string {
    const said = wordsOf(answer)
    let best = ''
    let most = -1
    for (const part of passage.split(/(?<=[.!?。！？؟])\s+|\n+/u)) {
        const sentence = part.replace(/^…|…$/gu, '').trim()
        if (sentence === '') continue
        const shared = [...wordsOf(sentence)].filter(word => said.has(word)).length
        if (shared > most) {
            most = shared
            best = sentence
        }
    }
    return best.length <= quoteMax ? best : `${best.slice(0, quoteMax).replace(/\s+\S*$/u, '')}…`
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null

/** Pages in an answer of the server; anything that is not one is left out. */
export function readSourcePages(value: unknown): readonly SourcePage[] {
    return Array.isArray(value)
        ? value.filter(
              (page): page is SourcePage =>
                  isRecord(page) &&
                  ['id', 'projectId', 'sourceId', 'sourceName', 'kind', 'title', 'passage'].every(
                      key => typeof page[key] === 'string'
                  ) &&
                  (page.address === null || typeof page.address === 'string')
          )
        : []
}
