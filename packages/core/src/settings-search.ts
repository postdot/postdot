/**
 * How a search matches the name and the synonyms of a page or a setting, in Studio and in the
 * phone app. Each keeps its own list, since each has its own places.
 */

/** Case- and accent-insensitive, so a query typed without accents finds accented words. */
export function foldSearchText(text: string): string {
    return text
        .normalize('NFD')
        .replace(/\p{Diacritic}/gu, '')
        .toLocaleLowerCase()
}

export function searchWords(text: string): string[] {
    return foldSearchText(text)
        .split(/[^\p{L}\p{N}]+/u)
        .filter(word => word.length > 0)
}

/**
 * Ranks a candidate, lower is better, or returns null when a query word is missing.
 * Every query word must start a word of the title or the keywords; a title match
 * outranks a synonym match.
 */
export function rankSearchMatch(
    query: readonly string[],
    title: string,
    keywords: string
): number | null {
    const titleWords = searchWords(title)
    const keywordWords = searchWords(keywords)
    let score = 0
    for (const word of query) {
        if (titleWords.some(candidate => candidate.startsWith(word))) continue
        if (keywordWords.some(candidate => candidate.startsWith(word))) score += 2
        else return null
    }
    if (foldSearchText(title).startsWith(query.join(' '))) score -= 1
    return score
}
