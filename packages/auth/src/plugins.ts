import { apiKey } from '@better-auth/api-key'
import { passkey } from '@better-auth/passkey'
import { postdotUserApiKeyConfigId } from '@postdot/core'
import { admin } from 'better-auth/plugins/admin'
import { genericOAuth } from 'better-auth/plugins/generic-oauth'
import { organization, type OrganizationOptions } from 'better-auth/plugins/organization'
import { twoFactor } from 'better-auth/plugins/two-factor'

import { postdotOrganizationAccess, postdotOrganizationRoles } from './access-control'
import { appSignIn } from './app-sign-in'

export interface PostdotAuthPluginHooks {
    readonly afterOrganizationInvitationAccepted?: (input: {
        readonly invitationId: string
        readonly organizationId: string
        readonly userId: string
        readonly role: string
        readonly displayName: string
        readonly teamId?: string
        readonly projectId?: string
        readonly projectRole?: string
    }) => Promise<void> | void
    readonly afterOrganizationTeamMemberAdded?: (input: {
        readonly organizationId: string
        readonly teamId: string
        readonly userId: string
        readonly displayName: string
    }) => Promise<void> | void
}

type BetterAuthInvitationEmailData = Parameters<
    NonNullable<OrganizationOptions['sendInvitationEmail']>
>[0]

type PostdotInvitationFields = {
    readonly teamId?: string | null
    readonly projectId?: string | null
    readonly projectRole?: string | null
}

export interface PostdotOrganizationInvitationEmail {
    readonly id: string
    readonly email: string
    readonly role: string
    readonly organizationId: string
    readonly projectId?: string
    readonly projectRole?: string
    readonly organizationName: string
    readonly inviterId: string
    readonly inviterEmail: string
    readonly inviterName: string
    readonly expiresAt: Date
    readonly invitationURL?: string
}

export interface PostdotAuthInvitationOptions {
    /** Optional deployment-provided mail transport. */
    readonly sendOrganizationInvitationEmail?: (
        input: PostdotOrganizationInvitationEmail
    ) => Promise<void> | void
    /** Builds the public invitation URL for the deployment's web application. */
    readonly organizationInvitationURL?: (input: {
        readonly id: string
        readonly organizationId: string
        readonly projectId?: string
    }) => string
    /** Enables Better Auth's verified-email gate for invitation acceptance. */
    readonly requireEmailVerificationOnInvitation?: boolean
}

function createInvitationEmailOption(
    options: PostdotAuthInvitationOptions
): Pick<OrganizationOptions, 'sendInvitationEmail'> {
    if (options.sendOrganizationInvitationEmail === undefined) return {}

    return {
        sendInvitationEmail: async (data: BetterAuthInvitationEmailData) => {
            const invitation = data.invitation as typeof data.invitation & PostdotInvitationFields
            const invitationURL = options.organizationInvitationURL?.({
                id: data.id,
                organizationId: data.organization.id,
                ...(typeof invitation.projectId !== 'string'
                    ? {}
                    : { projectId: invitation.projectId }),
            })
            await options.sendOrganizationInvitationEmail?.({
                id: data.id,
                email: data.email,
                role: data.role,
                organizationId: data.organization.id,
                ...(typeof invitation.projectId !== 'string'
                    ? {}
                    : { projectId: invitation.projectId }),
                ...(typeof invitation.projectRole !== 'string'
                    ? {}
                    : { projectRole: invitation.projectRole }),
                organizationName: data.organization.name,
                inviterId: data.inviter.userId,
                inviterEmail: data.inviter.user.email,
                inviterName: data.inviter.user.name,
                expiresAt: data.invitation.expiresAt,
                ...(invitationURL === undefined ? {} : { invitationURL }),
            })
        },
    }
}

function readPostdotApiKey(request: Request | undefined): string | null {
    if (request === undefined) return null

    const authorization = request.headers.get('authorization')
    if (authorization !== null) {
        const match = /^Bearer\s+(\S+)$/i.exec(authorization)
        return match?.[1] ?? null
    }

    return request.headers.get('x-api-key')
}

/** Shared plugin configuration for the runtime auth instance and CLI schema generation. */
export type PostdotAuthPlugins = [
    ReturnType<typeof admin>,
    ReturnType<typeof organization>,
    ReturnType<typeof apiKey>,
    ReturnType<typeof twoFactor>,
    ReturnType<typeof passkey>,
    ReturnType<typeof appSignIn>,
]

/** The one identity provider an installation can use for single sign-on. */
export const postdotOidcProviderId = 'postdot-oidc'

export interface PostdotOidcProvider {
    /** Issuer URL; discovery reads `{issuer}/.well-known/openid-configuration`. */
    readonly issuerUrl: string
    readonly clientId: string
    readonly clientSecret?: string
    /** Create an account for a provider user who has none (off by default). */
    readonly allowAutoCreate: boolean
}

export function oidcDiscoveryUrl(issuerUrl: string): string {
    return `${issuerUrl.replace(/\/+$/u, '')}/.well-known/openid-configuration`
}

/** WebAuthn relying party: the installation's own address (BETTER_AUTH_URL). */
export interface PostdotPasskeyOptions {
    readonly rpID: string
    readonly origins: readonly string[]
}

export function createPostdotAuthPlugins(
    hooks: PostdotAuthPluginHooks = {},
    invitationOptions: PostdotAuthInvitationOptions = {},
    fixtureMode = false,
    passkeyOptions: PostdotPasskeyOptions = { rpID: 'localhost', origins: [] },
    oidc?: PostdotOidcProvider
): PostdotAuthPlugins {
    const requireEmailVerification = invitationOptions.requireEmailVerificationOnInvitation

    return [
        admin(),
        organization({
            ac: postdotOrganizationAccess,
            allowUserToCreateOrganization: false,
            cancelPendingInvitationsOnReInvite: true,
            creatorRole: 'owner',
            invitationExpiresIn: 7 * 24 * 60 * 60,
            // Fixture signups share one workspace across the browser matrix.
            ...(fixtureMode ? { membershipLimit: 10_000 } : {}),
            schema: {
                invitation: {
                    additionalFields: {
                        projectId: {
                            type: 'string',
                            input: true,
                            required: false,
                        },
                        projectRole: {
                            type: 'string',
                            input: true,
                            required: false,
                        },
                    },
                },
            },
            // Workspace groups are provisioned by Postdot. Organizations that
            // exist only in legacy development data must not silently get a
            // new default group.
            teams: { enabled: true, defaultTeam: { enabled: false } },
            ...(requireEmailVerification === undefined
                ? {}
                : { requireEmailVerificationOnInvitation: requireEmailVerification }),
            organizationHooks: {
                afterAcceptInvitation: async ({ invitation, user, organization }) => {
                    const projectInvitation = invitation as typeof invitation &
                        PostdotInvitationFields
                    await hooks.afterOrganizationInvitationAccepted?.({
                        invitationId: invitation.id,
                        organizationId: organization.id,
                        userId: user.id,
                        role: invitation.role,
                        displayName: user.name,
                        ...(typeof projectInvitation.teamId !== 'string'
                            ? {}
                            : { teamId: projectInvitation.teamId }),
                        ...(typeof projectInvitation.projectId !== 'string'
                            ? {}
                            : { projectId: projectInvitation.projectId }),
                        ...(typeof projectInvitation.projectRole !== 'string'
                            ? {}
                            : { projectRole: projectInvitation.projectRole }),
                    })
                },
                afterAddTeamMember: async ({ teamMember, team, user, organization }) => {
                    await hooks.afterOrganizationTeamMemberAdded?.({
                        organizationId: organization.id,
                        teamId: team.id,
                        userId: teamMember.userId,
                        displayName: user.name,
                    })
                },
            },
            ...createInvitationEmailOption(invitationOptions),
            roles: postdotOrganizationRoles,
        }),
        apiKey([
            {
                apiKeyHeaders: ['x-api-key', 'authorization'],
                configId: postdotUserApiKeyConfigId,
                customAPIKeyGetter: ({ request }) => readPostdotApiKey(request),
                defaultPrefix: 'postdot_pat_',
                enableMetadata: true,
                keyExpiration: {
                    defaultExpiresIn: 180 * 24 * 60 * 60,
                    maxExpiresIn: 10 * 365,
                    minExpiresIn: 1,
                },
                rateLimit: { enabled: false },
                references: 'user',
                requireName: true,
            },
        ]),
        twoFactor({
            issuer: 'Postdot',
            totpOptions: {
                digits: 6,
                period: 30,
            },
            backupCodeOptions: {
                amount: 10,
                storeBackupCodes: 'encrypted',
            },
            trustDeviceMaxAge: 30 * 24 * 60 * 60,
        }),
        passkey({
            rpID: passkeyOptions.rpID,
            rpName: 'Postdot',
            ...(passkeyOptions.origins.length === 0 ? {} : { origin: [...passkeyOptions.origins] }),
            // Keep the table's column readable: credential_id rather than credential_i_d.
            schema: { passkey: { fields: { credentialID: 'credentialId' } } },
        }),
        appSignIn(),
        ...(oidc === undefined
            ? []
            : [
                  genericOAuth({
                      config: [
                          {
                              providerId: postdotOidcProviderId,
                              discoveryUrl: oidcDiscoveryUrl(oidc.issuerUrl),
                              clientId: oidc.clientId,
                              ...(oidc.clientSecret === undefined
                                  ? {}
                                  : { clientSecret: oidc.clientSecret }),
                              scopes: ['openid', 'email', 'profile'],
                              pkce: true,
                          },
                      ],
                  }),
              ]),
    ] as unknown as PostdotAuthPlugins
}
