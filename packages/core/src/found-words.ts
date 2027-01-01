import { foldSearchText } from './settings-search'

const foldedLetters = new Map<string, string>()
function fold(letter: string): string {
    let folded = foldedLetters.get(letter)
    if (folded === undefined) {
        folded = /\s/u.test(letter) ? ' ' : foldSearchText(letter)
        foldedLetters.set(letter, folded)
    }
    return folded
}

/** Where some words stand in a text, whatever their case, accents and spacing. */
export function foundSpans(text: string, words: string): readonly (readonly [number, number])[] {
    const wanted = foldSearchText(words).replace(/\s+/gu, ' ').trim()
    if (wanted === '') return []
    let folded = ''
    /** For each unit of the folded text, the letter it comes from. */
    const places: (readonly [start: number, end: number])[] = []
    let at = 0
    for (const letter of text) {
        const part = fold(letter)
        if (part !== ' ' || !folded.endsWith(' ')) {
            folded += part
            for (let unit = 0; unit < part.length; unit++) places.push([at, at + letter.length])
        }
        at += letter.length
    }
    const spans: (readonly [number, number])[] = []
    for (
        let found = folded.indexOf(wanted);
        found !== -1;
        found = folded.indexOf(wanted, found + wanted.length)
    )
        spans.push([places[found]![0], places[found + wanted.length - 1]![1]])
    return spans
}
