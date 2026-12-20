export const domainInvariantCodes = [
    'blank_value',
    'claim_expired',
    'claim_mismatch',
    'claim_not_expired',
    'invalid_actor_kind',
    'invalid_content',
    'invalid_input',
    'invalid_job_source',
    'invalid_time',
    'invalid_transition',
    'project_mismatch',
    'write_conflict',
    /** The caller submitted the approval request they tried to decide. */
    'self_approval_forbidden',
    /** The caller's project membership does not carry approval rights. */
    'approval_not_allowed',
    /** The caller's publications need approval before they can be scheduled. */
    'approval_required',
    /** A comment must be authored by a member or by a review link. */
    'invalid_comment_author',
    /** A comment body is blank or past the length limit. */
    'invalid_comment_body',
    /** Comment mentions the author kind cannot carry. */
    'invalid_comment_mentions',
    /** A campaign name is blank or past the length limit. */
    'invalid_campaign_name',
    /** A campaign color is not a #rrggbb hex color. */
    'invalid_campaign_color',
    /** A campaign date range ends before it starts. */
    'invalid_campaign_range',
] as const

export type DomainInvariantCode = (typeof domainInvariantCodes)[number]

export class DomainInvariantError extends Error {
    readonly code: DomainInvariantCode
    /**
     * The form input this refusal belongs to, when one carries it: a caller puts the sentence
     * beside that field instead of over the whole form (ADR-103 §1).
     */
    readonly field: string | null

    constructor(
        code: DomainInvariantCode,
        message: string,
        options: { readonly field?: string } = {}
    ) {
        super(message)
        this.name = 'DomainInvariantError'
        this.code = code
        this.field = options.field ?? null
    }
}

export function requireNonBlank(value: string, field: string): string {
    const normalized = value.trim()

    if (normalized.length === 0) {
        throw new DomainInvariantError('blank_value', `${field} must not be blank`)
    }

    return normalized
}

export function requireTimestamp(value: number, field: string): number {
    if (!Number.isSafeInteger(value) || value < 0) {
        throw new DomainInvariantError(
            'invalid_time',
            `${field} must be a non-negative epoch-millisecond timestamp`
        )
    }

    return value
}

export function requireSameProject(
    projectId: string,
    relatedProjectId: string,
    relation: string
): void {
    if (projectId !== relatedProjectId) {
        throw new DomainInvariantError(
            'project_mismatch',
            `${relation} must belong to project ${projectId}`
        )
    }
}

/** A campaign color is a #rrggbb hex color; null or absent clears it. */
export function requireCampaignColor(value: string | null | undefined): string | null {
    if (value === null || value === undefined) return null
    const normalized = value.trim().toLowerCase()
    if (!/^#[0-9a-f]{6}$/.test(normalized)) {
        throw new DomainInvariantError(
            'invalid_campaign_color',
            'color must be a #rrggbb hex color',
            { field: 'color' }
        )
    }
    return normalized
}
