import { staticConnectionPolicy, type ProviderConnectionPolicy } from '@postdot/core'
import type { StoredSecretGroup, ThreadReceiptValidationInput } from '@postdot/db'
import type { OAuthAuthorizationServer, OAuthClientAuthentication } from '@postdot/oauth'

import type { ConnectionMaintenanceOutcome } from '../modules/publishers/connection-health-runtime'
import type { PublisherRuntime } from '../modules/publishers/runtime'
import type { PostPublishCheckFactory } from '../modules/workflow/post-publish-checks'
import type { ProviderAccessTokenRenewalInput } from './access-token-renewal'
import { blueskyModule, createBlueskyAdapters } from './bluesky/module'
import { createBlueskyRuntime, type BlueskyRuntimeOptions } from './bluesky/runtime'
import { dailydevModule, createDailydevAdapters } from './dailydev/module'
import { devtoModule, createDevtoAdapters } from './devto/module'
import { discordModule, createDiscordAdapters } from './discord/module'
import { discourseModule, createDiscourseAdapters } from './discourse/module'
import { facebookModule, createFacebookAdapters } from './facebook/module'
import { createFacebookRuntime, type FacebookRuntimeOptions } from './facebook/runtime'
import { ghostModule, createGhostAdapters } from './ghost/module'
import { hashnodeModule, createHashnodeAdapters } from './hashnode/module'
import { instagramModule, createInstagramAdapters } from './instagram/module'
import { createInstagramRuntime, type InstagramRuntimeOptions } from './instagram/runtime'
import { lemmyModule, createLemmyAdapters } from './lemmy/module'
import { linkedinModule, createLinkedinAdapters } from './linkedin/module'
import { createLinkedInRuntime, type LinkedInRuntimeOptions } from './linkedin/runtime'
import { mastodonModule, createMastodonAdapters } from './mastodon/module'
import { createMastodonRuntime, type MastodonRuntimeOptions } from './mastodon/runtime'
import { matrixModule, createMatrixAdapters } from './matrix/module'
import { mediumModule, createMediumAdapters } from './medium/module'
import { micropubModule, createMicropubAdapters } from './micropub/module'
import { misskeyModule, createMisskeyAdapters } from './misskey/module'
import { nostrModule, createNostrAdapters } from './nostr/module'
import { pinterestModule, createPinterestAdapters } from './pinterest/module'
import { pixelfedModule, createPixelfedAdapters } from './pixelfed/module'
import { redditModule, createRedditAdapters } from './reddit/module'
import type { ProviderRuntimeContext } from './runtime-context'
import type { ProviderSetupDeclaration } from './setup/types'
import { slackModule, createSlackAdapters } from './slack/module'
import { telegramModule, createTelegramAdapters } from './telegram/module'
import { threadsModule, createThreadsAdapters } from './threads/module'
import { createTikTokAdapters, tiktokModule } from './tiktok/module'
import { tiktokPublishSecretGroup } from './tiktok/publish-checkpoints'
import { createTikTokRuntime, type TikTokRuntimeOptions } from './tiktok/runtime'
import { wordpressModule, createWordPressAdapters } from './wordpress/module'
import type { ProviderWorkerContext } from './worker-context'
import { xModule, createXAdapters } from './x/module'
import { createXRuntime, type XRuntimeOptions } from './x/runtime'
import {
    createYouTubeAdapters,
    createYouTubePostPublishChecks,
    youtubeModule,
} from './youtube/module'
import { createYouTubeRuntime, type YouTubeRuntimeOptions } from './youtube/runtime'
import { youtubeUploadSecretGroup } from './youtube/upload-checkpoints'

export const serverProviders = [
    linkedinModule,
    blueskyModule,
    mastodonModule,
    misskeyModule,
    pixelfedModule,
    redditModule,
    mediumModule,
    slackModule,
    matrixModule,
    discourseModule,
    pinterestModule,
    micropubModule,
    discordModule,
    telegramModule,
    facebookModule,
    instagramModule,
    dailydevModule,
    devtoModule,
    ghostModule,
    hashnodeModule,
    wordpressModule,
    threadsModule,
    xModule,
    youtubeModule,
    tiktokModule,
    lemmyModule,
    nostrModule,
] as const
// Provider-owned tables with envelopes that stored secret key rotation must re-encrypt.
export const providerStoredSecretGroups: readonly StoredSecretGroup[] = [
    youtubeUploadSecretGroup,
    tiktokPublishSecretGroup,
]
export const providerApplicationPolicies = serverProviders.flatMap(provider =>
    'application' in provider ? [provider.application] : []
)
export const providerApplicationIds = providerApplicationPolicies.map(policy => policy.id)

/**
 * The setup checklist reads each platform's declaration from the module that
 * owns it, so the scopes, the callback and the review line stay next to the
 * code that runs the connection and no shared module names a provider
 * ([ADR-091](../../../.autonomos/decisions/ADR-091-static-provider-integration-modules.md)).
 */
const providerSetupOrder = [
    'linkedin',
    'x',
    'facebook',
    'instagram',
    'youtube',
    'threads',
    'tiktok',
    'pinterest',
    'reddit',
] as const
export const providerSetupDeclarations: readonly ProviderSetupDeclaration[] =
    providerSetupOrder.flatMap(providerId => {
        const provider = serverProviders.find(candidate => candidate.id === providerId)
        return provider !== undefined && 'setup' in provider ? [provider.setup] : []
    })
export function providerSetupDeclaration(providerId: string) {
    return providerSetupDeclarations.find(declaration => declaration.providerId === providerId)
}

export const providerCommentPolicies = serverProviders.flatMap(provider =>
    'comments' in provider ? [provider.comments] : []
)
export const providerCommentIds = providerCommentPolicies.map(policy => policy.id)
export function commentPolicy(id: string | undefined) {
    return providerCommentPolicies.find(policy => policy.id === id)
}

export const providerReplyPolicies = [
    ...providerCommentPolicies,
    ...serverProviders.flatMap(provider => ('replies' in provider ? [provider.replies] : [])),
]
export const providerReplyIds = providerReplyPolicies.map(policy => policy.id)
export function replyPolicy(id: string) {
    return providerReplyPolicies.find(policy => policy.id === id)
}

/**
 * The composer reads a channel's server offers through its own connection: the
 * custom emoji list and the mention account search. Each provider module owns
 * what its server can read, so shared routes stay neutral ([ADR-091](../../../.autonomos/decisions/ADR-091-static-provider-integration-modules.md)).
 */
export function composerReads(providerId: string) {
    const provider = serverProviders.find(candidate => candidate.id === providerId)
    return provider !== undefined && 'composer' in provider ? provider.composer : undefined
}

export const publisherConnectionPolicies = Object.fromEntries(
    serverProviders.map(provider => [provider.id, provider.connection])
)

/**
 * How each provider's grant behaves, as that provider's module documents it. A provider absent
 * here issues a credential that does not expire on its own, which is true of every app token and
 * API key Postdot stores; the default below says exactly that.
 */
export const providerConnectionHealthPolicies: readonly ProviderConnectionPolicy[] =
    serverProviders.flatMap(provider => ('health' in provider ? [provider.health] : []))

export function providerConnectionHealthPolicy(providerId: string): ProviderConnectionPolicy {
    return (
        providerConnectionHealthPolicies.find(policy => policy.providerId === providerId) ??
        staticConnectionPolicy(providerId)
    )
}

/**
 * The OAuth application a grant is renewed with, as the provider module resolves it. The
 * deployment environment is the fallback, exactly as it is for publishing.
 */
export interface ProviderGrantRenewal {
    readonly authorizationServer: OAuthAuthorizationServer
    readonly clientId: string
    readonly clientAuthentication: OAuthClientAuthentication
}

/**
 * A provider's standard OAuth token endpoint, when refreshing is how its grant stays alive and
 * Postdot already stores the application the credential was connected with. Providers whose
 * renewal runs inside their own publish execution are not listed here; a provider missing from
 * this table keeps its health states, its failure record and its warnings, and still refreshes
 * when a post is due.
 */
export async function resolveProviderGrantRenewal(
    publisher: PublisherRuntime,
    providerId: string,
    providerApplicationId: string | null
): Promise<ProviderGrantRenewal | null> {
    if (providerId === 'linkedin') {
        const resolved = await publisher.resolveLinkedInOAuth(providerApplicationId)
        return resolved === undefined
            ? null
            : {
                  authorizationServer: resolved.authorizationServer,
                  clientId: resolved.clientId,
                  clientAuthentication: resolved.clientAuthentication,
              }
    }
    if (providerId === 'x') {
        const resolved = await publisher.resolveXOAuth(providerApplicationId)
        return resolved === undefined
            ? null
            : {
                  authorizationServer: resolved.authorizationServer,
                  clientId: resolved.clientId,
                  clientAuthentication: resolved.clientAuthentication,
              }
    }
    return null
}

/**
 * A provider's self-renewal for an `access_token` grant, as its module declares it. The
 * shared health job resolves the renewal here and stays neutral ([ADR-091](../../../.autonomos/decisions/ADR-091-static-provider-integration-modules.md)):
 * issuance-session guards, the refresh call and its error codes stay in
 * `providers/<provider>/access-token-renewal.ts`. A provider without the capability is
 * `unsupported` — no provider call is spent on it. Renewals write through the credential
 * refresh context's revision fence, so committed revision propagation lands in that
 * context alone and provider modules only report `conflict` when the fence refuses.
 */
export async function renewProviderAccessTokenGrant(
    input: ProviderAccessTokenRenewalInput & { readonly providerId: string }
): Promise<ConnectionMaintenanceOutcome> {
    const provider = serverProviders.find(candidate => candidate.id === input.providerId)
    if (provider === undefined || !('accessTokenRenewal' in provider))
        return { outcome: 'unsupported' }
    const { providerId: _providerId, ...renewalInput } = input
    return provider.accessTokenRenewal.renewAccessTokenGrant(renewalInput)
}
export type ProviderRuntimeOptions = LinkedInRuntimeOptions &
    BlueskyRuntimeOptions &
    MastodonRuntimeOptions &
    XRuntimeOptions &
    FacebookRuntimeOptions &
    InstagramRuntimeOptions &
    YouTubeRuntimeOptions &
    TikTokRuntimeOptions
export function createProviderRuntime(context: ProviderRuntimeContext) {
    return {
        ...createLinkedInRuntime(context),
        ...createBlueskyRuntime(context),
        ...createMastodonRuntime(context),
        ...createXRuntime(context),
        ...createFacebookRuntime(context),
        ...createInstagramRuntime(context),
        ...createYouTubeRuntime(context),
        ...createTikTokRuntime(context),
    }
}
export type ProviderApplicationId = (typeof providerApplicationPolicies)[number]['id']

export const providerWorkerFactories = [
    createLinkedinAdapters,
    createBlueskyAdapters,
    createMastodonAdapters,
    createMisskeyAdapters,
    createPixelfedAdapters,
    createRedditAdapters,
    createMediumAdapters,
    createSlackAdapters,
    createMatrixAdapters,
    createDiscourseAdapters,
    createPinterestAdapters,
    createMicropubAdapters,
    createXAdapters,
    createDiscordAdapters,
    createTelegramAdapters,
    createFacebookAdapters,
    createInstagramAdapters,
    createDailydevAdapters,
    createDevtoAdapters,
    createGhostAdapters,
    createHashnodeAdapters,
    createWordPressAdapters,
    createThreadsAdapters,
    createYouTubeAdapters,
    createTikTokAdapters,
    createLemmyAdapters,
    createNostrAdapters,
] as const

export const providerPostPublishCheckFactories: readonly PostPublishCheckFactory<ProviderWorkerContext>[] =
    [createYouTubePostPublishChecks]

export function validateThreadReceipt(input: ThreadReceiptValidationInput): boolean {
    const execution = input.profile.execution
    if (execution.kind !== 'built_in') return false
    const provider = serverProviders.find(provider => provider.id === execution.contractId)
    return (
        !!provider &&
        'thread' in provider &&
        provider.thread.validateReceipt(input.receipt, input.destination?.externalAccountId)
    )
}

/**
 * The client id and secret an operator set in the deployment environment. The
 * setup test asks the same platform question whether the application was saved
 * in Studio or supplied from the environment, so this is the one place that
 * knows where each provider keeps them.
 */
export function deploymentApplicationCredentials(
    options: ProviderRuntimeOptions,
    providerId: string
): { readonly clientId: string; readonly clientSecret: string } | null {
    const applications: Record<
        string,
        { readonly clientId: string; readonly clientSecret: string }
    > = {
        ...(options.linkedin === undefined ? {} : { linkedin: options.linkedin }),
        ...(options.facebook === undefined ? {} : { facebook: options.facebook }),
        ...(options.x === undefined ? {} : { x: options.x }),
    }
    return applications[providerId] ?? null
}

export function configuredDeploymentApplications(options: ProviderRuntimeOptions) {
    return [
        ...(options.linkedin ? ['linkedin'] : []),
        ...(options.bluesky ? ['bluesky'] : []),
        ...(options.facebook ? ['facebook'] : []),
        ...(options.x ? ['x'] : []),
    ]
}
