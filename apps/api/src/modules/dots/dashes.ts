// cspell:ignore braya btirets btrattin gedachtestreep gedankenstrich nicht travess łżźśćńęą
/**
 * A net without a model against long dashes in what a companion writes. A comma does the same work
 * and reads like somebody talking. What is not its own prose stays: ranges, code, links and quotes.
 */

/** Scripts and languages where a long dash is grammar, not a habit of models. */
const grammatical =
    /[\p{sc=Cyrillic}\p{sc=Han}\p{sc=Hiragana}\p{sc=Katakana}\p{sc=Hangul}]|[łżźśćńęą]/iu
const grammaticalLocales = new Set(['ru', 'pl', 'zh', 'ja', 'ko'])
/** German writes its nouns with a capital: there, it starts no sentence. */
const german = /\b(?:und|nicht|ist|das|der|die|für|mit|ich|Sie)\b/gu

/** Code, links and quotes, kept as they are. */
const kept =
    /```[\s\S]*?(?:```|$)|`[^`\n]*`|https?:\/\/\S+|\]\([^)\s]*\)|«[^»]*»|“[^”]*”|„[^“”]*[“”]|"[^"\n]*"/gu

const dash = /[—–]|(?<=\s)--(?=\s)/u
/** A range: a number, a time or a date on both sides. */
const rangeBefore = /\d\s?(?:h|H|%|€|\$|£|[ap]m)?$/u
const rangeAfter = /^[\d€$£]/u

/** Whether the person asked for this style: then nothing is changed. */
export const asksForDashes = (manner: string | null) =>
    manner !== null &&
    /[—–]|\bdash|\btirets?\b|gedankenstrich|\braya|\btrattin|travess|gedachtestreep/iu.test(manner)

function commas(text: string, noun: boolean): string {
    let out = ''
    let rest = text
    /** Inside a pair of dashes: the second one closes it. */
    let open = false
    for (;;) {
        const found = dash.exec(rest)
        if (found === null) return out + rest
        const before = rest.slice(0, found.index)
        const after = rest.slice(found.index + found[0].length)
        const left = (out + before).trimEnd()
        const right = after.trimStart()
        const spaced = /\s$/u.test(before) || /^\s/u.test(after)
        const line = left === '' || /\n[^\S\n]*$/u.test(out + before)
        // An en dash that holds two words together, such as "Paris–Lyon", is not a pause.
        const joins = found[0] === '–' && !spaced
        if (joins || (rangeBefore.test(left) && rangeAfter.test(right))) {
            out += before + found[0]
            rest = after
            continue
        }
        if (line) {
            // A list, or somebody speaking: the short sign of a list.
            out += `${before}- `
            rest = right
            continue
        }
        const sentence = /[.!?…\n]/u.exec(after)
        const another = dash.exec(after)
        const pair: boolean =
            !open && another !== null && (sentence === null || another.index < sentence.index)
        const stops = !open && !pair && !noun && /^\p{Lu}/u.test(right)
        const closed = /[,;:.!?…(]$/u.test(left)
        out = left + (right === '' ? '' : closed ? ' ' : stops ? '. ' : ', ')
        rest = right
        open = pair
    }
}

/** The same words with commas and full stops where a long dash made a pause. */
export function withoutDashes(text: string, locale: string | null = null): string {
    if (!dash.test(text) || grammatical.test(text)) return text
    if (locale !== null && grammaticalLocales.has(locale.slice(0, 2))) return text
    const noun = (text.match(german)?.length ?? 0) >= 2 || (locale?.startsWith('de') ?? false)
    // Each thing to keep is one mark while the rest is read, so a pause next to it is still seen.
    const things: string[] = []
    const marked = text.replace(kept, thing => `\uE000${things.push(thing) - 1}\uE001`)
    return commas(marked, noun).replace(
        /\uE000(\d+)\uE001/gu,
        (_, index: string) => things[Number(index)]!
    )
}

/** Whether a text makes its pauses with long dashes, as it stands. */
export const usesDashes = (text: string) => commas(text, true) !== text

/**
 * An answer that arrives in pieces, cleaned as a whole each time: what is shown is what will be
 * kept. A dash at the end waits until what follows says whether it is a pause.
 */
export function streamed(clean: (text: string) => string) {
    let whole = ''
    let shown = ''
    return (piece: { readonly reset: boolean; readonly append: string }) => {
        whole = (piece.reset ? '' : whole) + piece.append
        const settled = whole.replace(/\s*[—–-]*\s*$/u, '')
        const next = clean(settled)
        const grows = !piece.reset && next.startsWith(shown)
        const answer = { reset: !grows, append: grows ? next.slice(shown.length) : next }
        shown = next
        return answer
    }
}
