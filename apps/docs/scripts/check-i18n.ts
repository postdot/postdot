/**
 * Translation guard for the documentation.
 *
 * Three things can silently break a localized site, so this checks all three
 * against the same source of truth the site reads:
 *
 * 1. **Catalogs.** Every prefixed locale carries a complete copy of the French
 *    interface catalog (`fr-catalog.ts`) and of the chrome Postdot's own docs
 *    components read: the Fumadocs keys, the page-action labels, the feedback
 *    form. The comparison walks nested objects, so a new `feedback.*` string
 *    fails here by name instead of showing English inside a French page.
 *
 * 2. **Core guides.** `FR_TRANSLATED_DOC_SLUGS` and its six siblings are what
 *    the site promises are translated. A declared slug with no file on disk
 *    advertises a page that is really English fallback, and a file with no
 *    declared slug is a translation the router and the head alternates never
 *    mention. Both are reported, and the seven lists must stay in step, so no
 *    locale loses a guide the others kept.
 *
 * 3. **Sidebars.** A folder with `meta.fr.json` needs the same file in every
 *    other locale, and each must parse: a broken sidebar JSON renders an empty
 *    navigation for one language only.
 *
 * Freshness is reported, never enforced: the last commit of a translated page
 * is compared with the English page it translates, which shows what has to be
 * read again. `--strict` (what `bun run check:i18n` and the build use) fails on
 * a missing key, slug or sidebar instead, because those are gaps a translator
 * can fill without a review pass.
 */
import { execFileSync } from 'node:child_process'
import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import {
    TRANSLATED_DOC_SLUGS_BY_LOCALE,
    docsChromeFor,
    i18n,
    i18nUI,
    translatedLocales,
} from '../src/lib/i18n'
import { appRoot, collectLocalizedDocsFiles } from './docs-paths'

const contentDir = path.join(appRoot, 'content', 'docs')
const strict = process.argv.includes('--strict')
const findings: string[] = []

/**
 * Every leaf of a catalog as a dotted path, so two catalogs of different depths
 * can be compared. A function counts as one leaf: a locale that lost
 * `pageActions.prompt` lost a sentence, not a subtree.
 */
export function flattenKeys(value: unknown, prefix = ''): string[] {
    if (value === undefined || value === null) return prefix ? [prefix] : []
    if (typeof value !== 'object' || Array.isArray(value)) return [prefix]
    const entries = Object.entries(value)
    if (entries.length === 0) return prefix ? [prefix] : []
    return entries
        .flatMap(([key, entry]) => flattenKeys(entry, prefix ? `${prefix}.${key}` : key))
        .sort()
}

/** Keys a locale is missing from the reference catalog, and the ones it added. */
export function compareCatalogs(
    reference: unknown,
    candidate: unknown
): { missing: string[]; extra: string[] } {
    const expected = new Set(flattenKeys(reference))
    const actual = new Set(flattenKeys(candidate))
    return {
        missing: [...expected].filter(key => !actual.has(key)).sort(),
        extra: [...actual].filter(key => !expected.has(key)).sort(),
    }
}

/** Declared slugs with no file, and files with no declared slug. */
export function compareSlugs(
    declared: readonly string[],
    onDisk: readonly string[]
): { missing: string[]; orphans: string[] } {
    const disk = new Set(onDisk)
    const listed = new Set(declared)
    return {
        missing: declared.filter(slug => !disk.has(slug)).sort(),
        orphans: onDisk.filter(slug => !listed.has(slug)).sort(),
    }
}

function announce(locale: string, detail: string, problems: string[]) {
    console.log(`[${locale}] ${detail}`)
    for (const problem of problems) console.log(`  ${problem}`)
    if (problems.length === 0) console.log('  complete.')
    findings.push(...problems.map(problem => `${locale}: ${problem}`))
}

async function checkCatalogs() {
    const referenceUI = i18nUI.provider('fr').translations
    const referenceChrome = docsChromeFor('fr')
    const expectedUI = flattenKeys(referenceUI)
    const expectedChrome = flattenKeys(referenceChrome)

    for (const locale of translatedLocales) {
        const ui = i18nUI.provider(locale).translations
        const chrome = docsChromeFor(locale)
        const uiDiff = compareCatalogs(referenceUI, ui)
        const chromeDiff = compareCatalogs(referenceChrome, chrome)
        const problems = [
            ...(ui ? [] : ['no UI catalog: this locale is missing from `i18nUI`']),
            ...uiDiff.missing.map(key => `missing UI key: ${key}`),
            ...(chrome ? [] : ['no chrome catalog: `docsChromeFor` returns null']),
            ...chromeDiff.missing.map(key => `missing chrome key: ${key}`),
        ]

        announce(
            locale,
            `ui ${expectedUI.length - uiDiff.missing.length}/${expectedUI.length}  ` +
                `chrome ${expectedChrome.length - chromeDiff.missing.length}/${expectedChrome.length}`,
            problems
        )
        for (const key of [...uiDiff.extra, ...chromeDiff.extra]) {
            console.log(`  note: ${locale} adds a key fr does not have: ${key}`)
        }
    }
}

async function checkSlugs() {
    const reference = TRANSLATED_DOC_SLUGS_BY_LOCALE.fr ?? []

    for (const locale of translatedLocales) {
        const declared = TRANSLATED_DOC_SLUGS_BY_LOCALE[locale] ?? []
        const files = collectLocalizedDocsFiles(locale)
        const { missing, orphans } = compareSlugs(
            declared,
            files.map(file => file.slug)
        )
        const problems = [
            ...missing.map(slug => `declared but no file on disk: ${slug || '(root)'}`),
            ...orphans.map(slug => `file on disk but not declared: ${slug || '(root)'}`),
            ...reference
                .filter(slug => !declared.includes(slug))
                .map(slug => `guide missing against fr: ${slug || '(root)'}`),
        ]

        // A localized file with no English page translates nothing.
        for (const file of files) {
            const english = file.file.replace(`.${locale}.mdx`, '.mdx')
            try {
                await readFile(english)
            } catch {
                problems.push(`no English page for ${path.relative(appRoot, file.file)}`)
            }
        }

        announce(locale, `guides ${declared.length}/${reference.length}`, problems)
    }
}

/** Directories of the docs tree whose sidebar has a French translation. */
async function sidebarFolders(directory: string = contentDir): Promise<string[]> {
    const folders: string[] = []
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const child = path.join(directory, entry.name)
        if ((await readdir(child)).includes('meta.fr.json')) folders.push(child)
        folders.push(...(await sidebarFolders(child)))
    }
    return folders
}

async function checkSidebars() {
    const folders = await sidebarFolders()

    for (const locale of translatedLocales) {
        const problems: string[] = []
        for (const folder of folders) {
            const file = path.join(folder, `meta.${locale}.json`)
            const relative = path.relative(contentDir, file)
            try {
                JSON.parse(await readFile(file, 'utf8'))
            } catch (error) {
                problems.push(
                    error instanceof SyntaxError
                        ? `unreadable ${relative}: ${error.message}`
                        : `missing ${relative}`
                )
            }
        }
        announce(locale, `sidebars ${folders.length - problems.length}/${folders.length}`, problems)
    }
}

/** What the English page changed since its translation, per file. */
async function reportFreshness() {
    const behind: string[] = []
    let compared = 0

    for (const locale of translatedLocales) {
        for (const file of collectLocalizedDocsFiles(locale)) {
            const translatedAt = lastCommitOf(file.file)
            const englishAt = lastCommitOf(file.file.replace(`.${locale}.mdx`, '.mdx'))
            if (translatedAt === undefined || englishAt === undefined) continue
            compared += 1
            if (englishAt > translatedAt) {
                const days = Math.round((englishAt - translatedAt) / 86_400)
                behind.push(
                    `${path.relative(contentDir, file.file)} (English ${days} day${days === 1 ? '' : 's'} newer)`
                )
            }
        }
    }

    console.log(
        `\n[freshness] ${compared - behind.length}/${compared} translations match their English page`
    )
    for (const entry of behind.slice(0, 12)) console.log(`  behind: ${entry}`)
    if (behind.length > 12) console.log(`  … ${behind.length - 12} more`)
    return behind.length
}

let root: string | undefined

function repoRoot(): string {
    root ??= execFileSync('git', ['rev-parse', '--show-toplevel'], {
        cwd: appRoot,
        encoding: 'utf8',
    }).trim()
    return root
}

/** Last commit of a file as a unix timestamp, or `undefined` outside a git checkout. */
function lastCommitOf(file: string): number | undefined {
    try {
        const stamp = execFileSync(
            'git',
            ['log', '-1', '--format=%ct', '--', path.relative(repoRoot(), file)],
            { cwd: repoRoot(), encoding: 'utf8' }
        ).trim()
        return stamp ? Number(stamp) : undefined
    } catch {
        return undefined
    }
}

async function main() {
    console.log(
        `Locales: ${i18n.languages.join(', ')} (default ${i18n.defaultLanguage}); ` +
            `checking ${translatedLocales.join(', ')}`
    )

    await checkCatalogs()
    await checkSlugs()
    await checkSidebars()
    const behind = await reportFreshness()

    if (findings.length > 0) {
        console.error(
            `\n${findings.length} translation problem(s)${strict ? '' : '. Run with --strict to fail the run'}.`
        )
        if (strict) process.exitCode = 1
        return
    }

    console.log(
        `\nNo missing translation.${behind > 0 ? ` ${behind} page(s) could be read again; see above.` : ''}`
    )
}

// Run as a script, not when a test imports the helpers above.
if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url))
    await main()
