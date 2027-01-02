/**
 * Keeps a sign with the word before it: French sets a space before ":", "?" or "»", and a line must
 * not start with one. The words themselves do not change, and other languages have no such space.
 */
export const withFixedSpaces = (text: string) =>
    text.replace(/ (?=[:;!?»%€])/gu, '\u00a0').replace(/« /gu, '«\u00a0')
