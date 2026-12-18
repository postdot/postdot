import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative } from 'node:path'

/**
 * A custom font stack is the one way a surface can leave Postdot's own typography: a preview
 * imitates its platform, so it names the system faces directly. That is fine for Latin and
 * fatal for Arabic-script readers, because the system faces carry no Arabic glyphs and the
 * preview then falls to whatever calligraphic face the machine happens to pick (owner report
 * on the Arabic thread preview, and again on the Arabic review page).
 *
 * The Arabic-script faces are faces split by unicode-range: each one declares only the Arabic
 * ranges, so the browser downloads it only when Arabic-script text renders, and every
 * `--font-*` token appends it per locale. This guard holds both halves: a surface may only
 * name a token, never a literal family list, and every token must carry the script face of
 * ar, ur and fa.
 *
 * The public review page is served by the api, outside the Studio bundle, so it keeps its own
 * copy of the faces and their tokens. It answers to the same rule, and this guard reads both
 * stylesheets rather than trusting the copy.
 */

const sourceRoot = join(import.meta.dir, '..')
const repositoryRoot = join(import.meta.dir, '../../../..')
const designSystemCss = join(repositoryRoot, 'packages/ui/src/styles/globals.css')
const reviewStylesheet = join(repositoryRoot, 'apps/api/src/modules/review/styles.ts')
const reviewSourceRoot = join(repositoryRoot, 'apps/api/src/modules/review')
const docsStylesheet = join(repositoryRoot, 'apps/docs/src/styles/globals.css')
const docsSourceRoot = join(repositoryRoot, 'apps/docs/src')

/** Generated from the catalogs: its own text proves nothing, and it declares no stack. */
const skippedDirectories = new Set(['paraglide'])

/** The families #491 ships, per locale, and the token suffix that must reach them. */
const scriptFaces = [
    { locales: ['ar', 'ur'], family: 'Noto Sans Arabic' },
    { locales: ['fa'], family: 'Vazirmatn' },
] as const

function sourceFiles(directory: string): string[] {
    const found: string[] = []
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
        if (entry.isDirectory()) {
            if (skippedDirectories.has(entry.name)) continue
            found.push(...sourceFiles(join(directory, entry.name)))
            continue
        }
        if (!/\.(?:ts|tsx|css)$/u.test(entry.name)) continue
        if (/\.test\.(?:ts|tsx)$/u.test(entry.name)) continue
        found.push(join(directory, entry.name))
    }
    return found
}

/**
 * Every font family a surface names literally. A Tailwind arbitrary value, an inline style and
 * a CSS declaration are all the same mistake, so one check covers them.
 */
function literalStacks(source: string): string[] {
    const stacks: string[] = []
    for (const match of source.matchAll(/font-\[([^\]]*)\]/gu)) {
        const value = match[1] ?? ''
        if (!value.includes(',') && !value.includes("'")) continue
        if (value.startsWith('family-name:')) stacks.push(value.slice('family-name:'.length))
        else stacks.push(value)
    }
    for (const match of source.matchAll(/font-family:\s*([^;'"`\n]+)/gu)) {
        const value = match[1] ?? ''
        if (value.includes(',')) stacks.push(value)
    }
    // The font: shorthand carries the family last, after size and line-height.
    for (const match of source.matchAll(/font:\s*([^;]+);/gu)) {
        const value = match[1] ?? ''
        // Only flag when a quoted family name with a comma follows the size.
        if (/'[^']+',\s*\n?\s*[a-z]/u.test(value)) stacks.push(value)
    }
    for (const match of source.matchAll(/fontFamily:\s*([^,}\n]+(?:,\s*[^,}\n]+)*)/gu)) {
        stacks.push(match[1] ?? '')
    }
    return stacks.map(stack => stack.trim()).filter(stack => stack !== '')
}

/** The `--font-*` declarations of one CSS block, as written. */
function fontTokens(block: string): Map<string, string> {
    const tokens = new Map<string, string>()
    for (const match of block.matchAll(/(--font-[a-z0-9-]+):\s*([^;]+);/gu)) {
        tokens.set(match[1] ?? '', (match[2] ?? '').replace(/\s+/gu, ' ').trim())
    }
    return tokens
}

/** The declaration blocks of one selector, so a token is read where it is defined. */
function blocksOf(css: string, selector: string): string {
    const blocks: string[] = []
    // Comments carry prose, not selectors: strip them before reading the selector list.
    const source = css.replace(/\/\*[\s\S]*?\*\//gu, '')
    for (const match of source.matchAll(/([^{}]+)\{([^{}]*)\}/gu)) {
        const selectors = (match[1] ?? '').split(',').map(part => part.trim())
        if (selectors.includes(selector)) blocks.push(match[2] ?? '')
    }
    return blocks.join('\n')
}

/**
 * The tokens of one stylesheet, and whether every one of them reaches the face
 * its locale needs. `required` is what that sheet must declare at all: the
 * design system carries the preview tokens too, the review page does not.
 */
function scriptFaceProblems(sheet: string, required: readonly string[]): string[] {
    const css = readFileSync(sheet, 'utf8')
    const base = fontTokens(blocksOf(css, ':root'))
    // The parse itself is checked: a guard that reads nothing passes for the wrong reason.
    expect([...base.keys()]).toEqual(expect.arrayContaining([...required]))
    const localized = new Map(
        ['ar', 'ur', 'fa'].map(locale => [locale, fontTokens(blocksOf(css, `:lang(${locale})`))])
    )
    for (const locale of ['ar', 'ur', 'fa'])
        expect(localized.get(locale)?.size ?? 0).toBeGreaterThan(0)
    const missing: string[] = []
    for (const [token, value] of base) {
        for (const { locales, family } of scriptFaces) {
            for (const locale of locales) {
                const override = localized.get(locale)?.get(token)
                if (override !== undefined) {
                    if (!override.includes(family))
                        missing.push(`${token} in :lang(${locale}) has no ${family}`)
                    continue
                }
                // A stack of system faces reaches no Arabic glyph, so it needs its own
                // locale override rather than an inherited one.
                if (value.includes(',') && !value.includes("'"))
                    missing.push(`${token} names system faces and :lang(${locale}) adds none`)
            }
        }
    }
    return missing
}

describe('custom font stacks', () => {
    it('never names a literal family list, so every stack can carry the script faces', () => {
        const offenders: string[] = []
        for (const file of [
            ...sourceFiles(sourceRoot),
            ...sourceFiles(reviewSourceRoot),
            ...sourceFiles(docsSourceRoot),
        ]) {
            const source = readFileSync(file, 'utf8')
            for (const stack of literalStacks(source)) {
                if (stack.includes('var(--font-')) continue
                offenders.push(`${relative(repositoryRoot, file)}: ${stack}`)
            }
        }
        expect(offenders).toEqual([])
    })

    it('gives every font token the Arabic-script face of ar, ur and fa', () => {
        expect(
            scriptFaceProblems(designSystemCss, ['--font-body', '--font-display', '--font-preview'])
        ).toEqual([])
        expect(scriptFaceProblems(reviewStylesheet, ['--font-body'])).toEqual([])
        expect(scriptFaceProblems(docsStylesheet, ['--font-sans'])).toEqual([])
    })

    it('reaches an Arabic face in every locale, since Arabic posts appear in any UI', () => {
        const missing: string[] = []
        for (const [sheet, tokens] of [
            [designSystemCss, ['--font-body', '--font-display', '--font-preview']],
            [reviewStylesheet, ['--font-body']],
            [docsStylesheet, ['--font-sans']],
        ] as const) {
            const base = fontTokens(blocksOf(readFileSync(sheet, 'utf8'), ':root'))
            for (const token of tokens)
                if (!base.get(token)?.includes('Noto Sans Arabic'))
                    missing.push(`${relative(repositoryRoot, sheet)} ${token}`)
        }
        expect(missing).toEqual([])
    })
})
