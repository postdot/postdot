import { DomainInvariantError, requireNonBlank, requireTimestamp } from './invariants'
import { normalizeTaxonomyLabel } from './taxonomy'

export const workspaceClientColorMaximum = 359

/**
 * A client of the workspace: the person or brand behind one or more projects.
 * The client is a label for grouping and filtering only; it never owns
 * projects and grants no access.
 */
export interface WorkspaceClient {
    readonly id: string
    readonly workspaceId: string
    readonly name: string
    readonly normalizedName: string
    /** Avatar hue from the identity palette, or null to derive it from the id. */
    readonly color: number | null
    readonly createdAt: number
    readonly updatedAt: number
}

export function requireWorkspaceClientColor(value: number | null): number | null {
    if (value === null) return null
    if (!Number.isInteger(value) || value < 0 || value > workspaceClientColorMaximum) {
        throw new DomainInvariantError(
            'invalid_input',
            `color must be an integer between 0 and ${workspaceClientColorMaximum}`
        )
    }
    return value
}

export function createWorkspaceClient(input: {
    readonly id: string
    readonly workspaceId: string
    readonly name: string
    readonly color?: number | null
    readonly now: number
}): WorkspaceClient {
    const label = normalizeTaxonomyLabel(input.name)
    const now = requireTimestamp(input.now, 'now')
    return {
        id: requireNonBlank(input.id, 'id'),
        workspaceId: requireNonBlank(input.workspaceId, 'workspaceId'),
        name: label.name,
        normalizedName: label.normalizedName,
        color: requireWorkspaceClientColor(input.color ?? null),
        createdAt: now,
        updatedAt: now,
    }
}
