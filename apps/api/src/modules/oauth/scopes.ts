import {
    postdotApiKeyCapabilities,
    type PostdotApiKeyCapability,
} from '../projects/api-key-permissions'

export const oauthOfflineAccessScope = 'offline_access'

/** Capability scopes are the API key capability names themselves (SPEC-023 section 4). */
export const oauthSupportedScopes: readonly string[] = [
    ...postdotApiKeyCapabilities,
    oauthOfflineAccessScope,
]

/** The quick-start drafts ceiling (Studio agent connect dialog). */
export const oauthDraftCapabilities: readonly PostdotApiKeyCapability[] = [
    'project:read',
    'publication:manage',
]

/** What discovery advertises: the drafts ceiling plus publishing. */
export const oauthConsentCapabilities: readonly PostdotApiKeyCapability[] = [
    ...oauthDraftCapabilities,
    'publication:dispatch',
]

/**
 * Everything a consent screen may grant. Adding pictures, recording a post
 * published by hand and lending a tab go only to a client that asks for them by name (the browser
 * extension, SPEC-031): they are not advertised, so MCP clients keep requesting what they requested before.
 */
export const oauthGrantableCapabilities: readonly PostdotApiKeyCapability[] = [
    ...oauthConsentCapabilities,
    // A person may hold a client to less than it asked for: drafts, without asking for approval.
    'publication:draft',
    'media:manage',
    'publication:record',
    'browser:lend',
]

export function parseOAuthScope(scope: string | null | undefined): string[] {
    if (scope === null || scope === undefined) return []
    return [...new Set(scope.split(/\s+/u).filter(Boolean))]
}

export function isOAuthCapabilityScope(value: string): value is PostdotApiKeyCapability {
    return (postdotApiKeyCapabilities as readonly string[]).includes(value)
}

function inCanonicalOrder(
    capabilities: readonly PostdotApiKeyCapability[]
): PostdotApiKeyCapability[] {
    const chosen = new Set(capabilities)
    return postdotApiKeyCapabilities.filter(capability => chosen.has(capability))
}

/**
 * What the consent screen pre-selects: the requested capabilities the ceiling
 * allows, or the drafts ceiling when the client asked for nothing grantable.
 */
export function defaultConsentCapabilities(
    requestedScopes: readonly string[]
): PostdotApiKeyCapability[] {
    const allowed = requestedScopes.filter((scope): scope is PostdotApiKeyCapability =>
        (oauthGrantableCapabilities as readonly string[]).includes(scope)
    )
    return allowed.length > 0 ? inCanonicalOrder(allowed) : [...oauthDraftCapabilities]
}

/** Validates a consent choice against the ceiling; null means refuse the grant. */
export function validateChosenCapabilities(
    chosen: readonly string[]
): PostdotApiKeyCapability[] | null {
    if (chosen.length === 0) return null
    if (
        chosen.some(
            capability => !(oauthGrantableCapabilities as readonly string[]).includes(capability)
        )
    ) {
        return null
    }
    return inCanonicalOrder(chosen as PostdotApiKeyCapability[])
}

export function toCapabilityList(values: readonly string[]): PostdotApiKeyCapability[] {
    return inCanonicalOrder(values.filter(isOAuthCapabilityScope))
}

export function capabilitiesFromScope(scope: string): PostdotApiKeyCapability[] {
    return inCanonicalOrder(parseOAuthScope(scope).filter(isOAuthCapabilityScope))
}

/** The two RFC 8707 resources an installation issues tokens for. */
export function oauthMcpResource(issuer: string): string {
    return `${issuer.replace(/\/+$/u, '')}/mcp`
}

export function oauthApiResource(issuer: string): string {
    return issuer.replace(/\/+$/u, '')
}

/**
 * Validates a requested resource indicator. Absent means the MCP resource.
 * Returns null for anything that is not exactly this installation's MCP
 * endpoint or its whole-API origin.
 */
export function resolveRequestedResource(
    requested: string | null | undefined,
    issuer: string
): string | null {
    if (requested === null || requested === undefined || requested.length === 0) {
        return oauthMcpResource(issuer)
    }
    const normalized = requested.replace(/\/+$/u, '')
    if (normalized === oauthMcpResource(issuer)) return normalized
    if (normalized === oauthApiResource(issuer)) return normalized
    return null
}

export function scopeStringFor(
    capabilities: readonly PostdotApiKeyCapability[],
    options: { readonly refresh: boolean }
): string {
    const scopes = inCanonicalOrder(capabilities)
    return options.refresh ? [...scopes, oauthOfflineAccessScope].join(' ') : scopes.join(' ')
}
