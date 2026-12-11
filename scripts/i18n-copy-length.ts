import { resolve } from 'node:path'

import { extractMessageStrings } from './i18n-vocabulary'

interface InlangSettings {
    baseLocale: string
    locales: string[]
}

export type MessageCatalog = Record<string, unknown>

/**
 * Minimum-copy length budgets for Studio messages, measured on the English
 * source as written (placeholders counted as written, longest plural branch
 * per key). Titles, labels and buttons stay short. Descriptions, hints and
 * empty states get about one short sentence. Everything else sits between.
 * Detail that needs more room belongs in an info tooltip or a disclosure
 * (DESIGN.md, "Minimum copy"), not in a longer string.
 */
export const COPY_LENGTH_BUDGETS = {
    short: 50,
    long: 120,
    default: 100,
} as const

export type CopyLengthRole = keyof typeof COPY_LENGTH_BUDGETS

const SHORT_SUFFIXES = ['_title', '_label', '_button', '_tab', '_heading'] as const
const LONG_SUFFIXES = [
    '_description',
    '_hint',
    '_help',
    '_note',
    '_body',
    '_explanation',
    '_empty',
    '_notice',
] as const

export function classifyCopyRole(key: string): CopyLengthRole {
    if (SHORT_SUFFIXES.some(suffix => key.endsWith(suffix))) return 'short'
    if (LONG_SUFFIXES.some(suffix => key.endsWith(suffix))) return 'long'
    return 'default'
}

export function copyLengthBudget(key: string): number {
    return COPY_LENGTH_BUDGETS[classifyCopyRole(key)]
}

/** Longest English branch of a message, or 0 when the value holds no text. */
export function longestMessageLength(value: unknown): number {
    let longest = 0
    for (const text of extractMessageStrings(value)) {
        if (text.length > longest) longest = text.length
    }
    return longest
}

/**
 * The baseline records the exact longest-branch length of every key that is
 * over budget today. It may only shrink: a key that becomes new, grows, or
 * fits the budget again fails until the copy is shortened or the baseline is
 * refreshed on purpose with --update-baseline.
 */
export type CopyLengthBaseline = Readonly<Record<string, number>>

export interface CopyLengthViolation {
    key: string
    length: number
    budget: number
    baselineLength: number | null
    reason: 'over-budget' | 'stale-baseline'
}

export function buildBaseline(catalog: MessageCatalog): Record<string, number> {
    const baseline: Record<string, number> = {}
    for (const key of Object.keys(catalog).toSorted()) {
        if (key === '$schema') continue
        const length = longestMessageLength(catalog[key])
        if (length > copyLengthBudget(key)) baseline[key] = length
    }
    return baseline
}

export function findCopyLengthViolations(
    catalog: MessageCatalog,
    baseline: CopyLengthBaseline
): CopyLengthViolation[] {
    const violations: CopyLengthViolation[] = []
    for (const key of Object.keys(catalog)) {
        if (key === '$schema') continue
        const budget = copyLengthBudget(key)
        const length = longestMessageLength(catalog[key])
        const baselineLength = baseline[key] ?? null
        if (length > budget && baselineLength !== length) {
            violations.push({ key, length, budget, baselineLength, reason: 'over-budget' })
        } else if (length <= budget && baselineLength !== null) {
            violations.push({ key, length, budget, baselineLength, reason: 'stale-baseline' })
        }
    }
    for (const [key, baselineLength] of Object.entries(baseline)) {
        if (key === '$schema' || Object.hasOwn(catalog, key)) continue
        violations.push({
            key,
            length: 0,
            budget: copyLengthBudget(key),
            baselineLength,
            reason: 'stale-baseline',
        })
    }
    return violations.toSorted((a, b) => a.key.localeCompare(b.key))
}

const rootDirectory = resolve(import.meta.dir, '..')
const webDirectory = resolve(rootDirectory, 'apps/web')
const settingsPath = resolve(webDirectory, 'project.inlang/settings.json')
const messagesDirectory = resolve(webDirectory, 'messages')
const baselinePath = resolve(import.meta.dir, 'i18n-copy-length-baseline.json')

async function readCatalog(locale: string): Promise<MessageCatalog> {
    const path = resolve(messagesDirectory, `${locale}.json`)
    const value = await Bun.file(path).json()
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
        throw new Error(`Localization catalog must be a JSON object: ${path}`)
    }
    return value as MessageCatalog
}

async function main() {
    const settings = (await Bun.file(settingsPath).json()) as InlangSettings
    const catalog = await readCatalog(settings.baseLocale)

    if (process.argv.includes('--update-baseline')) {
        const baseline = buildBaseline(catalog)
        await Bun.write(baselinePath, `${JSON.stringify(baseline, null, 4)}\n`)
        console.log(
            `i18n copy length baseline written: ${Object.keys(baseline).length} over-budget keys (${settings.baseLocale})`
        )
        return
    }

    const baseline = (await Bun.file(baselinePath).json()) as CopyLengthBaseline
    const violations = findCopyLengthViolations(catalog, baseline)
    console.log(
        `i18n copy length (base locale: ${settings.baseLocale}, budgets: short ${COPY_LENGTH_BUDGETS.short}, long ${COPY_LENGTH_BUDGETS.long}, default ${COPY_LENGTH_BUDGETS.default}, baseline: ${Object.keys(baseline).length} keys)`
    )
    for (const violation of violations) {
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
    if (violations.length > 0) {
        throw new Error(
            `Studio messages exceed copy-length budgets in ${violations.length} key(s); shorten the copy or update the baseline on purpose`
        )
    }
    console.log('i18n copy length passed')
}

if (import.meta.main) {
    await main()
}
