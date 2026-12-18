import { runInstallationUpgradeStep } from '@postdot/db'
import {
    LINKEDIN_OAUTH_AUTHORIZATION_ENDPOINT,
    LINKEDIN_OAUTH_ISSUER,
    LINKEDIN_OAUTH_TOKEN_ENDPOINT,
    createLinkedInOrganizationClient,
    createLinkedInMemberProfileClient,
    type LinkedInMemberProfileClient,
    type LinkedInOrganizationClient,
} from '@postdot/linkedin'
import {
    clientSecretPost,
    type OAuthAuthorizationServer,
    type OAuthClientAuthentication,
} from '@postdot/oauth'

import type { ProviderRuntimeContext } from '../runtime-context'
export interface LinkedInRuntimeOptions {
    readonly linkedin?: {
        readonly communityManagement?: boolean
        readonly clientId: string
        readonly clientSecret: string
        readonly authorizationServer?: OAuthAuthorizationServer
        readonly profileClient?: LinkedInMemberProfileClient
        readonly organizationClient?: LinkedInOrganizationClient
    }
}
const defaultLinkedInAuthorizationServer: OAuthAuthorizationServer = {
    issuer: LINKEDIN_OAUTH_ISSUER,
    authorizationEndpoint: LINKEDIN_OAUTH_AUTHORIZATION_ENDPOINT,
    tokenEndpoint: LINKEDIN_OAUTH_TOKEN_ENDPOINT,
    // LinkedIn's standard web flow uses client-secret-post without PKCE. Its
    // PKCE flow is a separate native-client integration with different provider
    // requirements; state validation remains enabled for this server flow.
    pkce: 'disabled',
}
/** Its completion row lives in installation_upgrade_steps (migration 0034). */
export const linkedInCommunityManagementUpgradeStep =
    'linkedin_community_management_from_environment'
export interface LinkedInEnvironmentApplication {
    readonly communityManagement?: boolean
    readonly clientId: string
    readonly clientSecret: string
    readonly authorizationServer: OAuthAuthorizationServer
    readonly clientAuthentication: OAuthClientAuthentication
    readonly profileClient: LinkedInMemberProfileClient
    readonly organizationClient: LinkedInOrganizationClient
}
export interface ResolvedLinkedInApplication {
    readonly applicationId: string | null
    readonly communityManagement: boolean
    readonly memberFeedRead: boolean
    readonly clientId: string
    readonly clientSecret: string
    readonly authorizationServer: OAuthAuthorizationServer
    readonly clientAuthentication: OAuthClientAuthentication
    readonly profileClient: LinkedInMemberProfileClient
    readonly organizationClient: LinkedInOrganizationClient
}
export interface LinkedInRuntime {
    readonly linkedin: LinkedInEnvironmentApplication | undefined
    readonly callbackUri: string
    readonly resolveLinkedInApplication: (
        applicationId?: string | null
    ) => Promise<ResolvedLinkedInApplication | undefined>
    readonly carryOverLinkedInCommunityManagement: () => Promise<number | undefined>
    readonly seedProviderApplicationSettings: (
        providerId: string,
        clientId: string | null | undefined
    ) => { readonly communityManagementEnabled?: true }
    readonly resolveLinkedInOAuth: (applicationId?: string | null) => Promise<
        | {
              readonly clientId: string
              readonly clientAuthentication: OAuthClientAuthentication
              readonly authorizationServer: OAuthAuthorizationServer
          }
        | undefined
    >
}
export function createLinkedInRuntime({
    database,
    options,
    providerApplicationStore,
    now,
}: ProviderRuntimeContext): LinkedInRuntime {
    const callbackUri = new URL('/api/oauth/linkedin/callback', options.apiOrigin).toString()
    const linkedin =
        options.linkedin === undefined
            ? undefined
            : {
                  ...options.linkedin,
                  authorizationServer:
                      options.linkedin.authorizationServer ?? defaultLinkedInAuthorizationServer,
                  clientAuthentication: clientSecretPost(options.linkedin.clientSecret),
                  profileClient:
                      options.linkedin.profileClient ?? createLinkedInMemberProfileClient(),
                  organizationClient:
                      options.linkedin.organizationClient ?? createLinkedInOrganizationClient(),
              }
    async function resolveLinkedInApplication(
        applicationId?: string | null
    ): Promise<ResolvedLinkedInApplication | undefined> {
        if (applicationId === null) {
            return linkedin === undefined
                ? undefined
                : {
                      applicationId: null,
                      ...linkedin,
                      communityManagement: linkedin.communityManagement === true,
                      memberFeedRead: false,
                  }
        }
        const configured = await providerApplicationStore.resolveProviderApplication(
            'linkedin',
            applicationId
        )
        if (configured !== null) {
            if (configured.clientId === null || configured.clientSecret === null) return undefined
            return {
                applicationId: configured.id,
                communityManagement: configured.communityManagementEnabled,
                memberFeedRead: configured.memberFeedReadEnabled,
                clientId: configured.clientId,
                clientSecret: configured.clientSecret,
                authorizationServer:
                    options.linkedin?.authorizationServer ?? defaultLinkedInAuthorizationServer,
                clientAuthentication: clientSecretPost(configured.clientSecret),
                profileClient:
                    options.linkedin?.profileClient ?? createLinkedInMemberProfileClient(),
                organizationClient:
                    options.linkedin?.organizationClient ?? createLinkedInOrganizationClient(),
            }
        }
        if (applicationId !== undefined && applicationId !== null) {
            return undefined
        }
        if (await providerApplicationStore.hasProviderApplication('linkedin')) return undefined
        if (linkedin === undefined) return undefined
        return {
            applicationId: null,
            ...linkedin,
            communityManagement: linkedin.communityManagement === true,
            memberFeedRead: false,
        }
    }

    return {
        linkedin,
        callbackUri,
        resolveLinkedInApplication,
        /**
         * Carries LINKEDIN_COMMUNITY_MANAGEMENT over to the stored applications
         * that existed before the runtime setting, once per installation. Later
         * starts leave the setting to Studio, the API and the CLI. Returns how
         * many applications were turned on, or undefined when the step already ran.
         */
        async carryOverLinkedInCommunityManagement(): Promise<number | undefined> {
            const result = await runInstallationUpgradeStep(
                database,
                linkedInCommunityManagementUpgradeStep,
                async () =>
                    linkedin?.communityManagement === true
                        ? providerApplicationStore.enableCommunityManagementForClient(
                              'linkedin',
                              linkedin.clientId
                          )
                        : 0,
                now
            )
            return result.kind === 'completed' ? result.value : undefined
        },
        seedProviderApplicationSettings(providerId: string, clientId: string | null | undefined) {
            return providerId === 'linkedin' &&
                clientId === linkedin?.clientId &&
                linkedin?.communityManagement
                ? { communityManagementEnabled: true }
                : {}
        },
        resolveLinkedInOAuth: async (applicationId?: string | null) => {
            const resolved = await resolveLinkedInApplication(applicationId)
            if (resolved === undefined) return undefined
            return {
                clientId: resolved.clientId,
                clientAuthentication: resolved.clientAuthentication,
                authorizationServer: resolved.authorizationServer,
            }
        },
    }
}
