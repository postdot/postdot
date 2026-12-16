import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * Guard for ADR-103 §7 ("one formatter per locale"), split by message kind:
 *
 * - Plain messages interpolate numbers as text, so a numeric parameter must
 *   arrive already formatted in the locale's pinned digits. Passing the raw
 *   number renders Latin digits in Arabic and Persian.
 * - Plural messages select a CLDR category from the numeric value itself and
 *   format the displayed number inside the compiled message (a `:number`
 *   local pinned to the locale's numbering system). Their numeric parameters
 *   must stay raw numbers: a pre-formatted string cannot be parsed back
 *   (`Number('١١')` is NaN), so selection would collapse to `other` and the
 *   displayed digits would still come from the call site instead of the
 *   message.
 *
 * This scan fails when a plain message call hands a numeric parameter
 * anything that is not visibly formatted at the call site, or when a plural
 * message call hands one a visibly formatted value.
 */
const numericParams = new Set([
    'attempt',
    'count',
    'current',
    'days',
    'difference',
    'done',
    'failed',
    'index',
    'limit',
    'max',
    'maximum',
    'min',
    'maxRuns',
    'minutes',
    'number',
    'percent',
    'position',
    'projectCount',
    'published',
    'results',
    'revision',
    'scheduled',
    'seconds',
    'shown',
    'size',
    'total',
    'used',
    'weekNumber',
])

// `current` is a channel-version label here, not a count.
const exceptions = new Set(['profile_adoption_path_changed:current'])

const formatterCalls = [
    'formatMessageNumber(',
    'formatNumber(',
    'formatBytes(',
    'localizeDigits(',
    '.format(',
]

const sourceDirectory = join(import.meta.dir, '..')

const pluralKeys = new Set<string>()
{
    const catalog = JSON.parse(
        readFileSync(join(import.meta.dir, '../../messages/en.json'), 'utf8')
    ) as Record<string, unknown>
    for (const [key, value] of Object.entries(catalog)) {
        if (!Array.isArray(value) || value.length !== 1) continue
        const declarations = (value[0] as { declarations?: string[] }).declarations ?? []
        if (declarations.some(declaration => /: plural/.test(declaration))) {
            pluralKeys.add(key)
        }
    }
}

function sourceFiles(directory: string): string[] {
    return readdirSync(directory, { recursive: true, withFileTypes: true })
        .filter(entry => entry.isFile())
        .map(entry => join(entry.parentPath, entry.name))
        .filter(path => /\.(ts|tsx)$/.test(path))
        .filter(path => {
            const relativePath = relative(sourceDirectory, path)
            return (
                !relativePath.startsWith('paraglide/') &&
                !relativePath.startsWith('locales/') &&
                !relativePath.includes('/stories/') &&
                !relativePath.startsWith('stories/') &&
                !/\.test\.(ts|tsx)$/.test(relativePath)
            )
        })
}

/** Index just past the closing brace of the object literal starting at or after `from`. */
function objectEnd(text: string, from: number): number {
    let index = from
    while (index < text.length && /\s/.test(text[index] ?? '')) index += 1
    if (text[index] !== '{') return -1
    let depth = 0
    let quote: string | null = null
    let escaped = false
    while (index < text.length) {
        const character = text[index] ?? ''
        if (quote !== null) {
            if (escaped) escaped = false
            else if (character === '\\') escaped = true
            else if (character === quote) quote = null
            index += 1
            continue
        }
        if (character === '/' && text[index + 1] === '/') {
            const end = text.indexOf('\n', index)
            index = end === -1 ? text.length : end
            continue
        }
        if (character === '/' && text[index + 1] === '*') {
            const end = text.indexOf('*/', index + 2)
            index = end === -1 ? text.length : end + 2
            continue
        }
        if (character === "'" || character === '"' || character === '`') {
            quote = character
        } else if (character === '{') {
            depth += 1
        } else if (character === '}') {
            depth -= 1
            if (depth === 0) return index
        }
        index += 1
    }
    return -1
}

function topLevelSlices(text: string, start: number, end: number): string[] {
    const slices: string[] = []
    let depth = 0
    let quote: string | null = null
    let escaped = false
    let sliceStart = start
    for (let index = start; index < end; index += 1) {
        const character = text[index] ?? ''
        if (quote !== null) {
            if (escaped) escaped = false
            else if (character === '\\') escaped = true
            else if (character === quote) quote = null
            continue
        }
        if (character === "'" || character === '"' || character === '`') quote = character
        else if (character === '(' || character === '[' || character === '{') depth += 1
        else if (character === ')' || character === ']' || character === '}') depth -= 1
        else if (character === ',' && depth === 0) {
            slices.push(text.slice(sliceStart, index))
            sliceStart = index + 1
        }
    }
    const tail = text.slice(sliceStart, end)
    if (tail.trim() !== '') slices.push(tail)
    return slices
}

function lineOf(text: string, index: number): number {
    return text.slice(0, index).split('\n').length
}

describe('catalog messages receive numbers in the form their kind needs', () => {
    test('plain messages get formatted numbers and plural messages get raw ones', () => {
        const violations: string[] = []
        for (const path of sourceFiles(sourceDirectory)) {
            const text = readFileSync(path, 'utf8')
            const relativePath = relative(sourceDirectory, path)
            for (const match of text.matchAll(/\bm\.(\w+)\s*\(/g)) {
                const key = match[1] ?? ''
                const callIndex = match.index ?? 0
                const end = objectEnd(text, callIndex + match[0].length)
                if (end === -1) continue
                const open = text.indexOf('{', callIndex)
                if (open === -1 || open >= end) continue
                for (const slice of topLevelSlices(text, open + 1, end)) {
                    const labelled = slice.match(/^\s*(\w+)\s*:\s*([\s\S]*)$/)
                    const shorthand = slice.trim().match(/^\w+$/)
                    const param = labelled?.[1] ?? shorthand?.[0]
                    if (param === undefined || !numericParams.has(param)) continue
                    if (exceptions.has(`${key}:${param}`)) continue
                    const value = (labelled?.[2] ?? slice).trim()
                    const formatted = formatterCalls.some(wrapper => value.includes(wrapper))
                    if (pluralKeys.has(key) && formatted) {
                        violations.push(
                            `${relativePath}:${lineOf(text, callIndex)} ${key} ${param} = ${value} (plural parameters stay numeric; the message formats its display)`
                        )
                    } else if (!pluralKeys.has(key) && !formatted) {
                        violations.push(
                            `${relativePath}:${lineOf(text, callIndex)} ${key} ${param} = ${value}`
                        )
                    }
                }
            }
        }
        expect(violations).toEqual([])
    })
})
