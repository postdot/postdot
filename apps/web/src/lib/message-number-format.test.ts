import { describe, expect, test } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * Guard for ADR-103 §7 ("one formatter per locale"): a number interpolated
 * into a catalog sentence must arrive already formatted in the locale's
 * pinned digits. Passing the raw number renders Latin digits in Arabic and
 * Persian, split from every other count on the surface. This scan fails when
 * a message call hands a numeric parameter anything that is not visibly
 * formatted at the call site; pre-formatted strings must be wrapped (or the
 * parameter is not numeric — see the one exception below).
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

describe('catalog messages receive formatted numbers', () => {
    test('no message call passes a raw number for a numeric parameter', () => {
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
                    if (!formatterCalls.some(wrapper => value.includes(wrapper))) {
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
