import { studioKey, type StudioMessageKey } from './studio-messages'

/**
 * Formatting as Studio's editors write it: Markdown for articles, Discord's own dialect there.
 * A second press takes it off.
 */
export type TextFormat = 'bold' | 'italic' | 'underline' | 'spoiler' | 'heading' | 'list'
export type EditorKind = 'plain' | 'article' | 'discord'

export interface TextSelection {
    readonly start: number
    readonly end: number
}

export interface FormattedText {
    readonly text: string
    readonly selection: TextSelection
}

export const formatsOf: Readonly<Record<EditorKind, readonly TextFormat[]>> = {
    plain: [],
    article: ['bold', 'italic', 'heading', 'list'],
    discord: ['bold', 'italic', 'underline', 'spoiler'],
}

export const formatLabels: Readonly<Record<TextFormat, StudioMessageKey>> = {
    bold: studioKey('editor_lab_bold'),
    italic: studioKey('editor_lab_italic'),
    underline: studioKey('editor_lab_underline'),
    spoiler: studioKey('editor_lab_spoiler'),
    heading: studioKey('editor_lab_heading'),
    list: studioKey('editor_lab_list'),
}

const around = { bold: '**', italic: '*', underline: '__', spoiler: '||' } as const
const before = { heading: '## ', list: '- ' } as const

/** How many of a character stand right before a place, or right after it. */
function run(text: string, at: number, step: 1 | -1, mark: string): number {
    let count = 0
    for (let place = step === 1 ? at : at - 1; text[place] === mark; place += step) count += 1
    return count
}

/** One star is italic, two are bold, three are both: only the count tells them apart. */
function isInside(text: string, { start, end }: TextSelection, delimiter: string): boolean {
    const mark = delimiter[0]!
    const count = Math.min(run(text, start, -1, mark), run(text, end, 1, mark))
    if (mark !== '*') return count >= delimiter.length
    return delimiter.length === 2 ? count >= 2 : count === 1 || count >= 3
}

function wrap(text: string, selection: TextSelection, delimiter: string): FormattedText {
    // The spaces around a word are left out: Markdown does not see "** word **".
    const chosen = text.slice(selection.start, selection.end)
    const start = selection.start + (chosen.length - chosen.trimStart().length)
    const end = Math.max(start, selection.end - (chosen.length - chosen.trimEnd().length))
    const size = delimiter.length
    if (isInside(text, { start, end }, delimiter))
        return {
            text: text.slice(0, start - size) + text.slice(start, end) + text.slice(end + size),
            selection: { start: start - size, end: end - size },
        }
    return {
        text: `${text.slice(0, start)}${delimiter}${text.slice(start, end)}${delimiter}${text.slice(end)}`,
        selection: { start: start + size, end: end + size },
    }
}

/** Marks each line the selection touches, or takes the mark off when all have it. */
function prefix(text: string, { start, end }: TextSelection, mark: string): FormattedText {
    const from = text.lastIndexOf('\n', start - 1) + 1
    const stop = text.indexOf('\n', Math.max(from, end - (end > start ? 1 : 0)))
    const to = stop === -1 ? text.length : stop
    const lines = text.slice(from, to).split('\n')
    const written = lines.filter(line => line.trim() !== '')
    const marked = written.length > 0 && written.every(line => line.startsWith(mark))
    const next = lines.map(line => {
        if (marked) return line.startsWith(mark) ? line.slice(mark.length) : line
        if (line.startsWith(mark) || (line.trim() === '' && lines.length > 1)) return line
        // A title does not stay an item of a list, nor the other way round.
        return mark + line.replace(/^(#{1,6} |[-*] )/, '')
    })
    const block = next.join('\n')
    const first = next[0]!.length - lines[0]!.length
    return {
        text: text.slice(0, from) + block + text.slice(to),
        selection: {
            start: Math.max(from, start + first),
            end: Math.max(from, end + block.length - (to - from)),
        },
    }
}

export function applyFormat(
    text: string,
    selection: TextSelection,
    format: TextFormat
): FormattedText {
    return format === 'heading' || format === 'list'
        ? prefix(text, selection, before[format])
        : wrap(text, selection, around[format])
}

/** A link on the selected words, or on its own address when nothing is selected. */
export function applyLink(text: string, selection: TextSelection, address: string): FormattedText {
    const words = text.slice(selection.start, selection.end).trim() || address
    // What would close the link early is escaped, in the words and in the address.
    const label = words.replace(/([\\[\]])/g, '\\$1')
    const target = address.replace(/\(/g, '%28').replace(/\)/g, '%29').replace(/\s/g, '%20')
    const link = `[${label}](${target})`
    const end = selection.start + link.length
    return {
        text: text.slice(0, selection.start) + link + text.slice(selection.end),
        selection: { start: end, end },
    }
}

/** The address a link may open in an article, as Studio accepts it, or null. */
export function linkAddress(typed: string): string | null {
    const value = typed.trim()
    if (value === '' || /\s/.test(value)) return null
    const full = /^[a-z][a-z0-9+.-]*:/i.test(value) ? value : `https://${value}`
    try {
        const { protocol, hostname, pathname } = new URL(full)
        if (protocol === 'mailto:') return pathname.includes('@') ? full : null
        if (protocol !== 'https:' && protocol !== 'http:') return null
        return hostname.includes('.') ? full : null
    } catch {
        return null
    }
}
