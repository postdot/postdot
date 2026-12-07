/**
 * Assistant memory of a person's preferences (ADR-106): the shared vocabulary, limits and
 * entry rules used by the API, the Assistant runtime and Studio.
 */

export const assistantMemoryTopics = [
    'language',
    'tone',
    'length',
    'format',
    'audience',
    'channels',
    'scheduling',
    'workflow',
    'other',
] as const
export type AssistantMemoryTopic = (typeof assistantMemoryTopics)[number]

/** Topics that hold one value per scope and channel set: a new entry replaces the old one. */
export const assistantMemorySingleValueTopics: ReadonlySet<AssistantMemoryTopic> = new Set([
    'language',
    'length',
])

export const assistantMemorySources = ['assistant', 'studio', 'api'] as const
export type AssistantMemorySource = (typeof assistantMemorySources)[number]

export type AssistantMemoryScope = 'all_projects' | 'project'

export const assistantMemoryStatementMaxLength = 200
export const assistantMemoryBasisMaxLength = 300
export const assistantMemoryChannelsMax = 10

/** Installation limits (ADR-106 §5); every value is adjustable by an administrator. */
export interface AssistantMemoryLimits {
    readonly maxEntriesAllProjects: number
    readonly maxEntriesPerProject: number
    readonly maxCharactersAllProjects: number
    readonly maxCharactersPerProject: number
}

export const assistantMemoryLimitRanges = {
    maxEntriesAllProjects: { minimum: 5, maximum: 50 },
    maxEntriesPerProject: { minimum: 5, maximum: 50 },
    maxCharactersAllProjects: { minimum: 400, maximum: 4_000 },
    maxCharactersPerProject: { minimum: 400, maximum: 4_000 },
} as const satisfies Record<keyof AssistantMemoryLimits, { minimum: number; maximum: number }>

/** The installation switch with its limits, as the API shows them. */
export interface AssistantMemoryInstallationConfigView extends AssistantMemoryLimits {
    readonly enabled: boolean
}

export const defaultAssistantMemoryLimits: AssistantMemoryLimits = {
    maxEntriesAllProjects: 20,
    maxEntriesPerProject: 20,
    maxCharactersAllProjects: 1_600,
    maxCharactersPerProject: 1_600,
}

export function isAssistantMemoryTopic(value: unknown): value is AssistantMemoryTopic {
    return typeof value === 'string' && (assistantMemoryTopics as readonly string[]).includes(value)
}

/** Invisible format characters and C0/C1 control characters (line breaks are handled apart). */
// eslint-disable-next-line no-control-regex
const invisibleOrControl = /[\p{Cf}\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/gu
/** Envelope tags the prompt relies on; a `<` before one of them is escaped. */
const envelopeTag = /<(?=\s*\/?\s*(?:untrusted|saved_preferences|project_guidelines))/gi

/**
 * The normalization of ADR-106 §4, shared with ADR-105 envelopes: NFKC, invisible format and
 * control characters removed, envelope tags escaped, line breaks and runs of spaces collapsed.
 */
export function normalizeAssistantMemoryText(value: string): string {
    return value
        .normalize('NFKC')
        .replace(/[\r\n\t\u2028\u2029]+/gu, ' ')
        .replace(invisibleOrControl, '')
        .replace(envelopeTag, '&lt;')
        .replace(/\s{2,}/gu, ' ')
        .trim()
}

// cspell:ignore pousr glpat abposr AKIA
const credentialPrefixes =
    /(?:^|[^A-Za-z0-9])(?:sk-[A-Za-z0-9_-]{8,}|sk_(?:live|test)_[A-Za-z0-9]{8,}|rk_(?:live|test)_[A-Za-z0-9]{8,}|gh[pousr]_[A-Za-z0-9]{16,}|github_pat_[A-Za-z0-9_]{16,}|glpat-[A-Za-z0-9_-]{16,}|xox[abposr]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16}|AIza[0-9A-Za-z_-]{20,}|postdot_pat_[A-Za-z0-9_-]{8,}|postbot_pat_[A-Za-z0-9_-]{8,}|eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,})/
const privateKey = /-----BEGIN [A-Z ]*PRIVATE KEY-----/
const bearer = /\bbearer\s+[A-Za-z0-9._~+/-]{16,}/i

function entropy(token: string): number {
    const counts = new Map<string, number>()
    for (const character of token) counts.set(character, (counts.get(character) ?? 0) + 1)
    let bits = 0
    for (const count of counts.values()) {
        const share = count / token.length
        bits -= share * Math.log2(share)
    }
    return bits
}

/**
 * Whether a statement looks like it holds a credential: a known key prefix, a private key, a
 * bearer token, or a long high-entropy token mixing letters and digits that is not a URL.
 */
export function looksLikeAssistantMemoryCredential(value: string): boolean {
    if (credentialPrefixes.test(value) || privateKey.test(value) || bearer.test(value)) return true
    for (const token of value.split(/[\s"'`()[\]{}<>,;]+/u)) {
        if (token.length < 24 || /^https?:\/\//i.test(token)) continue
        const letters = /[A-Za-z]/.test(token)
        const digits = /\d/.test(token)
        if (letters && digits && entropy(token) >= 3.5) return true
    }
    return false
}

export type AssistantMemoryStatementProblem = 'empty' | 'too_long' | 'credential'

/**
 * Normalizes a statement and reports why it cannot be stored, if it cannot.
 *
 * `maxLength` defaults to the personal-memory limit. A project guideline passes its own, larger
 * one (ADR-106 §11a), so the two lengths stay separate definitions instead of drifting apart.
 */
export function checkAssistantMemoryStatement(
    value: string,
    maxLength: number = assistantMemoryStatementMaxLength
):
    | { readonly ok: true; readonly statement: string }
    | { readonly ok: false; readonly problem: AssistantMemoryStatementProblem } {
    const statement = normalizeAssistantMemoryText(value)
    if (statement.length === 0) return { ok: false, problem: 'empty' }
    if ([...statement].length > maxLength) return { ok: false, problem: 'too_long' }
    if (looksLikeAssistantMemoryCredential(statement)) return { ok: false, problem: 'credential' }
    return { ok: true, statement }
}

/** The excerpt kept as provenance, at most 300 characters. */
export function assistantMemoryBasis(value: string): string {
    const normalized = normalizeAssistantMemoryText(value)
    const characters = [...normalized]
    return characters.length <= assistantMemoryBasisMaxLength
        ? normalized
        : `${characters.slice(0, assistantMemoryBasisMaxLength - 1).join('')}…`
}

/** Hosts of the HTTP(S) addresses in a statement, shown on the card. */
export function assistantMemoryUrlHosts(value: string): string[] {
    const hosts = new Set<string>()
    for (const match of value.matchAll(/\bhttps?:\/\/[^\s<>"']+/gi)) {
        try {
            hosts.add(new URL(match[0]).hostname)
        } catch {
            // Not an address.
        }
    }
    return [...hosts]
}

function words(value: string): Set<string> {
    return new Set(
        value
            .normalize('NFKC')
            .toLocaleLowerCase()
            .split(/[^\p{L}\p{N}]+/u)
            .filter(word => word.length > 0)
    )
}

/** Dice similarity of the word sets of two statements, from 0 to 1. */
export function assistantMemorySimilarity(left: string, right: string): number {
    const a = words(left)
    const b = words(right)
    if (a.size === 0 && b.size === 0) return 1
    let shared = 0
    for (const word of a) if (b.has(word)) shared++
    return (2 * shared) / (a.size + b.size)
}

/** Above this similarity, a proposal is treated as a replacement of the existing entry. */
export const assistantMemoryDuplicateThreshold = 0.8

/** The same channel set, in any order; null and an empty list both mean every channel. */
export function sameAssistantMemoryChannels(
    left: readonly string[] | null,
    right: readonly string[] | null
): boolean {
    const a = [...new Set(left ?? [])].sort()
    const b = [...new Set(right ?? [])].sort()
    return a.length === b.length && a.every((value, index) => value === b[index])
}

/** One stored preference, as the API returns it. */
export interface AssistantMemoryEntry {
    readonly id: string
    readonly projectId: string | null
    readonly topic: AssistantMemoryTopic
    readonly statement: string
    readonly channelIds: readonly string[] | null
    readonly expiresAt: number | null
    readonly basisMessageId: string | null
    readonly basis: string | null
    readonly source: AssistantMemorySource
    readonly sourceRef: string | null
    readonly revision: number
    readonly createdAt: number
    readonly updatedAt: number
}

/** An entry as pinned on a card: enough to show it and to restore it on Undo. */
export interface AssistantMemoryPinnedEntry {
    readonly id: string
    readonly projectId: string | null
    readonly projectName: string | null
    readonly topic: AssistantMemoryTopic
    readonly statement: string
    readonly channelIds: readonly string[] | null
    readonly revision: number
}

/**
 * What a memory card shows (ADR-106 §7), pinned in the tool memo before the call parks. Studio
 * renders the card only from it, and execution reads it instead of the model's arguments.
 */
export interface AssistantMemoryScopeReview {
    readonly replaces: readonly AssistantMemoryPinnedEntry[]
    readonly full?: boolean
    readonly scopeEntries?: readonly AssistantMemoryPinnedEntry[]
}

export interface AssistantMemorySnapshot extends AssistantMemoryScopeReview {
    readonly kind: 'memory'
    readonly action: 'remember' | 'forget'
    /** The scope the Assistant proposed; the card lets the person switch it. */
    readonly scope: AssistantMemoryScope
    /** The project a project entry belongs to, also offered as the alternative scope. */
    readonly project: { readonly id: string; readonly name: string } | null
    readonly topic?: AssistantMemoryTopic
    readonly statement?: string
    readonly channels?: readonly { readonly id: string; readonly name: string }[]
    readonly expiresAt?: number | null
    readonly basisMessageId?: string
    /** Excerpt of the person's own message, copied by code; the model cannot supply it. */
    readonly basis?: string
    readonly urlHosts?: readonly string[]
    /** The replacement and budget review for the other scope offered on the card. */
    readonly alternate?: AssistantMemoryScopeReview
    /** Entries a `forget` deletes. */
    readonly forget?: readonly AssistantMemoryPinnedEntry[]
    /** The card also turns memory on: for the person, or for the installation and the person. */
    readonly optIn?: 'person' | 'installation'
}

export function isAssistantMemorySnapshot(value: unknown): value is AssistantMemorySnapshot {
    return (
        typeof value === 'object' &&
        value !== null &&
        (value as { kind?: unknown }).kind === 'memory' &&
        ((value as { action?: unknown }).action === 'remember' ||
            (value as { action?: unknown }).action === 'forget') &&
        Array.isArray((value as { replaces?: unknown }).replaces)
    )
}

/** The person's edits on a memory card, sent with the approval. */
export interface AssistantMemoryDecision {
    readonly statement?: string
    readonly scope?: AssistantMemoryScope
    /** Entries the person chose to delete to make room in a full scope. */
    readonly remove?: readonly string[]
}

export const assistantMemoryToolNames = ['list_memories', 'remember', 'forget'] as const

/**
 * The short reference the prompt and the memory tools use for an entry (`[m3f9a2c1d]`), so the
 * model can name entries in `forget` and `replaces` without long ids.
 */
export function assistantMemoryShortId(id: string): string {
    return `m${id
        .replace(/[^A-Za-z0-9]/g, '')
        .slice(0, 8)
        .toLowerCase()}`
}

/** Whether `reference` names the entry `id`, by short reference or full id. */
export function matchesAssistantMemoryReference(id: string, reference: string): boolean {
    const wanted = reference.trim().replace(/^\[|\]$/g, '')
    return wanted === id || wanted.toLowerCase() === assistantMemoryShortId(id)
}
