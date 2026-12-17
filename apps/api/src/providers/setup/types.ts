/**
 * Which platform applications an operator has to create, what each one asks
 * for, and where the platform's approval stands in front of the connection
 * ([ADR-091](../../../../.autonomos/decisions/ADR-091-static-provider-integration-modules.md)).
 *
 * Every provider module declares its own setup next to the code that runs the
 * connection, and `providers/registry.ts` collects them. The scopes come from
 * the provider package that requests them at runtime, so a scope change moves
 * the checklist and the OAuth request together and the web application never
 * spells a scope itself.
 */
export type ProviderSetupCredential =
    /** The installation stores the client id and secret as a platform application. */
    | 'application'
    /** The platform's own flow hands out a token the operator pastes into a channel. */
    | 'token'

/**
 * The platform approval in front of a connection.
 * - `none`: nothing is reviewed in front of it.
 * - `conditional`: it depends on the assets, so the checklist states the boundary.
 * - `required`: the connection needs the approval, and a stored application
 *   setting records that it was granted.
 */
export type ProviderSetupReview = 'none' | 'conditional' | 'required'

/**
 * The cheapest real answer the platform gives about a saved application.
 * - `credentials`: the platform accepts a client-only grant, so the test proves
 *   the id and secret. Nothing is published.
 * - `reachability`: the platform offers no credential-only check, so the test
 *   proves that this installation can reach it at all.
 */
export type ProviderSetupProbeMode = 'credentials' | 'reachability'

export interface ProviderSetupProbe {
    readonly mode: ProviderSetupProbeMode
    readonly method: 'GET' | 'POST'
    readonly url: string
    /** Where the platform takes the client id and secret, when it takes them. */
    readonly credentials: 'basic' | 'body' | 'none'
    /** The grant the check asks for, when the platform has a client-only one. */
    readonly grantType: string | null
}

export interface ProviderSetupDeclaration {
    readonly providerId: string
    readonly probe: ProviderSetupProbe
    readonly credential: ProviderSetupCredential
    /** The redirect this installation serves; null when the platform flow owns it. */
    readonly callbackPath: string | null
    readonly scopes: readonly string[]
    readonly review: ProviderSetupReview
    /**
     * The stored application setting that records the platform's grant. A
     * provider without one never claims a review state Postdot cannot see.
     */
    readonly approvalSetting?: 'community_management'
    /** The public setup guide for this platform, under /docs/providers. */
    readonly guide: string
}
