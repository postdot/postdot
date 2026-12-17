import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * A house rule: Studio never uses a decorative middle dot (U+00B7) to join two parts of a
 * sentence. It is a typographic ornament, it reads as a separator machine output leaves behind,
 * and it has no place in prose a person reads (ADR-103 §1). A label and its value take a colon,
 * two facts take a comma, and two lines are two elements.
 *
 * The catalogs are the first half of the rule; the second half is the code that builds a line
 * itself. Both are checked here, so the next surface cannot reintroduce the mark.
 */

const root = join(import.meta.dir, '..')
const messagesDirectory = join(root, '..', 'messages')
const dot = '\u00b7'

/**
 * The one place the mark is not punctuation: an avatar with no letters to show needs a glyph,
 * and a centred dot is that glyph. It joins nothing, so the rule does not apply.
 */
const allowedFiles = new Set(['components/identity-visuals.tsx'])

/** Generated from the catalogs above, which are checked in full: its own copy proves nothing. */
const generatedDirectories = new Set(['paraglide'])

function sourceFiles(directory: string): string[] {
    const found: string[] = []
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (generatedDirectories.has(entry.name)) continue
            found.push(...sourceFiles(join(directory, entry.name)))
            continue
        }
        if (!/\.(?:ts|tsx|css)$/u.test(entry.name)) continue
        if (/\.test\.(?:ts|tsx)$/u.test(entry.name)) continue
        found.push(join(directory, entry.name))
    }
    return found
}

describe('no decorative middle dot', () => {
    it('keeps every catalog value free of it', () => {
        const offenders = readdirSync(messagesDirectory)
            .filter(name => name.endsWith('.json'))
            .flatMap(name => {
                const catalog = JSON.parse(
                    readFileSync(join(messagesDirectory, name), 'utf8')
                ) as Record<string, string>
                return Object.entries(catalog)
                    .filter(([, value]) => typeof value === 'string' && value.includes(dot))
                    .map(([key, value]) => `${name} ${key}: ${value}`)
            })

        expect(offenders).toEqual([])
    })

    it('keeps Studio source free of it, outside its own tests', () => {
        const offenders = sourceFiles(root)
            .map(path => ({ path, relative: relative(root, path) }))
            .filter(file => !allowedFiles.has(file.relative))
            .flatMap(file => {
                const lines = readFileSync(file.path, 'utf8').split('\n')
                return lines
                    .map((line, index) => ({ line, number: index + 1 }))
                    .filter(entry => entry.line.includes(dot))
                    .map(entry => `${file.relative}:${entry.number}: ${entry.line.trim()}`)
            })

        expect(offenders).toEqual([])
    })
})
