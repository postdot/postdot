import { FACEBOOK_OAUTH_PERMISSIONS } from '@postdot/facebook'
import { INSTAGRAM_OAUTH_PERMISSIONS } from '@postdot/instagram'
import {
    LINKEDIN_MEMBER_REQUIRED_SCOPES,
    LINKEDIN_ORGANIZATION_REQUIRED_SCOPES,
} from '@postdot/linkedin'
import { pinterestPublishingScopes } from '@postdot/pinterest'
import { REDDIT_DEFAULT_SCOPES } from '@postdot/reddit'
import { THREADS_OAUTH_SCOPES } from '@postdot/threads'
import { tiktokPublishingScopes } from '@postdot/tiktok'
import { X_REQUIRED_SCOPES } from '@postdot/x'
import { youtubePublishingScopes } from '@postdot/youtube'

/**
 * Which platform applications an operator has to create, what each one asks
 * for, and where the platform's approval stands in front of the connection
 * ([ADR-091](../../../../.autonomos/decisions/ADR-091-static-provider-integration-modules.md)).
 *
 * The scopes come from the provider package that requests them at runtime, so a
 * scope change moves the checklist and the OAuth request together and the web
 * application never spells a scope itself.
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

export interface ProviderSetupDeclaration {
    readonly providerId: string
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

const memberScopes = new Set<string>(LINKEDIN_MEMBER_REQUIRED_SCOPES)
const linkedinScopes: readonly string[] = [
    ...LINKEDIN_MEMBER_REQUIRED_SCOPES,
    ...LINKEDIN_ORGANIZATION_REQUIRED_SCOPES.filter(scope => !memberScopes.has(scope)),
]

/**
 * The order Studio lists, and the checklist the docs guides follow. A
 * provider is listed here because its connection needs an application the
 * operator creates at the platform, whether Postdot stores the credentials
 * (`application`) or the platform's own flow issues a token (`token`).
 */
export const providerSetupDeclarations: readonly ProviderSetupDeclaration[] = [
    {
        providerId: 'linkedin',
        credential: 'application',
        callbackPath: '/api/oauth/linkedin/callback',
        // Both connection kinds: a member profile asks for the member scopes, an
        // organization page additionally asks for the organization pair.
        scopes: linkedinScopes,
        review: 'required',
        approvalSetting: 'community_management',
        guide: 'linkedin',
    },
    {
        providerId: 'x',
        credential: 'application',
        callbackPath: '/api/oauth/x/callback',
        scopes: X_REQUIRED_SCOPES,
        review: 'none',
        guide: 'x',
    },
    {
        providerId: 'facebook',
        credential: 'application',
        callbackPath: '/api/oauth/facebook/callback',
        scopes: FACEBOOK_OAUTH_PERMISSIONS,
        review: 'conditional',
        guide: 'setup-effort',
    },
    {
        providerId: 'instagram',
        credential: 'application',
        callbackPath: '/api/oauth/instagram/callback',
        scopes: INSTAGRAM_OAUTH_PERMISSIONS,
        review: 'conditional',
        guide: 'instagram',
    },
    {
        providerId: 'youtube',
        credential: 'application',
        callbackPath: '/api/oauth/youtube/callback',
        scopes: youtubePublishingScopes,
        review: 'none',
        guide: 'youtube',
    },
    {
        providerId: 'threads',
        credential: 'token',
        callbackPath: null,
        scopes: THREADS_OAUTH_SCOPES,
        review: 'none',
        guide: 'threads',
    },
    {
        providerId: 'tiktok',
        credential: 'token',
        callbackPath: null,
        scopes: tiktokPublishingScopes,
        // Public posting follows app review; the creator inbox works before it.
        review: 'conditional',
        guide: 'tiktok',
    },
    {
        providerId: 'pinterest',
        credential: 'token',
        callbackPath: null,
        scopes: pinterestPublishingScopes,
        review: 'none',
        guide: 'pinterest',
    },
    {
        providerId: 'reddit',
        credential: 'token',
        callbackPath: null,
        scopes: REDDIT_DEFAULT_SCOPES,
        review: 'none',
        guide: 'reddit',
    },
]

export function providerSetupDeclaration(providerId: string) {
    return providerSetupDeclarations.find(
        declaration => declaration.providerId === providerId
    )
}
