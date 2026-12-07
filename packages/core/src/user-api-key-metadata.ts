/** Default configuration used by Postdot's user-owned API keys. */
export const postdotUserApiKeyConfigId = 'default'

export interface UserApiKeyMetadata {
    readonly postdotApiKeyVersion: 2
    readonly postdotProjectAccess: 'all' | 'selected'
    readonly postdotProjectIds?: readonly string[]
}

export function readUserApiKeyMetadata(value: unknown): UserApiKeyMetadata | null {
    if (typeof value !== 'object' || value === null) return null
    const metadata = value as {
        readonly postdotApiKeyVersion?: unknown
        readonly postdotProjectAccess?: unknown
        readonly postdotProjectIds?: unknown
    }
    if (metadata.postdotApiKeyVersion !== 2) return null
    if (metadata.postdotProjectAccess === 'all') {
        return {
            postdotApiKeyVersion: 2,
            postdotProjectAccess: 'all',
        }
    }
    if (
        metadata.postdotProjectAccess !== 'selected' ||
        !Array.isArray(metadata.postdotProjectIds) ||
        metadata.postdotProjectIds.length === 0 ||
        metadata.postdotProjectIds.some(
            projectId => typeof projectId !== 'string' || projectId.length === 0
        )
    ) {
        return null
    }
    return {
        postdotApiKeyVersion: 2,
        postdotProjectAccess: 'selected',
        postdotProjectIds: [...new Set(metadata.postdotProjectIds as string[])],
    }
}

export function metadataForProjectAccess(projectIds: readonly string[] | null): UserApiKeyMetadata {
    if (projectIds === null) {
        return {
            postdotApiKeyVersion: 2,
            postdotProjectAccess: 'all',
        }
    }
    return {
        postdotApiKeyVersion: 2,
        postdotProjectAccess: 'selected',
        postdotProjectIds: [...new Set(projectIds)],
    }
}
