import { describe, expect, test } from 'bun:test'
/* cspell:disable */
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * Guard for the shared e2e catalog renderer (`e2e/support/catalog.ts`): every
 * `renderCatalogMessage` call in e2e must supply every input its catalog
 * entry declares (plain-string placeholders, the plural selector input, and
 * the inputs behind `:number` display locals). The helper throws at runtime
 * on a missing input; this scan catches the mistake in the unit suite
 * instead of in a browser shard.
 */

const webDirectory = join(import.meta.dir, '../..')
const repositoryRoot = join(webDirectory, '../..')
const catalogs: Record<string, Record<string, unknown>> = {}
for (const locale of ['en', 'fr', 'es', 'de']) {
    catalogs[locale] = JSON.parse(
        readFileSync(join(webDirectory, `messages/${locale}.json`), 'utf8')
    ) as Record<string, unknown>
}

function requiredInputs(entry: unknown): Set<string> {
    const required = new Set<string>()
    if (typeof entry === 'string') {
        for (const match of entry.matchAll(/\{(\w+)\}/g)) required.add(match[1]!)
        return required
    }
    if (!Array.isArray(entry) || entry.length !== 1 || typeof entry[0] !== 'object') {
        return required
    }
    const { declarations, match } = entry[0] as {
        declarations: string[]
        match: Record<string, string>
    }
    const displayLocalToInput = new Map<string, string>()
    for (const declaration of declarations) {
        const selector = declaration.match(/^local (\w+) = (\w+): plural/)
        if (selector) required.add(selector[2]!)
        const local = declaration.match(/^local (\w+) = (\w+): number/)
        if (local) displayLocalToInput.set(local[1]!, local[2]!)
    }
    for (const text of Object.values(match)) {
        for (const match2 of text.matchAll(/\{(\w+)\}/g)) {
            required.add(displayLocalToInput.get(match2[1]!) ?? match2[1]!)
        }
    }
    return required
}

function matchingParen(text: string, openIndex: number): number {
    let depth = 0
    let quote: string | null = null
    let escaped = false
    for (let index = openIndex; index < text.length; index += 1) {
        const character = text[index] ?? ''
        if (quote !== null) {
            if (escaped) escaped = false
            else if (character === '\\') escaped = true
            else if (character === quote) quote = null
            continue
        }
        if (character === "'" || character === '"' || character === '`') quote = character
        else if (character === '(') depth += 1
        else if (character === ')') {
            depth -= 1
            if (depth === 0) return index
        }
    }
    return -1
}

function topLevelSlices(text: string, start: number, end: number): Array<[number, number]> {
    const spans: Array<[number, number]> = []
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
            spans.push([sliceStart, index])
            sliceStart = index + 1
        }
    }
    if (text.slice(sliceStart, end).trim() !== '') spans.push([sliceStart, end])
    return spans
}

function stripComments(text: string): string {
    let out = ''
    let quote: string | null = null
    let escaped = false
    for (let index = 0; index < text.length; index += 1) {
        const character = text[index]!
        if (quote !== null) {
            out += character
            if (escaped) escaped = false
            else if (character === '\\') escaped = true
            else if (character === quote) quote = null
            continue
        }
        if (character === "'" || character === '"' || character === '`') {
            quote = character
            out += character
            continue
        }
        if (character === '/' && text[index + 1] === '/') {
            while (index < text.length && text[index] !== '\n') index += 1
            out += '\n'
            continue
        }
        if (character === '/' && text[index + 1] === '*') {
            const end = text.indexOf('*/', index + 2)
            index = end === -1 ? text.length : end + 1
            continue
        }
        out += character
    }
    return out
}

function providedKeys(valuesText: string): Set<string> {
    const keys = new Set<string>()
    const trimmed = valuesText.trim()
    if (!trimmed.startsWith('{')) return keys
    const open = trimmed.indexOf('{')
    const close = trimmed.lastIndexOf('}')
    if (close <= open) return keys
    for (const [start, end] of topLevelSlices(trimmed, open + 1, close)) {
        const slice = trimmed.slice(start, end).trim()
        if (!slice) continue
        const labelled = slice.match(/^(\w+|'[^']+'|"[^"]+")\s*:/)
        if (labelled) {
            keys.add(labelled[1]!.replace(/^['"]|['"]$/g, ''))
            continue
        }
        const bare = slice.match(/^(\w+)$/)
        if (bare) {
            keys.add(bare[1]!)
            continue
        }
        keys.add(`?${slice.slice(0, 30)}`)
    }
    return keys
}

function resolveEntryKeys(base: string): Array<{ locale: string; key: string }> | undefined {
    const member = base.match(/^(en|fr|copy|messages|scenario\.copy)\.(\w+)$/)
    if (member) {
        const namespace = member[1]!
        const key = member[2]!
        if (namespace === 'en' || namespace === 'fr') return [{ locale: namespace, key }]
        return Object.keys(catalogs).map(locale => ({ locale, key }))
    }
    const french = base.match(/^frenchTranslation\('(\w+)'\)$/)
    if (french) return [{ locale: 'fr', key: french[1]! }]
    return undefined
}

describe('e2e catalog render calls', () => {
    test('every call supplies the inputs its catalog entry declares', () => {
        const e2eDirectory = join(repositoryRoot, 'e2e')
        const files = readdirSync(e2eDirectory, { recursive: true, withFileTypes: true })
            .filter(entry => entry.isFile() && entry.name.endsWith('.ts'))
            .map(entry => join(entry.parentPath, entry.name))
            .filter(path => !path.endsWith('support/catalog.ts'))
        const violations: string[] = []
        for (const path of files) {
            const text = readFileSync(path, 'utf8')
            const rel = relative(repositoryRoot, path)
            for (const match of text.matchAll(/renderCatalogMessage\(/g)) {
                const callIndex = match.index ?? 0
                const line = text.slice(0, callIndex).split('\n').length
                const openParen = callIndex + 'renderCatalogMessage'.length
                const closeParen = matchingParen(text, openParen)
                if (closeParen === -1) {
                    violations.push(`${rel}:${line} unparseable call`)
                    continue
                }
                const slices = topLevelSlices(text, openParen + 1, closeParen)
                if (slices.length < 3) {
                    violations.push(`${rel}:${line} fewer than 3 arguments`)
                    continue
                }
                const base = text.slice(slices[0]![0], slices[0]![1]).trim()
                const provided = providedKeys(
                    stripComments(text.slice(slices[2]![0], slices[2]![1]))
                )
                const resolved = resolveEntryKeys(base)
                if (!resolved) {
                    violations.push(`${rel}:${line} unrecognized entry expression ${base}`)
                    continue
                }
                const unparsed = [...provided].filter(key => key.startsWith('?'))
                if (unparsed.length > 0) {
                    violations.push(`${rel}:${line} unparseable values entry ${unparsed[0]}`)
                    continue
                }
                const required = new Set<string>()
                for (const { locale, key } of resolved) {
                    const entry = catalogs[locale]?.[key]
                    if (entry === undefined) {
                        violations.push(`${rel}:${line} ${locale}.${key} not in ${locale} catalog`)
                        continue
                    }
                    for (const name of requiredInputs(entry)) required.add(name)
                }
                const missing = [...required].filter(name => !provided.has(name))
                if (missing.length > 0) {
                    violations.push(
                        `${rel}:${line} ${base} missing ${missing.join(', ')} (provided: ${[...provided].join(', ')})`
                    )
                }
            }
        }
        expect(violations).toEqual([])
    })
})
