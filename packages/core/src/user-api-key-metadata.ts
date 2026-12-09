/** Default configuration used by Postdot's user-owned API keys. */
export const postdotUserApiKeyConfigId = 'default'

/**
 * How a key came to exist. Absent on keys minted before this field, which
 * read as `manual`. Only the Studio quick-start flow sets `quick-start`.
 */
export type UserApiKeyOrigin = 'quick-start' | 'manual'

export interface UserApiKeyMetadata {
    readonly postdotApiKeyVersion: 2
    readonly postdotProjectAccess: 'all' | 'selected'
    readonly postdotProjectIds?: readonly string[]
    readonly postdotKeyOrigin?: UserApiKeyOrigin
    /** The agent this key was minted for in the quick-start flow, such as `claude-code`. */
    readonly postdotAgent?: string
}

const maxAgentLength = 40

function readOrigin(value: unknown): UserApiKeyOrigin | undefined {
    return value === 'quick-start' || value === 'manual' ? value : undefined
}

function readAgent(value: unknown): string | undefined {
    return typeof value === 'string' && value.length > 0 && value.length <= maxAgentLength
        ? value
        : undefined
}

export function readUserApiKeyMetadata(value: unknown): UserApiKeyMetadata | null {
    if (typeof value !== 'object' || value === null) return null
    const metadata = value as {
        readonly postdotApiKeyVersion?: unknown
        readonly postdotProjectAccess?: unknown
        readonly postdotProjectIds?: unknown
        readonly postdotKeyOrigin?: unknown
        readonly postdotAgent?: unknown
    }
    if (metadata.postdotApiKeyVersion !== 2) return null
    const origin = readOrigin(metadata.postdotKeyOrigin)
    const agent = readAgent(metadata.postdotAgent)
    const originFields = {
        ...(origin === undefined ? {} : { postdotKeyOrigin: origin }),
        ...(agent === undefined ? {} : { postdotAgent: agent }),
    }
    if (metadata.postdotProjectAccess === 'all') {
        return {
            postdotApiKeyVersion: 2,
            postdotProjectAccess: 'all',
            ...originFields,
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
        ...originFields,
    }
}

export function metadataForProjectAccess(
    projectIds: readonly string[] | null,
    origin?: {
        readonly origin?: UserApiKeyOrigin
        readonly agent?: string
    }
): UserApiKeyMetadata {
    const originFields = {
        ...(origin?.origin === undefined ? {} : { postdotKeyOrigin: origin.origin }),
        ...(origin?.agent === undefined || origin.agent.length === 0
            ? {}
            : { postdotAgent: origin.agent.slice(0, maxAgentLength) }),
    }
    if (projectIds === null) {
        return {
            postdotApiKeyVersion: 2,
            postdotProjectAccess: 'all',
            ...originFields,
        }
    }
    return {
        postdotApiKeyVersion: 2,
        postdotProjectAccess: 'selected',
        postdotProjectIds: [...new Set(projectIds)],
        ...originFields,
    }
}

/**
 * The calling client shown next to a key's last use, derived from its User-Agent.
 * Control characters and repeated whitespace collapse first, so a crafted
 * User-Agent can never break line-based listings such as the CLI table.
 */
export function apiKeyClientName(userAgent: string | null | undefined): string {
    const agent = (userAgent ?? '')
        // oxlint-disable-next-line no-control-regex -- collapsing crafted controls is the point
        .replace(/[\u0000-\u001f\u007f]+/gu, ' ')
        .replace(/\s+/gu, ' ')
        .trim()
    if (agent.length === 0) return 'API client'
    const lowered = agent.toLowerCase()
    if (lowered.includes('claude-code') || lowered.includes('claude_code')) return 'Claude Code'
    if (lowered.includes('codex')) return 'Codex'
    if (lowered.includes('@postdot/cli') || lowered.includes('postdot-cli')) return 'Postdot CLI'
    if (lowered.includes('postdot')) return 'Postdot'
    if (lowered.includes('n8n')) return 'n8n'
    if (lowered.includes('grok')) return 'Grok'
    if (lowered.includes('chatgpt')) return 'ChatGPT'
    if (lowered.includes('claude')) return 'Claude'
    const truncated = agent.length > 60 ? `${agent.slice(0, 57)}...` : agent
    return truncated
}
