import {
    assistantMemoryLimitRanges,
    type AssistantMemoryLimits,
    type AssistantMemoryTopic,
} from './assistant-memory'
import { projectGuidelineLimitRanges } from './project-guidelines'

/**
 * Form state, validation and payload builders for installation assistant settings and personal
 * memory, shared between Studio and the phone app.
 */

const arabicDigitZero = 0x0660
const persianDigitZero = 0x06f0

/** Turns Arabic-Indic and extended Arabic-Indic digits into ASCII digits before parsing. */
export function normalizeLocalizedDigits(text: string): string {
    return text.replace(/[\u0660-\u0669\u06f0-\u06f9]/g, digit => {
        const code = digit.codePointAt(0) ?? 0
        const zero = code >= persianDigitZero ? persianDigitZero : arabicDigitZero
        return String(code - zero)
    })
}

const pinnedNumberingSystems: Readonly<Record<string, string>> = {
    ar: 'arab',
    fa: 'arabext',
    ur: 'latn',
}

/** Parses a number typed with the locale's digits, grouping and decimal marks. */
export function parseLocalizedNumberInput(text: string, locale: string): number {
    const base = locale.split('-')[0] ?? locale
    const numberingSystem = pinnedNumberingSystems[base] ?? 'latn'
    const parts = new Intl.NumberFormat(locale, { numberingSystem }).formatToParts(12345.6)
    const group = parts.find(part => part.type === 'group')?.value ?? ','
    const decimal = parts.find(part => part.type === 'decimal')?.value ?? '.'
    const normalized = normalizeLocalizedDigits(text)
        .trim()
        .replace(/[\s\u00a0\u202f]/g, '')
        .split(group)
        .join('')
        .replace(decimal, '.')
    if (!/^\d*(\.\d*)?$/.test(normalized) || normalized === '' || normalized === '.')
        return Number.NaN
    return Number(normalized)
}

function sameOrigin(left: string, right: string): boolean {
    try {
        return new URL(left.trim()).origin === new URL(right.trim()).origin
    } catch {
        return false
    }
}

function parsePlainInteger(raw: string): number | undefined {
    const normalized = normalizeLocalizedDigits(raw).trim()
    if (!/^\d+$/.test(normalized)) return undefined
    const parsed = Number.parseInt(normalized, 10)
    return Number.isSafeInteger(parsed) ? parsed : undefined
}

// --- Assistant usage budgets ---

export const assistantBudgetCapKeys = [
    'monthlyInstallationTokenCap',
    'monthlyUserTokenCap',
    'perRunTokenCap',
    'monthlyImageGenerationCap',
] as const

export type AssistantBudgetCapKey = (typeof assistantBudgetCapKeys)[number]

export type AssistantBudgetCaps = Readonly<Record<AssistantBudgetCapKey, number | null>>
export type AssistantBudgetCapFields = Readonly<Record<AssistantBudgetCapKey, string>>

export interface AssistantUsagePerson {
    readonly userId: string
    readonly name: string | null
    readonly inputTokens: number
    readonly outputTokens: number
    readonly totalTokens: number
    readonly events: number
}

/** Display name for one per-person usage row, never falling back to a raw user ID. */
export function assistantUsagePersonName(
    person: Pick<AssistantUsagePerson, 'name'>,
    formerLabel: string
): string {
    const trimmed = person.name?.trim() ?? ''
    return trimmed === '' ? formerLabel : trimmed
}

export function budgetCapText(value: number | null): string {
    return value === null ? '' : String(value)
}

export function budgetCapFieldsFromSaved(caps: AssistantBudgetCaps): AssistantBudgetCapFields {
    return {
        monthlyInstallationTokenCap: budgetCapText(caps.monthlyInstallationTokenCap),
        monthlyUserTokenCap: budgetCapText(caps.monthlyUserTokenCap),
        perRunTokenCap: budgetCapText(caps.perRunTokenCap),
        monthlyImageGenerationCap: budgetCapText(caps.monthlyImageGenerationCap),
    }
}

/** A blank field means no limit. Anything else must be a whole number of 1 or more. */
export function parseAssistantBudgetCap(
    text: string,
    locale: string,
    parseNumber: (value: string, locale: string) => number = parseLocalizedNumberInput
): number | null | undefined {
    if (text.trim() === '') return null
    const parsed = parseNumber(text, locale)
    if (!Number.isSafeInteger(parsed) || parsed < 1) return undefined
    return parsed
}

/** The budgets payload for the typed cap fields, or undefined while any field is invalid. */
export function assistantBudgetsInputFromCaps(
    caps: AssistantBudgetCapFields,
    locale: string,
    parseNumber: (value: string, locale: string) => number = parseLocalizedNumberInput
): AssistantBudgetCaps | undefined {
    const parsed = assistantBudgetCapKeys.map(key =>
        parseAssistantBudgetCap(caps[key], locale, parseNumber)
    )
    if (parsed.some(value => value === undefined)) return undefined
    return {
        monthlyInstallationTokenCap: parsed[0] ?? null,
        monthlyUserTokenCap: parsed[1] ?? null,
        perRunTokenCap: parsed[2] ?? null,
        monthlyImageGenerationCap: parsed[3] ?? null,
    }
}

export function sortAssistantUsagePeople<T extends AssistantUsagePerson>(
    perUser: readonly T[]
): T[] {
    return [...perUser].sort(
        (left, right) =>
            right.totalTokens - left.totalTokens ||
            right.events - left.events ||
            left.userId.localeCompare(right.userId)
    )
}

// --- Dictation / transcription ---

export const transcriptionProviders = ['openai-compatible', 'openai', 'groq', 'mistral'] as const
export type TranscriptionProvider = (typeof transcriptionProviders)[number]

export const transcriptionMaxSecondsRange = { minimum: 10, maximum: 600 } as const

/** Native names of dictation languages; an empty code means auto-detect. */
export const transcriptionLanguages = [
    { code: '', nativeName: '' },
    { code: 'en', nativeName: 'English' },
    { code: 'fr', nativeName: 'Français' },
    { code: 'es', nativeName: 'Español' },
    { code: 'de', nativeName: 'Deutsch' },
    { code: 'it', nativeName: 'Italiano' },
    { code: 'pt', nativeName: 'Português' },
    { code: 'nl', nativeName: 'Nederlands' },
    { code: 'pl', nativeName: 'Polski' },
    { code: 'ja', nativeName: '日本語' },
    { code: 'zh', nativeName: '中文' },
    { code: 'ko', nativeName: '한국어' },
    { code: 'ar', nativeName: 'العربية' },
    { code: 'ru', nativeName: 'Русский' },
    { code: 'tr', nativeName: 'Türkçe' },
] as const

export interface TranscriptionSettingsRecord {
    readonly enabled: boolean
    readonly provider: TranscriptionProvider
    readonly baseUrl: string
    readonly model: string
    readonly maxSeconds: number
    readonly language?: string
    readonly vocabulary?: string
    readonly hasApiKey: boolean
    readonly source: 'database' | 'deployment' | 'none'
}

export interface TranscriptionFormState {
    readonly enabled: boolean
    readonly provider: TranscriptionProvider
    readonly baseUrl: string
    readonly model: string
    readonly maxSeconds: string
    readonly language: string
    readonly vocabulary: string
    /** Undefined keeps the stored key, null removes it. */
    readonly apiKey: string | null | undefined
}

export interface TranscriptionSettingsPayload {
    readonly enabled: boolean
    readonly provider: TranscriptionProvider
    readonly baseUrl: string
    readonly model: string
    readonly maxSeconds: number
    readonly language: string
    readonly vocabulary: string
    readonly apiKey?: string | null
}

export function transcriptionFormStart(
    saved: Pick<
        TranscriptionSettingsRecord,
        'enabled' | 'provider' | 'baseUrl' | 'model' | 'maxSeconds' | 'language' | 'vocabulary'
    >
): TranscriptionFormState {
    return {
        enabled: saved.enabled,
        provider: saved.provider,
        baseUrl: saved.baseUrl,
        model: saved.model,
        maxSeconds: String(saved.maxSeconds),
        language: saved.language ?? '',
        vocabulary: saved.vocabulary ?? '',
        apiKey: undefined,
    }
}

/** Whether the saved transcription key still applies: never follows another provider or origin. */
export function transcriptionKeepsKey(
    form: Pick<TranscriptionFormState, 'provider' | 'baseUrl' | 'apiKey'>,
    saved: Pick<TranscriptionSettingsRecord, 'provider' | 'baseUrl' | 'hasApiKey'>
): boolean {
    return (
        saved.hasApiKey &&
        form.apiKey !== null &&
        form.provider === saved.provider &&
        (form.provider !== 'openai-compatible' || sameOrigin(form.baseUrl, saved.baseUrl))
    )
}

export function transcriptionCanQueryModels(options: {
    readonly provider: TranscriptionProvider
    readonly baseUrl: string
    readonly apiKey: string | null | undefined
    readonly keyKept: boolean
}): boolean {
    if (options.provider === 'openai-compatible') {
        return /^https?:\/\/.+/i.test(options.baseUrl.trim())
    }
    return options.keyKept || (typeof options.apiKey === 'string' && options.apiKey.trim() !== '')
}

export function parseTranscriptionMaxSeconds(raw: string): number | undefined {
    const parsed = parsePlainInteger(raw)
    if (
        parsed === undefined ||
        parsed < transcriptionMaxSecondsRange.minimum ||
        parsed > transcriptionMaxSecondsRange.maximum
    )
        return undefined
    return parsed
}

export function transcriptionFormDirty(
    form: TranscriptionFormState,
    saved: Pick<
        TranscriptionSettingsRecord,
        'enabled' | 'provider' | 'baseUrl' | 'model' | 'maxSeconds' | 'language' | 'vocabulary'
    >
): boolean {
    const initial = transcriptionFormStart(saved)
    return (
        form.enabled !== initial.enabled ||
        form.provider !== initial.provider ||
        form.baseUrl !== initial.baseUrl ||
        form.model !== initial.model ||
        form.maxSeconds !== initial.maxSeconds ||
        form.language !== initial.language ||
        form.vocabulary !== initial.vocabulary ||
        form.apiKey !== undefined
    )
}

export function transcriptionPayload(
    form: TranscriptionFormState,
    fallbackMaxSeconds: number
): TranscriptionSettingsPayload {
    const { apiKey, maxSeconds: rawMaxSeconds, ...rest } = form
    const parsed = parseTranscriptionMaxSeconds(rawMaxSeconds)
    return {
        ...rest,
        maxSeconds: parsed ?? fallbackMaxSeconds,
        ...(apiKey === undefined ? {} : { apiKey }),
    }
}

// --- Assistant web search ---

export const webSearchProviders = ['tinyfish', 'searxng'] as const
export type WebSearchProvider = (typeof webSearchProviders)[number]

export const webSearchBudgetRange = { minimum: 1, maximum: 10_000 } as const

export interface WebSearchSettingsRecord {
    readonly provider: WebSearchProvider
    readonly searxngUrl: string
    readonly searchesPerDay: number
    readonly pageReadsPerDay: number
    readonly hasApiKey: boolean
    readonly ready: boolean
    readonly source: 'database' | 'deployment' | 'none'
}

export interface WebSearchFormState {
    readonly provider: WebSearchProvider
    readonly searxngUrl: string
    readonly searchesPerDay: string
    readonly pageReadsPerDay: string
    /** Undefined keeps the stored key, null removes it. */
    readonly apiKey: string | null | undefined
}

export interface WebSearchSettingsPayload {
    readonly provider: WebSearchProvider
    readonly searxngUrl: string
    readonly searchesPerDay: number
    readonly pageReadsPerDay: number
    readonly apiKey?: string | null
}

export function webSearchFormStart(
    saved: Pick<
        WebSearchSettingsRecord,
        'provider' | 'searxngUrl' | 'searchesPerDay' | 'pageReadsPerDay'
    >
): WebSearchFormState {
    return {
        provider: saved.provider,
        searxngUrl: saved.searxngUrl,
        searchesPerDay: String(saved.searchesPerDay),
        pageReadsPerDay: String(saved.pageReadsPerDay),
        apiKey: undefined,
    }
}

export function webSearchKeepsKey(
    form: Pick<WebSearchFormState, 'apiKey'>,
    saved: Pick<WebSearchSettingsRecord, 'hasApiKey'>
): boolean {
    return saved.hasApiKey && form.apiKey !== null
}

export function parseWebSearchBudget(raw: string): number | undefined {
    const parsed = parsePlainInteger(raw)
    if (
        parsed === undefined ||
        parsed < webSearchBudgetRange.minimum ||
        parsed > webSearchBudgetRange.maximum
    )
        return undefined
    return parsed
}

export function webSearchCanTest(
    form: Pick<WebSearchFormState, 'provider' | 'searxngUrl' | 'apiKey'>,
    keyKept: boolean
): boolean {
    return form.provider === 'tinyfish'
        ? keyKept || (typeof form.apiKey === 'string' && form.apiKey.trim() !== '')
        : form.searxngUrl.trim() !== ''
}

export function webSearchFormDirty(
    form: WebSearchFormState,
    saved: Pick<
        WebSearchSettingsRecord,
        'provider' | 'searxngUrl' | 'searchesPerDay' | 'pageReadsPerDay'
    >
): boolean {
    const initial = webSearchFormStart(saved)
    return (
        form.provider !== initial.provider ||
        form.searxngUrl !== initial.searxngUrl ||
        form.searchesPerDay !== initial.searchesPerDay ||
        form.pageReadsPerDay !== initial.pageReadsPerDay ||
        form.apiKey !== undefined
    )
}

export function webSearchPayload(
    form: WebSearchFormState,
    saved: Pick<WebSearchSettingsRecord, 'searchesPerDay' | 'pageReadsPerDay'>
): WebSearchSettingsPayload {
    const { apiKey, searchesPerDay: rawSearches, pageReadsPerDay: rawReads, ...rest } = form
    return {
        ...rest,
        searchesPerDay: parseWebSearchBudget(rawSearches) ?? saved.searchesPerDay,
        pageReadsPerDay: parseWebSearchBudget(rawReads) ?? saved.pageReadsPerDay,
        ...(apiKey === undefined ? {} : { apiKey }),
    }
}

// --- Installation memory limits & project guideline limits ---

export const assistantMemoryLimitKeys = [
    'maxEntriesAllProjects',
    'maxEntriesPerProject',
    'maxCharactersAllProjects',
    'maxCharactersPerProject',
] as const

export type AssistantMemoryLimitKey = (typeof assistantMemoryLimitKeys)[number]

export function parseBoundedWholeNumber(
    raw: string,
    range: { readonly minimum: number; readonly maximum: number },
    locale: string,
    parseNumber: (value: string, locale: string) => number = parseLocalizedNumberInput
): number | undefined {
    const trimmed = raw.trim()
    if (trimmed === '') return undefined
    const parsed = parseNumber(trimmed, locale)
    if (!Number.isFinite(parsed)) return undefined
    const truncated = Math.trunc(parsed)
    return truncated >= range.minimum && truncated <= range.maximum ? truncated : undefined
}

export function parseAssistantMemoryLimits(
    values: Readonly<Record<AssistantMemoryLimitKey, string>>,
    locale: string,
    parseNumber: (value: string, locale: string) => number = parseLocalizedNumberInput
): Record<AssistantMemoryLimitKey, number | undefined> {
    return {
        maxEntriesAllProjects: parseBoundedWholeNumber(
            values.maxEntriesAllProjects,
            assistantMemoryLimitRanges.maxEntriesAllProjects,
            locale,
            parseNumber
        ),
        maxEntriesPerProject: parseBoundedWholeNumber(
            values.maxEntriesPerProject,
            assistantMemoryLimitRanges.maxEntriesPerProject,
            locale,
            parseNumber
        ),
        maxCharactersAllProjects: parseBoundedWholeNumber(
            values.maxCharactersAllProjects,
            assistantMemoryLimitRanges.maxCharactersAllProjects,
            locale,
            parseNumber
        ),
        maxCharactersPerProject: parseBoundedWholeNumber(
            values.maxCharactersPerProject,
            assistantMemoryLimitRanges.maxCharactersPerProject,
            locale,
            parseNumber
        ),
    }
}

export function assistantMemoryLimitsFromParsed(
    parsed: Readonly<Record<AssistantMemoryLimitKey, number | undefined>>
): AssistantMemoryLimits | undefined {
    if (
        parsed.maxEntriesAllProjects === undefined ||
        parsed.maxEntriesPerProject === undefined ||
        parsed.maxCharactersAllProjects === undefined ||
        parsed.maxCharactersPerProject === undefined
    )
        return undefined
    return {
        maxEntriesAllProjects: parsed.maxEntriesAllProjects,
        maxEntriesPerProject: parsed.maxEntriesPerProject,
        maxCharactersAllProjects: parsed.maxCharactersAllProjects,
        maxCharactersPerProject: parsed.maxCharactersPerProject,
    }
}

export function parseProjectGuidelineLimits(
    values: { readonly maxEntries: string; readonly maxCharacters: string },
    locale: string,
    parseNumber: (value: string, locale: string) => number = parseLocalizedNumberInput
): { readonly maxEntries: number | undefined; readonly maxCharacters: number | undefined } {
    return {
        maxEntries: parseBoundedWholeNumber(
            values.maxEntries,
            projectGuidelineLimitRanges.maxEntries,
            locale,
            parseNumber
        ),
        maxCharacters: parseBoundedWholeNumber(
            values.maxCharacters,
            projectGuidelineLimitRanges.maxCharacters,
            locale,
            parseNumber
        ),
    }
}

// --- Personal memory grouping, guidance and export ---

export const assistantMemoryAllProjectsScope = 'all'

export interface ExportableAssistantMemory {
    readonly projectId: string | null
    readonly projectName: string | null
    readonly topic: AssistantMemoryTopic
    readonly statement: string
    readonly channels: readonly { readonly name: string }[] | null
    readonly expiresAt: number | null
}

/** Groups saved preferences by scope, keeping all-projects entries first. */
export function groupAssistantMemoriesByScope<T extends { readonly projectId: string | null }>(
    entries: readonly T[]
): [string, T[]][] {
    const byScope = new Map<string, T[]>()
    for (const entry of entries) {
        const key = entry.projectId ?? assistantMemoryAllProjectsScope
        byScope.set(key, [...(byScope.get(key) ?? []), entry])
    }
    return [...byScope.entries()].sort(([left], [right]) =>
        left === assistantMemoryAllProjectsScope
            ? -1
            : right === assistantMemoryAllProjectsScope
              ? 1
              : 0
    )
}

export type MemoryInstallationGuidance =
    | 'description'
    | 'installation-admin-link'
    | 'installation-short'

/**
 * Which guidance the personal memory switch shows (GH #196): the usual description, or the
 * reason the switch is off plus, for an administrator only, the way to the installation switch.
 */
export function memoryInstallationGuidance(input: {
    readonly installationOff: boolean
    readonly isInstanceAdmin: boolean
}): MemoryInstallationGuidance {
    if (!input.installationOff) return 'description'
    return input.isInstanceAdmin ? 'installation-admin-link' : 'installation-short'
}

export interface AssistantMemoryExportLabels {
    readonly title: string
    readonly downloaded: (date: string) => string
    readonly scopeAll: string
    readonly scopeProject: (project: string) => string
    readonly topicLabel: (topic: AssistantMemoryTopic) => string
    readonly until: (date: string) => string
    readonly formatDate: (value: number) => string
    readonly now: number
}

/** Plain text copy of saved preferences, grouped by scope, in the reader's language. */
export function formatAssistantMemoryExport(
    entries: readonly ExportableAssistantMemory[],
    labels: AssistantMemoryExportLabels
): string {
    const lines = [labels.title, labels.downloaded(labels.formatDate(labels.now)), '']
    for (const [key, group] of groupAssistantMemoriesByScope(entries)) {
        lines.push(
            key === assistantMemoryAllProjectsScope
                ? labels.scopeAll
                : labels.scopeProject(group[0]?.projectName ?? key)
        )
        for (const entry of group) {
            const details = [
                labels.topicLabel(entry.topic),
                ...(entry.channels === null || entry.channels.length === 0
                    ? []
                    : [entry.channels.map(channel => channel.name).join(', ')]),
                ...(entry.expiresAt === null
                    ? []
                    : [labels.until(labels.formatDate(entry.expiresAt))]),
            ].join(', ')
            lines.push(`- ${entry.statement} (${details})`)
        }
        lines.push('')
    }
    return lines.join('\n')
}
