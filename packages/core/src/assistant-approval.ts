/**
 * Shared types and validation for server-captured Studio assistant approval snapshots
 * (ADR-105). The server captures a snapshot before parking a tool call for approval;
 * Studio renders the review card from that snapshot; and execution verifies the live
 * records still match the pinned project and revisions before mutating.
 */

import type { PermissionFamily } from './assistant-permissions'
import type { BotProposal } from './bots'
import type { ProjectSourceKind } from './project-sources'

export interface AssistantApprovalProject {
    readonly id: string
    readonly name: string
    readonly timeZone: string
}

export interface AssistantApprovalTarget {
    readonly id: string
    readonly postId?: string
    readonly title: string | null
    /** The first words of the post, so that the person knows which one it is. */
    readonly excerpt?: string
    readonly channelId?: string
    readonly channelName: string
    readonly channelProfileId?: string
    readonly channelImageUrl?: string | null
    readonly state: string
    readonly scheduledAt: number | null
    readonly publishedAt?: number | null
    readonly externalUrl?: string | null
    readonly draftRevision?: number | null
    readonly updatedAt?: number | null
}

export interface AssistantApprovalMedia {
    readonly id: string
    readonly name: string
}

export interface AssistantApprovalChannel {
    readonly id: string
    readonly name: string
    readonly profileId?: string
    readonly imageUrl?: string | null
}

/**
 * The exact recurrence settings a parked `set_publication_recurrence` call will write.
 * Only the fields the call gave are present; omitted fields keep the stored value.
 */
export interface AssistantApprovalRecurrence {
    readonly enabled: boolean
    readonly intervalDays?: number
    readonly cadenceKind?: 'interval' | 'weekday'
    readonly weekday?: number
    readonly time?: string
    readonly maxRuns?: number | null
    readonly endsAt?: number | null
    readonly paused?: boolean
    readonly variants?: readonly string[]
    readonly rotation?: 'ordered' | 'shuffle'
}

export type AssistantBrowserAutonomyMode = 'confirm' | 'autonomous'

/** How a gated browser action would publish, as probed on the page. */
export type AssistantBrowserTargetKind =
    | 'submit-button'
    | 'submit-input'
    | 'enter-in-form'
    | 'post-shortcut'

export interface AssistantBrowserSubmitSnapshot {
    readonly profile: string
    /** The project whose browser session the action belongs to (SPEC-022 PR 2). */
    readonly projectId?: string
    readonly url: string | null
    readonly origin: string | null
    readonly summary: string
    readonly selector?: string
    readonly x?: number
    readonly y?: number
    /** Accessible name or visible text of the control that would publish. */
    readonly targetLabel?: string
    /** The kind of publishing control the probe found, when it could tell. */
    readonly targetKind?: AssistantBrowserTargetKind
}

export interface AssistantApprovalSnapshot {
    readonly project: AssistantApprovalProject
    readonly crossProject?: boolean
    readonly post?: {
        readonly id: string
        readonly title: string | null
        readonly sourceRevision?: number
        readonly deletedAt?: number | null
    }
    readonly targets: readonly AssistantApprovalTarget[]
    readonly targetsTruncated?: boolean
    readonly media?: readonly AssistantApprovalMedia[]
    readonly channels?: readonly AssistantApprovalChannel[]
    readonly draftTitle?: string | null
    readonly draftExcerpt?: string
    readonly scheduledAt?: number
    readonly exceedCadence?: boolean
    readonly recurrence?: AssistantApprovalRecurrence
    readonly url?: string
    readonly browserSubmit?: AssistantBrowserSubmitSnapshot
    /**
     * Extra lines an organizer write shows on its approval card beyond the pinned target rows:
     * what the write changes (a new name, a text, the members of a set). Display only; drift is
     * verified against the pinned targets at execution time.
     */
    readonly summaryLines?: readonly string[]
    /** The bot that would be created, as its card starts. */
    readonly bot?: BotProposal
    /**
     * Setting "It is ours" on a project source, alone or while adding it in the same card.
     * Always approved by a signed-in person through their own session, never by an assistant key.
     */
    readonly sourceOurs?: AssistantSourceOursSnapshot
    /** Source details for an add_source proposal (so server rules know what was proposed). */
    readonly sourceProposal?: AssistantSourceProposalSnapshot
    /** What a picture or a video would be made from, and what it is expected to cost. */
    readonly generation?: AssistantGenerationSnapshot
    /** The card may also be answered for good: this family then stops asking in this project. */
    readonly remember?: PermissionFamily
}

export interface AssistantSourceOursSnapshot {
    readonly ours: boolean
    readonly sourceId?: string
    readonly place?: string
    readonly kind: ProjectSourceKind
    readonly name: string
    readonly address?: string | null
    readonly add?: {
        readonly kind?: ProjectSourceKind
        readonly name?: string
        readonly address?: string
        readonly mediaAssetId?: string
        readonly text?: string
    }
}

export interface AssistantSourceProposalSnapshot {
    readonly kind: ProjectSourceKind
    readonly address?: string | null
    readonly reason?: string
}

export interface AssistantGenerationSnapshot {
    readonly prompt: string
    /** Null leaves the choice to the connection. */
    readonly model: string | null
    readonly video?: { readonly seconds: number; readonly aspectRatio: string }
    /** In US dollars; absent when nobody knows it beforehand. */
    readonly estimatedCost?: number
}

// eslint-disable-next-line no-control-regex
const controlChars = /[\u0000-\u001F\u007F]/

/**
 * Validates an optional published URL for `mark_published`.
 * Returns `undefined` when absent or blank, the canonical `parsed.href` when valid,
 * or `null` when invalid (control characters, non-HTTP(S) scheme, userinfo, or invalid).
 */
export function parseAssistantPublishedUrl(value: unknown): string | undefined | null {
    if (value === undefined || value === null) return undefined
    if (typeof value !== 'string') return null
    if (controlChars.test(value)) return null
    const trimmed = value.trim()
    if (trimmed === '') return undefined
    // An explicit scheme followed by a host: no `https:///host` or `https://\\host` forms.
    if (!/^https?:\/\/[^/\\]/i.test(trimmed)) return null
    let parsed: URL
    try {
        parsed = new URL(trimmed)
    } catch {
        return null
    }
    if (
        (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') ||
        !parsed.hostname ||
        parsed.username ||
        parsed.password
    ) {
        return null
    }
    return parsed.href
}

export const maxAssistantAllowedDomains = 20

const allowedDomainPattern =
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*)$/

/**
 * Normalizes and validates an optional list of allowed hostnames for autonomous
 * browser publishing. Rejects schemes, ports, paths, userinfo, wildcards, and
 * malformed labels so policy matching is exact and predictable.
 */
export function normalizeAssistantAllowedDomains(
    domains: readonly string[] | undefined | null
):
    | { readonly ok: true; readonly domains: string[] }
    | { readonly ok: false; readonly message: string } {
    if (domains === undefined || domains === null) return { ok: true, domains: [] }
    const normalized: string[] = []
    const seen = new Set<string>()
    for (const raw of domains) {
        if (typeof raw !== 'string') {
            return { ok: false, message: 'Use plain hostnames such as blog.example.com' }
        }
        const trimmed = raw.trim().toLowerCase().replace(/\.+$/, '')
        if (trimmed === '') continue
        if (
            trimmed.length > 253 ||
            trimmed.includes('://') ||
            trimmed.includes('/') ||
            trimmed.includes(':') ||
            trimmed.includes('@') ||
            trimmed.includes('*') ||
            !allowedDomainPattern.test(trimmed)
        ) {
            return {
                ok: false,
                message: `Invalid allowed domain "${raw.trim()}". Use a hostname such as blog.example.com.`,
            }
        }
        if (!seen.has(trimmed)) {
            seen.add(trimmed)
            normalized.push(trimmed)
        }
        if (normalized.length > maxAssistantAllowedDomains) {
            return {
                ok: false,
                message: `List at most ${maxAssistantAllowedDomains} allowed domains.`,
            }
        }
    }
    return { ok: true, domains: normalized }
}

/** Extracts a lowercase hostname without trailing dot from an HTTP(S) URL. */
export function extractUrlHostname(value: string | null | undefined): string | null {
    if (!value) return null
    try {
        const parsed = new URL(value)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
        return parsed.hostname.toLowerCase().replace(/\.+$/, '') || null
    } catch {
        return null
    }
}

/** Extracts the canonical origin (`scheme://host[:port]`) from an HTTP(S) URL. */
export function extractUrlOrigin(value: string | null | undefined): string | null {
    if (!value) return null
    try {
        const parsed = new URL(value)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null
        return parsed.origin.toLowerCase()
    } catch {
        return null
    }
}

/**
 * Returns true when `hostname` matches any entry in `allowedDomains` (exact host
 * or subdomain, never a suffix collision like `evil-example.com`).
 */
export function hostMatchesAllowedDomains(
    hostname: string,
    allowedDomains: readonly string[]
): boolean {
    const host = hostname.trim().toLowerCase().replace(/\.+$/, '')
    if (!host) return false
    for (const raw of allowedDomains) {
        const allowed = raw.trim().toLowerCase().replace(/\.+$/, '')
        if (!allowed) continue
        if (host === allowed || host.endsWith(`.${allowed}`)) return true
    }
    return false
}

const secondLevelSuffixes = new Set([
    'ac.uk',
    'co.jp',
    'co.kr',
    'co.nz',
    'co.uk',
    'com.au',
    'com.br',
    'com.cn',
    'com.tw',
    'gov.uk',
    'org.uk',
])

/**
 * The registrable domain of a hostname: the last two labels, or three under
 * a known second-level suffix (`example.co.uk`). This is a heuristic for
 * comparing one site across its subdomains, not the public suffix list.
 */
export function registrableDomain(hostname: string): string {
    const labels = hostname.trim().toLowerCase().replace(/\.+$/, '').split('.').filter(Boolean)
    if (labels.length <= 2) return labels.join('.')
    const lastTwo = labels.slice(-2).join('.')
    return secondLevelSuffixes.has(lastTwo) ? labels.slice(-3).join('.') : lastTwo
}

/** Whether two hostnames belong to the same registrable domain. */
export function hostsShareRegistrableDomain(first: string, second: string): boolean {
    const firstDomain = registrableDomain(first)
    return firstDomain !== '' && firstDomain === registrableDomain(second)
}
