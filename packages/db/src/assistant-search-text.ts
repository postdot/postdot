import { looksLikeAssistantMemoryCredential } from '@postdot/core'

const wordPattern = /[\p{L}\p{N}\p{M}]+/gu

// Credentials never come from settings or tool data. Exclude recognizable credentials
// pasted into a message, including credentials subsequently repeated by the model.
const labeledCredential = new RegExp(
    String.raw`\b(?:api[_ -]?key|password|access[_ -]?token|refresh[_ -]?token|` +
        String.raw`client[_ -]?secret)[\s"']{0,8}[:=]\s*["']?[^\s"']+`,
    'i'
)

/** Whether a message may never be indexed, because it carries a recognizable credential. */
export function containsSearchCredential(text: string): boolean {
    return (
        looksLikeAssistantMemoryCredential(text) ||
        labeledCredential.test(text) ||
        /\b(?:Bearer|Basic)\s+[\w.+/~=-]{8,}/i.test(text) ||
        /https?:\/\/[^\s/@:]+:[^\s/@]+@/i.test(text)
    )
}

/** Case and accent folding, applied identically to indexed text and to a query. */
export function foldSearchText(text: string): string {
    return text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replaceAll('ß', 'ss')
}

export function searchTextTerms(text: string): string[] {
    return foldSearchText(text).match(wordPattern) ?? []
}

/** A short excerpt around the first matching word, never the whole message. */
export function searchExcerpt(text: string, terms: readonly string[]): string {
    const last = terms.at(-1)
    let start = 0
    for (const word of text.matchAll(wordPattern)) {
        const folded = foldSearchText(word[0])
        if ((last !== undefined && folded.startsWith(last)) || terms.includes(folded)) {
            start = Math.max(0, word.index - 48)
            break
        }
    }
    const end = Math.min(text.length, start + 180)
    return (start > 0 ? '…' : '') + text.slice(start, end).trim() + (end < text.length ? '…' : '')
}

/**
 * The one text-to-index decision both search stores share. Returns the folded term list and the
 * stored body, or null for text that must never be indexed.
 */
export function searchableText(text: string): { body: string; terms: string } | null {
    if (containsSearchCredential(text)) return null
    const terms = searchTextTerms(text).join(' ')
    return terms === '' ? null : { body: text.replaceAll('\0', ' '), terms }
}

/** The one query-to-match decision both search stores share. */
export function searchMatchQuery(query: string, postgres: boolean) {
    const terms = searchTextTerms(query)
    return {
        terms,
        like: `%${query.trim().replace(/[!%_]/g, '!$&')}%`,
        fts: terms
            .map((term, index) => {
                const prefix = index === terms.length - 1
                return postgres ? `${term}${prefix ? ':*' : ''}` : `"${term}"${prefix ? '*' : ''}`
            })
            .join(postgres ? ' & ' : ' AND '),
    }
}
