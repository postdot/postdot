/**
 * Translation guard for the documentation.
 *
 * Three things can silently break a localized site, so this checks all three
 * against the same source of truth the site reads:
 *
 * 1. **Catalogs.** Every prefixed locale carries the same keys as every other:
 *    the interface catalog (`*-catalog.ts`) and the chrome Postdot's own docs
 *    components read — the Fumadocs strings, the page-action labels, the
 *    feedback form. The canonical set is the union of the seven, not French
 *    alone, so a key dropped from French fails exactly like a key dropped from
 *    Polish, and a key whose value is `undefined` counts as missing. The walk
 *    covers nested objects, so a new `feedback.*` string fails here by name
 *    instead of showing English inside a translated page.
 *
 * 2. **Core guides.** `FR_TRANSLATED_DOC_SLUGS` and its six siblings are what
 *    the site promises are translated. A declared slug with no file on disk
 *    advertises a page that is really English fallback, and a file with no
 *    declared slug is a translation the router and the head alternates never
 *    mention. Both are reported, and the seven lists must stay in step, so no
 *    locale loses a guide the others kept.
 *
 * 3. **Sidebars.** A folder whose sidebar exists in any language needs
 *    `meta.<locale>.json` in all seven, and each must parse: a broken sidebar
 *    JSON renders an empty navigation for one language only. Discovery runs
 *    over every locale at once, so deleting the French file fails instead of
 *    dropping the folder from the check.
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

import { peekAlternativesTexts, preloadAlternativesTexts } from '../src/lib/alternatives-copy'
import {
    TRANSLATED_DOC_SLUGS_BY_LOCALE,
    i18n,
    parseLocale,
    translatedLocales,
} from '../src/lib/i18n'
import { docsChromeFor, peekLocaleBundle, preloadLocale } from '../src/lib/locale-data'
import { peekPublicCopy, preloadPublicCopy } from '../src/lib/public-copy'
import { appRoot, collectDocsSlugs, collectLocalizedDocsFiles } from './docs-paths'

const contentDir = path.join(appRoot, 'content', 'docs')
const strict = process.argv.includes('--strict')
const findings: string[] = []

/**
 * Every leaf of a catalog as a dotted path, so two catalogs of different depths
 * can be compared. A function counts as one leaf: a locale that lost
 * `pageActions.prompt` lost a sentence, not a subtree. A `undefined` value is
 * not a translation, so it counts as absent rather than as a key.
 */
export function flattenKeys(value: unknown, prefix = ''): string[] {
    if (value === undefined || value === null) return []
    if (typeof value !== 'object' || Array.isArray(value)) return [prefix]
    const entries = Object.entries(value).filter(([, entry]) => entry !== undefined)
    if (entries.length === 0) return []
    return entries
        .flatMap(([key, entry]) => flattenKeys(entry, prefix ? `${prefix}.${key}` : key))
        .sort()
}

/**
 * The keys a set of catalogs agrees on: every key any locale carries.
 *
 * Comparing each locale against this union rather than against one reference
 * locale is what makes the check symmetric — a key dropped from French fails
 * just like a key dropped from Polish, and a key added anywhere must reach
 * everywhere.
 */
export function unionKeys(catalogs: readonly unknown[]): string[] {
    return [...new Set(catalogs.flatMap(catalog => flattenKeys(catalog)))].sort()
}

/** Keys the canonical set has and this catalog does not. */
export function missingKeys(canonical: readonly string[], catalog: unknown): string[] {
    const present = new Set(flattenKeys(catalog))
    return canonical.filter(key => !present.has(key))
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
    // Catalogs and site copy load on demand now: settle every locale chunk
    // first, then read the loaded bundles synchronously.
    await Promise.all(i18n.languages.map(locale => preloadLocale(locale)))
    const uiCatalogs = translatedLocales.map(locale => peekLocaleBundle(locale)?.ui)
    const chromeCatalogs = translatedLocales.map(locale => docsChromeFor(locale))
    const siteCatalogs = i18n.languages.map(locale => peekLocaleBundle(locale)?.site)
    const canonicalUI = unionKeys(uiCatalogs)
    const canonicalChrome = unionKeys(chromeCatalogs)
    const canonicalSite = unionKeys(siteCatalogs)

    for (const [index, locale] of translatedLocales.entries()) {
        const ui = uiCatalogs[index]
        const chrome = chromeCatalogs[index]
        const uiMissing = missingKeys(canonicalUI, ui)
        const chromeMissing = missingKeys(canonicalChrome, chrome)
        const problems = [
            ...(ui ? [] : ['no UI catalog: this locale bundle has no translations']),
            ...uiMissing.map(key => `missing UI key: ${key}`),
            ...(chrome ? [] : ['no chrome catalog: `docsChromeFor` returns null']),
            ...chromeMissing.map(key => `missing chrome key: ${key}`),
        ]

        announce(
            locale,
            `ui ${canonicalUI.length - uiMissing.length}/${canonicalUI.length}  ` +
                `chrome ${canonicalChrome.length - chromeMissing.length}/${canonicalChrome.length}`,
            problems
        )
    }

    for (const [index, locale] of i18n.languages.entries()) {
        const site = siteCatalogs[index]
        const siteMissing = missingKeys(canonicalSite, site)
        const problems = [
            ...(site ? [] : ['no site copy: this locale bundle has no public copy']),
            ...siteMissing.map(key => `missing site-copy key: ${key}`),
        ]
        announce(
            locale,
            `site-copy ${canonicalSite.length - siteMissing.length}/${canonicalSite.length}`,
            problems
        )
    }

    // Public-page copy and comparison texts: one lazy module per locale,
    // checked with the same union-of-keys parity over all eight languages.
    await Promise.all([
        ...i18n.languages.map(locale => preloadPublicCopy(locale)),
        ...i18n.languages.map(locale => preloadAlternativesTexts(locale)),
    ])
    const publicCatalogs = i18n.languages.map(locale => peekPublicCopy(locale))
    const canonicalPublic = unionKeys(publicCatalogs)
    const altCatalogs = i18n.languages.map(locale => peekAlternativesTexts(locale))
    const canonicalAlt = [
        ...new Set(altCatalogs.flatMap(catalog => flattenAltKeys(catalog))),
    ].sort()
    for (const [index, locale] of i18n.languages.entries()) {
        const pub = publicCatalogs[index]
        const pubMissing = missingKeys(canonicalPublic, pub)
        const alt = altCatalogs[index]
        const altMissing = canonicalAlt.filter(key => !new Set(flattenAltKeys(alt)).has(key))
        const problems = [
            ...(pub ? [] : ['no public copy: this locale has no public-page copy']),
            ...pubMissing.map(key => `missing public-copy key: ${key}`),
            ...(alt ? [] : ['no alternatives copy: this locale has no comparison texts']),
            ...altMissing.map(key => `missing alternatives-copy key: ${key}`),
        ]
        announce(
            locale,
            `public-copy ${canonicalPublic.length - pubMissing.length}/${canonicalPublic.length}  ` +
                `alternatives-copy ${canonicalAlt.length - altMissing.length}/${canonicalAlt.length}`,
            problems
        )
    }
}

/** Leaf paths of a comparison-texts module, array elements included by index. */
export function flattenAltKeys(value: unknown, prefix = ''): string[] {
    if (value === undefined || value === null) return []
    if (Array.isArray(value))
        return value.flatMap((entry, index) =>
            flattenAltKeys(entry, prefix ? `${prefix}[${index}]` : `[${index}]`)
        )
    if (typeof value !== 'object') return [prefix]
    return Object.entries(value)
        .filter(([, entry]) => entry !== undefined)
        .flatMap(([key, entry]) => flattenAltKeys(entry, prefix ? `${prefix}.${key}` : key))
        .sort()
}

/**
 * Editorial MDX parity: every English blog, features and alternatives page
 * needs a `<locale>.mdx` sibling in every prefixed locale, and a localized
 * file with no English page translates nothing.
 */
async function checkEditorialFiles() {
    for (const locale of translatedLocales) {
        const problems: string[] = []
        let total = 0
        for (const section of ['blog', 'features', 'alternatives'] as const) {
            const dir = path.join(appRoot, 'content', section)
            const english = collectDocsSlugs(dir)
            total += english.length
            const files = collectLocalizedDocsFiles(locale, dir)
            const { missing, orphans } = compareSlugs(
                english,
                files.map(file => file.slug)
            )
            problems.push(
                ...missing.map(slug => `missing ${section}/${slug}.${locale}.mdx`),
                ...orphans.map(
                    slug => `localized ${section}/${slug}.${locale}.mdx has no English page`
                )
            )
            for (const file of files) {
                const body = await readFile(file.file, 'utf8')
                if (!body.startsWith('---\n'))
                    problems.push(`no frontmatter: ${path.relative(appRoot, file.file)}`)
                if (/[\u2014\u2013]/.test(body))
                    problems.push(`em/en dash in prose: ${path.relative(appRoot, file.file)}`)
            }
        }
        announce(locale, `editorial ${total - problems.length}/${total}`, problems)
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

/** `meta.<locale>.json`, the sidebar of one language; `meta.json` is English. */
function sidebarLocaleOf(name: string): string | undefined {
    if (!name.startsWith('meta.') || !name.endsWith('.json')) return undefined
    return parseLocale(name.slice('meta.'.length, -'.json'.length))
}

/**
 * Directories whose sidebar is translated.
 *
 * A folder joins the check when it carries a `meta.<locale>.json` in any
 * language, so the seven files are discovered together: deleting one of them —
 * French included — leaves the folder in the check and fails by name, where
 * anchoring on French alone quietly shrank the list and called the result
 * complete. A folder with no localized sidebar at all is a section with nothing
 * to translate there (`(guides)/(studio)` takes its labels from the translated
 * page frontmatter), so presence is the declaration.
 */
async function sidebarFolders(directory: string = contentDir): Promise<string[]> {
    const folders: string[] = []
    for (const entry of await readdir(directory, { withFileTypes: true })) {
        if (!entry.isDirectory()) continue
        const child = path.join(directory, entry.name)
        const names = await readdir(child)
        if (names.some(name => sidebarLocaleOf(name))) folders.push(child)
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
    await checkEditorialFiles()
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
