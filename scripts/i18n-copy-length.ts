import { spawnSync } from 'node:child_process'
import { resolve } from 'node:path'

import { extractMessageStrings } from './i18n-vocabulary'

interface InlangSettings {
    baseLocale: string
    locales: string[]
}

export type MessageCatalog = Record<string, unknown>

/**
 * Minimum-copy length budgets for Studio messages, measured on each locale
 * catalog as written (placeholders counted as written, longest plural branch
 * per key). Titles, labels and buttons stay short. Descriptions, hints and
 * empty states get about one short sentence. Everything else sits between.
 * Non-base locales get a 1.35x factor over the English budget, because the
 * same sentence runs longer in fr, es, de and it. Detail that needs more room
 * belongs in an info tooltip or a disclosure (DESIGN.md, "Minimum copy"),
 * not in a longer string.
 */
export const COPY_LENGTH_BUDGETS = {
    short: 50,
    long: 120,
    default: 100,
} as const

export type CopyLengthRole = keyof typeof COPY_LENGTH_BUDGETS

export const COPY_LENGTH_LOCALE_FACTOR = 1.35

/** Final key segments with the short budget (labels, titles, buttons). */
export const SHORT_SEGMENTS = new Set(['title', 'label', 'button', 'tab', 'heading', 'tip'])

/** Final key segments with the long budget (about one short sentence). */
export const LONG_SEGMENTS = new Set([
    'description',
    'hint',
    'help',
    'note',
    'body',
    'explanation',
    'empty',
    'notice',
    'summary',
    'caption',
    'intro',
    'warning',
    'message',
])

/** Segment sets that count as known roles for the unknown-suffix check. */
export const ROLE_SEGMENTS = new Set([...SHORT_SEGMENTS, ...LONG_SEGMENTS])

export function finalSegment(key: string): string {
    const index = key.lastIndexOf('_')
    return index < 0 ? key : key.slice(index + 1)
}

export function classifyCopyRole(key: string): CopyLengthRole {
    const segment = finalSegment(key)
    if (SHORT_SEGMENTS.has(segment)) return 'short'
    if (LONG_SEGMENTS.has(segment)) return 'long'
    return 'default'
}

export function copyLengthBudget(key: string, locale = 'en', baseLocale = 'en'): number {
    const budget = COPY_LENGTH_BUDGETS[classifyCopyRole(key)]
    if (locale === baseLocale) return budget
    return Math.floor(budget * COPY_LENGTH_LOCALE_FACTOR)
}

/** Longest branch of a message, or 0 when the value holds no text. */
export function longestMessageLength(value: unknown): number {
    let longest = 0
    for (const text of extractMessageStrings(value)) {
        if (text.length > longest) longest = text.length
    }
    return longest
}

/**
 * The baseline records the exact longest-branch length of every key that is
 * over budget today, per locale. It may only shrink: a key that becomes new,
 * grows, or fits the budget again fails until the copy is shortened or the
 * baseline is refreshed on purpose with --update-baseline. CI additionally
 * runs --compare-base, which fails when a baseline entry grows or a new key
 * appears in the baseline compared with the merge base, so refreshing the
 * baseline locally cannot turn a real regression green.
 */
export type CopyLengthBaseline = Readonly<Record<string, number>>
export type CopyLengthBaselines = Readonly<Record<string, CopyLengthBaseline>>

export interface CopyLengthViolation {
    locale: string
    key: string
    length: number
    budget: number
    baselineLength: number | null
    reason: 'over-budget' | 'stale-baseline'
}

export interface BaselineGrowthViolation {
    locale: string
    key: string
    length: number
    baseLength: number | null
    kind: 'grew' | 'new'
}

export function buildBaseline(
    catalog: MessageCatalog,
    locale = 'en',
    baseLocale = 'en'
): Record<string, number> {
    const baseline: Record<string, number> = {}
    for (const key of Object.keys(catalog).toSorted()) {
        if (key === '$schema') continue
        const length = longestMessageLength(catalog[key])
        if (length > copyLengthBudget(key, locale, baseLocale)) baseline[key] = length
    }
    return baseline
}

export function findCopyLengthViolations(
    catalog: MessageCatalog,
    baseline: CopyLengthBaseline,
    locale = 'en',
    baseLocale = 'en'
): CopyLengthViolation[] {
    const violations: CopyLengthViolation[] = []
    for (const key of Object.keys(catalog)) {
        if (key === '$schema') continue
        const budget = copyLengthBudget(key, locale, baseLocale)
        const length = longestMessageLength(catalog[key])
        const baselineLength = baseline[key] ?? null
        if (length > budget && baselineLength !== length) {
            violations.push({ locale, key, length, budget, baselineLength, reason: 'over-budget' })
        } else if (length <= budget && baselineLength !== null) {
            violations.push({
                locale,
                key,
                length,
                budget,
                baselineLength,
                reason: 'stale-baseline',
            })
        }
    }
    for (const [key, baselineLength] of Object.entries(baseline)) {
        if (key === '$schema' || Object.hasOwn(catalog, key)) continue
        violations.push({
            locale,
            key,
            length: 0,
            budget: copyLengthBudget(key, locale, baseLocale),
            baselineLength,
            reason: 'stale-baseline',
        })
    }
    return violations.toSorted((a, b) => a.key.localeCompare(b.key))
}

/** Baseline entries that grew or appeared compared with the base ref. */
export function findBaselineGrowth(
    current: CopyLengthBaseline,
    base: CopyLengthBaseline,
    locale = 'en'
): BaselineGrowthViolation[] {
    const violations: BaselineGrowthViolation[] = []
    for (const [key, length] of Object.entries(current)) {
        const baseLength = base[key] ?? null
        if (baseLength === null) {
            violations.push({ locale, key, length, baseLength, kind: 'new' })
        } else if (length > baseLength) {
            violations.push({ locale, key, length, baseLength, kind: 'grew' })
        }
    }
    return violations.toSorted((a, b) => a.key.localeCompare(b.key))
}

/**
 * New keys whose final segment is neither a known role segment nor a segment
 * present in the base catalog. Those keys need an explicit role (title,
 * description, hint and so on) instead of silently taking the default budget.
 */
export function findUnknownSuffixKeys(
    catalog: MessageCatalog,
    baseCatalog: MessageCatalog
): string[] {
    const baseSegments = new Set(Object.keys(baseCatalog).map(finalSegment))
    const unknown: string[] = []
    for (const key of Object.keys(catalog)) {
        if (key === '$schema' || Object.hasOwn(baseCatalog, key)) continue
        const segment = finalSegment(key)
        if (!ROLE_SEGMENTS.has(segment) && !baseSegments.has(segment)) unknown.push(key)
    }
    return unknown.toSorted()
}

/** Accepts the per-locale shape and the legacy flat (en only) shape. */
export function normalizeBaselines(raw: unknown): Record<string, Record<string, number>> {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return {}
    const entries = Object.entries(raw as Record<string, unknown>)
    if (entries.every(([, value]) => typeof value === 'number')) {
        return { en: raw as Record<string, number> }
    }
    const baselines: Record<string, Record<string, number>> = {}
    for (const [locale, value] of entries) {
        if (value !== null && typeof value === 'object' && !Array.isArray(value)) {
            baselines[locale] = value as Record<string, number>
        }
    }
    return baselines
}

const rootDirectory = resolve(import.meta.dir, '..')
const webDirectory = resolve(rootDirectory, 'apps/web')
const settingsPath = resolve(webDirectory, 'project.inlang/settings.json')
const messagesDirectory = resolve(webDirectory, 'messages')
const baselinePath = resolve(import.meta.dir, 'i18n-copy-length-baseline.json')
const baselineRepoPath = 'scripts/i18n-copy-length-baseline.json'
const messagesRepoPath = (locale: string) => `apps/web/messages/${locale}.json`

async function readCatalog(locale: string): Promise<MessageCatalog> {
    const path = resolve(messagesDirectory, `${locale}.json`)
    const value = await Bun.file(path).json()
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Localization catalog must be a JSON object: ${path}`)
    }
    return value as MessageCatalog
}

function gitShow(ref: string, repoPath: string): string | null {
    const result = spawnSync('git', ['show', `${ref}:${repoPath}`], {
        cwd: rootDirectory,
        encoding: 'utf8',
    })
    if (result.status !== 0) return null
    return result.stdout
}

function catalogAtRef(ref: string, locale: string): MessageCatalog {
    const text = gitShow(ref, messagesRepoPath(locale))
    if (text === null) {
        throw new Error(
            `Cannot read ${messagesRepoPath(locale)} at ${ref}; fetch the base ref first`
        )
    }
    return JSON.parse(text) as MessageCatalog
}

/** The catalog at the ref, or null when the locale did not exist there yet. */
function catalogAtRefIfPresent(ref: string, locale: string): MessageCatalog | null {
    const text = gitShow(ref, messagesRepoPath(locale))
    return text === null ? null : (JSON.parse(text) as MessageCatalog)
}

function baselineAtRef(
    ref: string,
    locale: string,
    baseCatalog: MessageCatalog,
    baseLocale: string
): Record<string, number> {
    const text = gitShow(ref, baselineRepoPath)
    if (text === null) return buildBaseline(baseCatalog, locale, baseLocale)
    return normalizeBaselines(JSON.parse(text))[locale] ?? {}
}

function compareBaseValue(argv: string[]): string | null {
    const index = argv.indexOf('--compare-base')
    if (index < 0) return null
    const value = argv[index + 1]
    if (value === undefined || value.startsWith('--')) {
        throw new Error('--compare-base needs a git ref argument')
    }
    return value
}

async function main() {
    const settings = (await Bun.file(settingsPath).json()) as InlangSettings
    const { baseLocale, locales } = settings
    const catalogs = new Map<string, MessageCatalog>()
    for (const locale of locales) catalogs.set(locale, await readCatalog(locale))

    if (process.argv.includes('--update-baseline')) {
        const baselines: Record<string, Record<string, number>> = {}
        for (const locale of locales) {
            baselines[locale] = buildBaseline(
                catalogs.get(locale) as MessageCatalog,
                locale,
                baseLocale
            )
        }
        await Bun.write(baselinePath, `${JSON.stringify(baselines, null, 4)}\n`)
        for (const locale of locales) {
            console.log(
                `i18n copy length baseline (${locale}): ${Object.keys(baselines[locale] as Record<string, number>).length} over-budget keys`
            )
        }
        return
    }

    const baselines = normalizeBaselines(await Bun.file(baselinePath).json())
    const compareRef = compareBaseValue(process.argv)
    const violations: CopyLengthViolation[] = []
    const growth: BaselineGrowthViolation[] = []
    const unknownSuffix: { locale: string; key: string }[] = []

    console.log(
        `i18n copy length (base locale: ${baseLocale}, en budgets: short ${COPY_LENGTH_BUDGETS.short}, long ${COPY_LENGTH_BUDGETS.long}, default ${COPY_LENGTH_BUDGETS.default}, other locales x${COPY_LENGTH_LOCALE_FACTOR})`
    )
    for (const locale of locales) {
        const catalog = catalogs.get(locale) as MessageCatalog
        const baseline = baselines[locale] ?? {}
        const localeViolations = findCopyLengthViolations(catalog, baseline, locale, baseLocale)
        violations.push(...localeViolations)
        let extra = ''
        if (compareRef !== null) {
            // A locale added after the base ref (for example `pt`) has no catalog
            // or baseline there: its baseline starts empty, and new-key suffixes
            // are judged against the base locale catalog at the ref.
            const baseCatalog = catalogAtRefIfPresent(compareRef, locale)
            const baseBaseline =
                baseCatalog === null
                    ? {}
                    : baselineAtRef(compareRef, locale, baseCatalog, baseLocale)
            const localeGrowth = findBaselineGrowth(baseline, baseBaseline, locale)
            growth.push(...localeGrowth)
            const localeUnknown = findUnknownSuffixKeys(
                catalog,
                baseCatalog ?? catalogAtRef(compareRef, baseLocale)
            )
            unknownSuffix.push(...localeUnknown.map(key => ({ locale, key })))
            extra = `, baseline growth: ${localeGrowth.length}, unknown suffix keys: ${localeUnknown.length} (base: ${compareRef})`
        }
        console.log(
            `- ${locale}: ${localeViolations.length} violation(s), baseline: ${Object.keys(baseline).length} keys${extra}`
        )
        for (const violation of localeViolations) {
            if (violation.reason === 'stale-baseline') {
                console.log(
                    `  ${violation.key}: baseline ${violation.baselineLength} is stale (now ${violation.length}, budget ${violation.budget}); shrink the baseline with --update-baseline`
                )
            } else {
                console.log(
                    `  ${violation.key}: ${violation.length} chars over ${violation.budget} budget` +
                        (violation.baselineLength === null
                            ? ' (new)'
                            : ` (baseline ${violation.baselineLength})`)
                )
            }
        }
    }
    for (const item of growth) {
        console.log(
            `  [${item.locale}] ${item.key}: baseline ${item.kind} (${item.length}` +
                (item.baseLength === null ? ', no base entry' : `, base ${item.baseLength}`) +
                '); shorten the copy instead of growing the baseline'
        )
    }
    for (const item of unknownSuffix) {
        console.log(
            `  [${item.locale}] ${item.key}: new key with unknown suffix "${finalSegment(item.key)}"; use a known role suffix`
        )
    }
    const total = violations.length + growth.length + unknownSuffix.length
    if (total > 0) {
        throw new Error(
            `Studio messages exceed copy-length budgets in ${total} case(s); shorten the copy or update the baseline on purpose`
        )
    }
    console.log('i18n copy length passed')
}

if (import.meta.main) {
    await main()
}
