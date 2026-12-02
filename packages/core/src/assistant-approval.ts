/**
 * Shared types and validation for server-captured Studio assistant approval snapshots
 * (ADR-105). The server captures a snapshot before parking a tool call for approval;
 * Studio renders the review card from that snapshot; and execution verifies the live
 * records still match the pinned project and revisions before mutating.
 */

export interface AssistantApprovalProject {
    readonly id: string
    readonly name: string
    readonly timeZone: string
}

export interface AssistantApprovalTarget {
    readonly id: string
    readonly postId?: string
    readonly title: string | null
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
    readonly url?: string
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
