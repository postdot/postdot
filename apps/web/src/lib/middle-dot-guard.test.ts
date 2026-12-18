import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * A house rule: no surface joins two parts of a sentence with a decorative middle dot (U+00B7).
 * It is a typographic ornament, it reads as a separator machine output leaves behind, and it has
 * no place in prose a person reads (ADR-103 §1). A label and its value take a colon, two facts
 * take a comma, and two lines are two elements.
 *
 * The rule was born in Studio and belongs to the whole product: one sentence can leave the
 * installation as an email, an alert or a digest, so the API catalogs and the email templates are
 * checked beside the Studio's. The catalogs are the first half of the rule; the second half is the
 * code that builds a line itself.
 */

const studioRoot = join(import.meta.dir, '..')
const appRoot = join(studioRoot, '..')
const repositoryRoot = join(appRoot, '..', '..')
const dot = '\u00b7'

/** The surfaces that write prose a person reads. */
const sourceRoots = [
    studioRoot,
    join(repositoryRoot, 'apps', 'api', 'src'),
    join(repositoryRoot, 'apps', 'mobile', 'src'),
    join(repositoryRoot, 'packages', 'email', 'src'),
]

/** Catalog files, written as data rather than code. */
const catalogDirectories = [join(appRoot, 'messages')]

/**
 * The one place the mark is not punctuation: an avatar with no letters to show needs a glyph,
 * and a centred dot is that glyph. It joins nothing, so the rule does not apply.
 */
const allowedFiles = new Set(['apps/web/src/components/identity-visuals.tsx'])

/** Generated from the catalogs above, which are checked in full: its own copy proves nothing. */
const generatedDirectories = new Set(['paraglide', 'node_modules'])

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
        const offenders = catalogDirectories.flatMap(directory =>
            readdirSync(directory)
                .filter(name => name.endsWith('.json'))
                .flatMap(name => {
                    const catalog = JSON.parse(
                        readFileSync(join(directory, name), 'utf8')
                    ) as Record<string, string>
                    return Object.entries(catalog)
                        .filter(([, value]) => typeof value === 'string' && value.includes(dot))
                        .map(([key, value]) => `${name} ${key}: ${value}`)
                })
        )

        expect(offenders).toEqual([])
    })

    it('keeps Studio, mobile, the API and the email templates free of it, outside their own tests', () => {
        const offenders = sourceRoots
            .flatMap(sourceFiles)
            .map(path => ({ path, name: relative(repositoryRoot, path) }))
            .filter(file => !allowedFiles.has(file.name))
            .flatMap(file => {
                const lines = readFileSync(file.path, 'utf8').split('\n')
                return lines
                    .map((line, index) => ({ line, number: index + 1 }))
                    .filter(entry => entry.line.includes(dot))
                    .map(entry => `${file.name}:${entry.number}: ${entry.line.trim()}`)
            })

        expect(offenders).toEqual([])
    })
})
