import type { PostdotAuth } from '@postdot/auth'
import type { GifProvider } from '@postdot/core'
import type { CustomHttpEgressOptions, PrivateDestinationRule } from '@postdot/custom-http'
import {
    createAgentOnboardingStore,
    createAgenticAutomationStore,
    createAnalyticsInsightsStore,
    createAnalyticsSettingsStore,
    createAssistantComposerStore,
    createAssistantUsageStore,
    createBestTimeStore,
    createMediaGenerationStore,
    createConnectionHealthStore,
    createFeedStore,
    createOAuthStore,
    createAssistantConversationStore,
    createAssistantDueStore,
    createOnboardingChecklistStore,
    createProjectArchiveStore,
    createProjectSourceStore,
    type ProjectSourceStore,
    createProjectOverviewStore,
    type AgenticAutomationStore,
    type ResourceLifecycleStore,
    createWorkflowStore,
} from '@postdot/db'
import type {
    InstallationUsageTelemetryStore,
    NotificationEmailStore,
    ProjectBrowserAccessStore,
    AssistantComposerStore,
    AssistantUsageStore,
} from '@postdot/db'
import type {
    AgentOnboardingStore,
    AnalyticsInsightsStore,
    AnalyticsSettingsStore,
    AnalyticsStore,
    BestTimeStore,
    ApiKeyUsageStore,
    OAuthStore,
    AssistantSearchStore,
    AccessStore,
    ChannelGifSettingsStore,
    EventJournalStore,
    DatabaseHandle,
    FeedStore,
    IdentityImageStore,
    InstallationErrorReportingStore,
    InstallationLabsSettingsStore,
    InstallationProblemsStore,
    InstallationSecuritySettingsStore,
    InstallationTrashSettingsStore,
    InstallationUpdateSettingsStore,
    MediaAssetStore,
    MediaGenerationStore,
    NotificationStore,
    OnboardingChecklistStore,
    ProjectArchiveStore,
    ProjectOverviewStore,
    ProviderAnalyticsStore,
    PublicationCommentStore,
    SharedAssistantApprovalStore,
    SharedAssistantConversationStore,
    SharedAssistantMentionStore,
    SharedAssistantSearchStore,
    BrowserTabRecord,
    BrowserTabStore,
    ProjectBrowserSessionsStore,
    SharedAssistantTurnStore,
    ClientGroupsStore,
    TaxonomyStore,
    UpdateNoticeDismissalsStore,
    WebhookStore,
} from '@postdot/db'
import type { MediaStore } from '@postdot/media'
import type { Logger } from 'pino'

import {
    createAuthenticatedElysia,
    preserveAuthenticatedRoutes,
    widenAuthenticatedElysia,
} from '../../plugins/auth'
import { createProviderAnalyticsCollector } from '../../providers/analytics-collector'
import {
    createProjectCommentsReaders,
    registerProjectProviderAnalytics,
    type ProjectProviderOptions,
} from '../../providers/project-routes'
import { createProviderAnalyticsServices } from '../../providers/project-routes'
import { createQuoteValidation } from '../../providers/quote-validation'
import { providerConnectionHealthPolicy } from '../../providers/registry'
import type { RecoveryService } from '../../recovery'
import { registerAgentOnboardingRoutes } from '../access/agent-onboarding-routes'
import { registerUserApiKeyRoutes } from '../access/api-key-routes'
import { registerAccessRoutes } from '../access/routes'
import { registerSecuritySettingsRoutes } from '../access/security-settings-routes'
import type { ApiKeyFirstUse } from '../access/user-api-key-authentication'
import { registerWorkspaceRoutes } from '../access/workspace-routes'
import {
    createAnalyticsCollectionRuntime,
    type AnalyticsCollectionRuntime,
} from '../analytics/collection-runtime'
import { registerAutomationRoutes } from '../assistant/automation-routes'
import {
    createAutomationRunner,
    createUnavailableAutomationExecutor,
    type AutomationEventTriggerInput,
    type AutomationRunOutcome,
} from '../assistant/automation-runtime'
import type { BrowserArchivePurger } from '../assistant/browser-purge'
import type { BrowserReadiness } from '../assistant/browser-readiness'
import { registerComposerAssistSettingsRoutes } from '../assistant/composer-assist-routes'
import {
    createDbInboxCommentLoader,
    createInboxAssistService,
    type InboxAssistComplete,
} from '../assistant/inbox-assist'
import { registerProjectInboxAssistRoutes } from '../assistant/inbox-assist-routes'
import type { LentTabs } from '../assistant/lent-tab'
import { registerLentTabRoutes } from '../assistant/lent-tab-routes'
import type { AssistantMemoryService } from '../assistant/memory'
import { registerAssistantMemoryRoutes } from '../assistant/memory-routes'
import { getCatalogModelInfo } from '../assistant/provider'
import { registerAssistantSearchRoutes } from '../assistant/search-routes'
import type { AssistantSettingsService } from '../assistant/settings'
import { registerAssistantSettingsRoutes } from '../assistant/settings-routes'
import type { WebSearchAdministration } from '../assistant/settings-routes'
import { registerSharedAssistantDiscoveryRoutes } from '../assistant/shared-discovery-routes'
import { registerSharedAssistantRoutes } from '../assistant/shared-routes'
import type { TranscriptionSettingsService } from '../assistant/transcription'
import { registerAssistantUsageRoutes } from '../assistant/usage-routes'
import { createIdentityConfirmation } from '../backups/confirmation'
import { registerBackupRoutes, type BackupRoutesOptions } from '../backups/routes'
import type { ConnectionLinkService } from '../connect/service'
import type { DiagnosticsChecksService } from '../diagnostics/checks'
import type { DiagnosticsReportService } from '../diagnostics/report'
import { registerDiagnosticsRoutes } from '../diagnostics/routes'
import type { DotMemory } from '../dots/memory'
import { createDotRoutes, type DotRoutesOptions } from '../dots/routes'
import type { EmailSettingsService } from '../email/settings'
import { registerEmailSettingsRoutes } from '../email/settings-routes'
import { registerErrorReportingRoutes } from '../error-reporting/routes'
import { registerExportRoutes } from '../exports/export-routes'
import { registerExtensionRoutes, type ExtensionRoutesOptions } from '../extension/routes'
import { registerFeedRoutes } from '../feeds/feed-routes'
import { registerChannelGifRoutes } from '../gif/channel-routes'
import { createGiphyClient } from '../gif/giphy'
import { createKlipyClient } from '../gif/klipy'
import { registerGifRoutes, type GifSearchClient } from '../gif/routes'
import type { GifSettingsService } from '../gif/settings'
import type { IdentityImageResolver } from '../identity-images/resolver'
import { registerIdentityImageRoutes } from '../identity-images/routes'
import { registerLabsRoutes } from '../labs'
import type { DriveMediaImporter } from '../media/drive-import'
import { registerMediaRoutes, type DemoMediaQuota } from '../media/routes'
import type { MediaUrlImporter } from '../media/url-import'
import { registerMethodRoutes } from '../methods/method-routes'
import type { MethodService } from '../methods/methods'
import { createAgentTokenAuthenticator } from '../oauth/authentication'
import type { ClientMetadataResolver } from '../oauth/client-metadata-document'
import { registerOAuthClientRoutes } from '../oauth/client-routes'
import { registerOAuthConsentRoutes } from '../oauth/consent-routes'
import type { PastPostsService } from '../past-posts/service'
import { registerProviderApplicationRoutes } from '../publishers/application-config-routes'
import {
    createConnectionHealthRuntime,
    type ConnectionHealthRuntime,
} from '../publishers/connection-health-runtime'
import {
    createConnectionAttentionNotifier,
    createConnectionMaintainer,
} from '../publishers/health-maintenance'
import { registerProviderSetupRoutes } from '../publishers/provider-setup-routes'
import { registerRecoveryRoutes } from '../recovery/routes'
import { registerOidcSettingsRoutes } from '../sign-in/oidc-routes'
import type { OidcSettingsService } from '../sign-in/oidc-settings'
import type { GitHubService } from '../sources/github'
import type { DriveService } from '../sources/google-drive'
import type { NotionService } from '../sources/notion'
import { registerServiceRoutes } from '../sources/service-routes'
import type { SlackService } from '../sources/slack'
import { registerSourceRoutes } from '../sources/source-routes'
import { registerUpdateNoticeRoutes } from '../updates/notice-routes'
import type { UpdateStatusReader } from '../updates/release-check'
import { registerUpdateSettingsRoutes } from '../updates/settings-routes'
import type { UsagePulseService } from '../usage-telemetry/pulse'
import { registerUsageTelemetryRoutes } from '../usage-telemetry/routes'
import type { VoiceService } from '../voice/voice'
import { registerVoiceRoutes } from '../voice/voice-routes'
import type { WebhookEventSender } from '../webhooks/runtime'
import { registerProjectAccessGrantRoutes } from './access-grant-routes'
import { registerAnalyticsInsightRoutes } from './analytics-insight-routes'
import { registerAnalyticsRoutes } from './analytics-routes'
import {
    canApiKeyAccessRequest,
    explainApiKeyRefusal,
    requiredApiKeyCapability,
} from './api-key-permissions'
import { registerAuditEventRoutes } from './audit-event-routes'
import { registerBestTimeRoutes } from './best-time-routes'
import type { ProjectBrowserAccessGate } from './browser-access'
import type { BrowserSessionQueue } from './browser-queue'
import { createChannelAccessPolicy } from './channel-access-policy'
import { registerChannelConnectionLinkRoutes } from './channel-connection-link-routes'
import { registerChannelProfilePresetRoutes } from './channel-profile-preset-routes'
import { registerChannelProfileRoutes } from './channel-profile-routes'
import { registerChannelRoutes } from './channel-routes'
import { registerProjectChannelSetRoutes } from './channel-set-routes'
import type { ProjectChannelSetService } from './channel-sets'
import { registerClientRoutes } from './client-routes'
import { registerConnectionHealthRoutes } from './connection-health-routes'
import { registerProjectGuidelineRoutes } from './guideline-routes'
import type { ProjectGuidelineService } from './guidelines'
import { registerImageDesignRoutes } from './image-design-routes'
import type { ImageDesignService } from './image-designs'
import { registerProjectInboxRoutes } from './inbox-routes'
import type { LinksPageService } from './links-page'
import { registerLinksPageRoutes } from './links-page-routes'
import { registerMarketingRoutes } from './marketing-routes'
import { registerProjectMemberRoutes } from './member-routes'
import {
    registerNotificationRoutes,
    type PersonalNotificationRoutesOptions,
} from './notification-routes'
import { registerOnboardingChecklistRoutes } from './onboarding-checklist-routes'
import { registerPastPostsRoutes } from './past-posts-routes'
import { registerPostCommentRoutes } from './post-comment-routes'
import { registerPostIdeaRoutes } from './post-idea-routes'
import { registerPostPendingQuoteRoutes } from './post-pending-quote-routes'
import { registerPostRoutes } from './post-routes'
import { registerPostTrashRoutes } from './post-trash-routes'
import { registerProjectBrowserRoutes } from './project-browser-routes'
import { registerProjectOverviewRoutes } from './project-overview-routes'
import { registerProjectShareLinkRoutes } from './project-share-link-routes'
import { registerPublicationCommentsRoutes } from './publication-comments-routes'
import { registerPublicationFirstCommentRoutes } from './publication-first-comment-routes'
import type { PublicationFirstCommentService } from './publication-first-comment-service'
import { registerPublicationPlatformReviewRoutes } from './publication-platform-review-routes'
import { registerPublicationRemoteEditRoutes } from './publication-remote-edit-routes'
import type { PublicationRemoteEditService } from './publication-remote-edit-service'
import { registerPublicationRemoteEngagementRoutes } from './publication-remote-engagement-routes'
import { registerPublicationRemotePinRoutes } from './publication-remote-pin-routes'
import type { PublicationRemotePinService } from './publication-remote-pin-service'
import { registerPublicationRemoteRemovalRoutes } from './publication-remote-removal-routes'
import type { PublicationRemoteRemovalService } from './publication-remote-removal-service'
import { registerPublicationRepliesRoutes } from './publication-replies-routes'
import type { PublicationRepliesService } from './publication-replies-service'
import { registerPublicationReviewLinkRoutes } from './publication-review-link-routes'
import { registerPublicationRoutes } from './publication-routes'
import { registerPublisherRoutes } from './publisher-routes'
import { registerRealtimeRoutes } from './realtime-routes'
import type { ProjectRealtimeHub, UserRealtimeHub } from './realtime-runtime'
import { registerResourceLifecycleRoutes } from './resource-lifecycle-routes'
import { registerProjectRoutes } from './routes'
import { registerSearchRoutes } from './search-routes'
import { registerProjectSignatureRoutes } from './signature-routes'
import type { ProjectSignatureService } from './signatures'
import { registerTaxonomyRoutes } from './taxonomy-routes'
import type { ManualStore, PublisherRuntime } from './types'
import { registerWebhookRoutes } from './webhook-routes'
import { registerWorkspaceChannelRoutes } from './workspace-channel-routes'

/**
 * A post in the trash, and its channels, answer only to the trash routes (ADR-107): reading or
 * changing them otherwise says the post is in the trash, which Studio shows with Restore.
 */
function decodePathSegment(segment: string): string | null {
    try {
        return decodeURIComponent(segment)
    } catch {
        return null
    }
}

async function isTrashedPostRequest(
    manualStore: ManualStore,
    projectId: string,
    requestPath: string,
    method: string
): Promise<boolean> {
    const match = /^\/api\/projects\/[^/]+\/(posts|publications)\/([^/]+)(?:\/([^/]+))?/.exec(
        requestPath
    )
    if (!match) return false
    const [, resource, rawId, action] = match
    const id = decodePathSegment(rawId!)
    if (id === null) return false
    if (resource === 'posts') {
        if (action === 'restore' || action === 'purge') return false
        if (action === undefined && method.toUpperCase() === 'DELETE') return false
        return manualStore.isPostInTrash(projectId, id)
    }
    return manualStore.isPublicationInTrash(projectId, id)
}

function isProjectAccessPath(projectId: string, requestPath: string): boolean {
    const basePath = `/api/projects/${projectId}/`
    return ['members', 'user-grants', 'team-grants', 'invitations', 'lifecycle', 'policy'].some(
        segment => {
            const path = `${basePath}${segment}`
            return requestPath === path || requestPath.startsWith(`${path}/`)
        }
    )
}

/** The stores the shared Assistant conversation contract reads and writes. */
export interface SharedAssistantStores {
    readonly conversations: SharedAssistantConversationStore
    readonly turns: SharedAssistantTurnStore
    readonly search: SharedAssistantSearchStore
    readonly mentions: SharedAssistantMentionStore
    readonly approvals: SharedAssistantApprovalStore
    /** Asks the shared Assistant worker to poll now; set while the worker runs. */
    readonly wake?: () => void
}

export interface ProjectModuleOptions extends ProjectProviderOptions {
    readonly resourceLifecycle: ResourceLifecycleStore
    readonly auth: PostdotAuth
    readonly manualStore: ManualStore
    readonly publisher: PublisherRuntime
    readonly identityImages: IdentityImageStore
    readonly identityImageResolver: IdentityImageResolver
    readonly media?: MediaAssetStore
    /** The object store an archive is written to, when the installation has one. */
    readonly mediaStore?: MediaStore
    readonly mediaUrlImporter?: MediaUrlImporter
    readonly mediaDriveImporter?: DriveMediaImporter
    /** Demo mode (Track B): per-workspace media budget for ephemeral workspaces. */
    readonly demoMediaQuota?: DemoMediaQuota
    /** Demo mode (Track B): outbound webhook/feed creation stays disabled. */
    readonly demoMode?: boolean
    readonly logger?: Logger
    readonly onWorkScheduled?: () => void
    /**
     * The installation's public address, the one its emails link to. Review
     * links are handed out as absolute addresses built from it.
     */
    readonly reviewLinkOrigin?: string
    readonly connectionLinks: ConnectionLinkService
    readonly now?: () => number
    readonly access: AccessStore
    readonly securitySettings: InstallationSecuritySettingsStore
    readonly trashSettings: InstallationTrashSettingsStore
    readonly errorReporting: InstallationErrorReportingStore
    readonly browserReadiness: () => Promise<BrowserReadiness>
    readonly labsSettings: InstallationLabsSettingsStore
    /** The GIF picker setting; absent in minimal test apps, which then serve no GIF routes. */
    readonly gifSettings?: GifSettingsService
    readonly channelGifSettings?: ChannelGifSettingsStore
    /** Replaces the provider client in tests, so no request leaves the machine. */
    readonly gifClient?: (provider: GifProvider, apiKey: string) => GifSearchClient
    /** Replaces the inbox assist model call in tests, so no request leaves the machine. */
    readonly inboxAssistComplete?: InboxAssistComplete
    readonly updateSettings: InstallationUpdateSettingsStore
    readonly updateNotice: UpdateNoticeDismissalsStore
    /** The newest release this server checked for, cached for half a day. */
    readonly updateStatus: UpdateStatusReader
    /** Telemetry pulse (SPEC-024); absent in minimal test apps, which then serve no routes. */
    readonly usageTelemetry?: {
        readonly settings: InstallationUsageTelemetryStore
        readonly service: UsagePulseService
        readonly doNotTrack: boolean
    }
    readonly installationProblems: InstallationProblemsStore
    readonly diagnosticsChecks: DiagnosticsChecksService
    readonly diagnosticsReport: DiagnosticsReportService
    readonly recovery?: RecoveryService
    readonly backups?: BackupRoutesOptions
    readonly emailSettings?: EmailSettingsService
    readonly oidcSettings?: OidcSettingsService
    readonly assistantSettings?: AssistantSettingsService
    readonly composerAssistStore?: AssistantComposerStore
    readonly assistantUsageStore?: AssistantUsageStore
    /** AI generation jobs; created from the database when absent. */
    readonly mediaGenerationStore?: MediaGenerationStore
    /**
     * Agentic automations (issue 573 step 2). The store is created from the
     * database when absent; `runNow` is the app-level runner bound to the
     * live Assistant runtime, and a runner with no executor stands in when
     * it is absent (runs then record as failed with that reason).
     */
    readonly automations?: {
        readonly store?: AgenticAutomationStore
        readonly runNow?: (input: {
            readonly projectId: string
            readonly automationId: string
            readonly triggeredByUserId: string
        }) => Promise<AutomationRunOutcome>
        /** Offers a project happening to its event automations; see the runner. */
        readonly triggerEvent?: (
            input: AutomationEventTriggerInput
        ) => Promise<readonly AutomationRunOutcome[]>
    }
    readonly transcriptionSettings?: TranscriptionSettingsService
    readonly webSearch?: WebSearchAdministration
    readonly guidelines: ProjectGuidelineService
    readonly voice: VoiceService
    /** Ways of going about posts (ADR-122). */
    readonly methods: MethodService
    readonly personLanguage?: ((userId: string) => Promise<string | null>) | undefined
    /** The whole API, for a choice that makes and plans posts as the person who chooses. */
    readonly dispatch: (request: Request) => Promise<Response>
    readonly channelSets: ProjectChannelSetService
    readonly imageDesigns: ImageDesignService
    readonly linksPage: LinksPageService
    readonly pastPosts: PastPostsService
    readonly signatures: ProjectSignatureService
    readonly assistantMemory?: AssistantMemoryService
    /** What the dots remember, erased with an access like the Assistant memory (ADR-117). */
    readonly dotRoutes?: DotRoutesOptions
    readonly dotMemory?: Pick<DotMemory, 'prune'>
    readonly assistantSearch?: AssistantSearchStore
    readonly sharedAssistant?: SharedAssistantStores
    readonly emailAlerts?: {
        store: NotificationEmailStore
        available: boolean | (() => boolean)
    }
    readonly personalNotifications?: PersonalNotificationRoutesOptions
    readonly notifications: NotificationStore
    readonly analytics: AnalyticsStore
    readonly analyticsInsights?: AnalyticsInsightsStore
    readonly analyticsSettings?: AnalyticsSettingsStore
    readonly projectArchives?: ProjectArchiveStore
    readonly feedStore?: FeedStore
    /** Resolution for the feed add-time egress check; real DNS when absent. */
    readonly feedResolveHostname?: CustomHttpEgressOptions['resolveHostname']
    readonly github?: GitHubService
    readonly drive?: DriveService
    readonly slack?: SlackService
    readonly notion?: NotionService
    readonly sourceStore?: ProjectSourceStore
    readonly sourceResolveHostname?: CustomHttpEgressOptions['resolveHostname']
    readonly sourceOwnOrigins?: readonly string[]
    readonly onSourceChanged?: () => void
    /** Hands the leader-only collection runtime to the host that starts it. */
    readonly onAnalyticsCollection?: (runtime: AnalyticsCollectionRuntime) => void
    readonly onConnectionHealth?: (runtime: ConnectionHealthRuntime) => void
    readonly bestTime?: BestTimeStore
    /** The tabs people lend to the Assistant from their own browser (SPEC-031). */
    readonly lentTabs: LentTabs
    readonly extension: ExtensionRoutesOptions
    readonly publicationFirstComments: PublicationFirstCommentService
    readonly publicationReplies: PublicationRepliesService
    readonly publicationRemoteEdit: PublicationRemoteEditService
    readonly publicationRemoteEngagement: Record<'like' | 'repost', PublicationRemotePinService>
    readonly publicationRemotePin: PublicationRemotePinService
    readonly publicationRemoteRemoval: PublicationRemoteRemovalService
    readonly publicationComments: PublicationCommentStore
    readonly database: DatabaseHandle
    readonly providerAnalytics: ProviderAnalyticsStore
    readonly taxonomy: TaxonomyStore
    readonly clients: ClientGroupsStore
    readonly webhooks: WebhookStore
    readonly webhookPrivateDestinations?: readonly PrivateDestinationRule[]
    readonly webhookResolveHostname?: CustomHttpEgressOptions['resolveHostname']
    readonly webhookSender?: WebhookEventSender
    readonly webhookStudioOrigin?: string | null
    readonly eventJournal: EventJournalStore
    readonly projectChanges?: ProjectRealtimeHub
    readonly userChanges?: UserRealtimeHub
    /** Records API key use for last-used reporting; absent in minimal test apps. */
    readonly apiKeyUsage?: ApiKeyUsageStore
    /** Persists the agent onboarding pill dismissal per user. */
    readonly agentOnboarding?: AgentOnboardingStore
    /** Aggregates the all-projects home summaries; created from the database when absent. */
    readonly projectOverviews?: ProjectOverviewStore
    /** OAuth 2.1 agent grants (SPEC-023); created from the database when absent. */
    readonly oauth?: OAuthStore
    /** Configured OAuth issuer origin; discovery never trusts the Host header. */
    readonly oauthIssuer?: string
    /** HMAC secret for the OAuth browser-binding cookie. */
    readonly oauthCookieSecret?: string
    /** Client ID Metadata Document resolver shared with the OAuth routes. */
    readonly oauthClientMetadata?: ClientMetadataResolver
    /** Persists the first-run checklist dismissal and derives its steps. */
    readonly onboardingChecklist?: OnboardingChecklistStore
    /** Runs at a key's first authenticated call, for live connection confirmation. */
    readonly onApiKeyFirstUse?: (use: ApiKeyFirstUse) => void
    /** Project browser sessions (SPEC-022 PR 2); absent in minimal test apps. */
    readonly browserSessions?: ProjectBrowserSessionsStore
    /** Deletes queued browser archives in the sidecar; absent without a browser service. */
    readonly browserPurger?: BrowserArchivePurger
    /** Browser tab records (SPEC-022 PR 3); absent in minimal test apps. */
    readonly browserTabs?: BrowserTabStore
    /** Materializes an activated tab on the one live page; absent without a browser service. */
    readonly browserTabActivated?: (
        projectId: string,
        sessionName: string,
        tab: BrowserTabRecord,
        actorUserId: string
    ) => void | Promise<void>
    /** Who may open a project browser (SPEC-022 PR 5), from the installation setting. */
    readonly browserAccess: ProjectBrowserAccessGate
    /** The saved Project browser access value; absent in minimal test apps. */
    readonly browserAccessSettings?: ProjectBrowserAccessStore
    /** The browser start queue (SPEC-022 PR 5). */
    readonly browserQueue: BrowserSessionQueue
    /** Runs a toolbar action on the live page; absent without a browser service. */
    readonly browserCommand?: (input: {
        readonly projectId: string
        readonly sessionName: string
        readonly actorUserId: string
        readonly action: 'navigate' | 'back' | 'forward' | 'reload'
        readonly url?: string
    }) => Promise<Record<string, unknown>>
    /** Starts the session the queue admitted; absent without a browser service. */
    readonly browserStartSession?: (input: {
        readonly projectId: string
        readonly sessionName: string
        readonly actorUserId: string
    }) => Promise<void>
}

/**
 * A person who leaves a project loses what the Assistant and their dots remember of it (ADR-106 §4,
 * ADR-117 §6). Grant removals erase at once; other ways of losing access are caught when a memory
 * is next read and by the daily sweep. The prototype keeps the store's own `this` bindings.
 */
function withMemoryErasure(
    access: AccessStore,
    memories: readonly { prune(userId?: string, projectId?: string): Promise<void> }[]
): AccessStore {
    const wrapped: AccessStore = Object.create(access)
    wrapped.removeProjectUserAccess = async (projectId, userId, actorUserId) => {
        const removed = await access.removeProjectUserAccess(projectId, userId, actorUserId)
        if (removed) for (const memory of memories) await memory.prune(userId, projectId)
        return removed
    }
    wrapped.removeProjectTeamAccess = async (projectId, teamId, actorUserId) => {
        const removed = await access.removeProjectTeamAccess(projectId, teamId, actorUserId)
        if (removed) for (const memory of memories) await memory.prune(undefined, projectId)
        return removed
    }
    return wrapped
}

export function createProjectModule(input: ProjectModuleOptions) {
    const memories = [input.assistantMemory, input.dotMemory].filter(item => item !== undefined)
    const options =
        memories.length === 0
            ? input
            : { ...input, access: withMemoryErasure(input.access, memories) }
    const authenticated = createAuthenticatedElysia(options.auth, {
        resourceLifecycle: options.resourceLifecycle,
        connectionLinks: options.connectionLinks,
        ...(options.oauthCookieSecret === undefined
            ? {}
            : { mcpDispatchSecret: options.oauthCookieSecret }),
        isTwoFactorRequired: userId => options.securitySettings.requiresTwoFactorSetup(userId),
        authorizeRetirementReceipt: async (projectId, userId, path) =>
            path === `/api/projects/${projectId}/lifecycle` &&
            (await options.resourceLifecycle.canReadReceipt('project', projectId, userId)),
        authenticateBetterAuthProjectApiKey: createAgentTokenAuthenticator({
            auth: options.auth,
            oauth: options.oauth ?? createOAuthStore(options.database),
            access: options.access,
            usage: options.apiKeyUsage,
            now: options.now,
            onFirstUse: options.onApiKeyFirstUse,
        }),
        authorizeUserApiKeyRequest: canApiKeyAccessRequest,
        explainApiKeyRefusal,
        isInTrash: (projectId, requestPath, method) =>
            isTrashedPostRequest(options.manualStore, projectId, requestPath, method),
        // One shared decision for sessions and API keys: live project access
        // first, then the documented workspace-manager reach limited to the
        // project access surface.
        authorizeProjectAccess: async (projectId, userId, requestPath, requestContext) => {
            if (await options.access.canAccessProject(projectId, userId)) {
                const channelId = requestPath.match(
                    /^\/api\/projects\/[^/]+\/channels\/([^/]+)/
                )?.[1]
                const managementWrite =
                    requestContext &&
                    (requiredApiKeyCapability(requestContext.method, requestPath) ===
                        'channel:manage' ||
                        requestPath.includes('/publisher/'))
                if (
                    channelId &&
                    managementWrite &&
                    (!options.resourceLifecycle ||
                        (await options.resourceLifecycle.projectState(projectId)) === 'active')
                ) {
                    const ctx = await options.manualStore.sharedChannels.contextFor({
                        contextProjectId: projectId,
                        subjectId: userId,
                        authorization: createChannelAccessPolicy({
                            access: options.access,
                            userId,
                            authMethod: requestContext.authMethod,
                            apiKeyProjectIds: requestContext.apiKeyProjectIds,
                            apiKeyPermissions: requestContext.apiKeyPermissions,
                        }),
                    })
                    return (
                        ctx !== null &&
                        (await options.manualStore.sharedChannels.getCadence(ctx, channelId))
                            ?.canManage === true
                    )
                }
                return true
            }
            // Project-scoped lists a workspace manager reaches without a project grant: the
            // service's own read and manage rules decide, exactly like the guidelines.
            const managedPaths = [
                {
                    path: `/api/projects/${encodeURIComponent(projectId)}/guidelines`,
                    service: options.guidelines,
                },
                {
                    path: `/api/projects/${encodeURIComponent(projectId)}/channel-sets`,
                    service: options.channelSets,
                },
                {
                    path: `/api/projects/${encodeURIComponent(projectId)}/image-designs`,
                    service: options.imageDesigns,
                },
                {
                    path: `/api/projects/${encodeURIComponent(projectId)}/links-page`,
                    service: options.linksPage,
                },
                {
                    path: `/api/projects/${encodeURIComponent(projectId)}/signatures`,
                    service: options.signatures,
                },
            ]
            for (const { path, service } of managedPaths) {
                if (requestPath === path || requestPath.startsWith(`${path}/`)) {
                    return requestContext?.method === 'GET'
                        ? service.canRead(userId, projectId)
                        : service.canManage(userId, projectId)
                }
            }
            if (!isProjectAccessPath(projectId, requestPath)) return false
            const workspaceId = await options.access.getProjectWorkspaceId(projectId)
            return (
                workspaceId !== null &&
                (await options.access.canManageWorkspace(workspaceId, userId))
            )
        },
    })
    const dotRoutes = createDotRoutes(widenAuthenticatedElysia(authenticated), options.dotRoutes)
    const recoveryRoutes = registerRecoveryRoutes(
        widenAuthenticatedElysia(dotRoutes),
        options.access,
        options.recovery
    )
    const backupRoutes = registerBackupRoutes(
        widenAuthenticatedElysia(recoveryRoutes),
        options.access,
        createIdentityConfirmation(options.auth),
        options.backups
    )
    const emailSettingsRoutes = registerEmailSettingsRoutes(
        widenAuthenticatedElysia(backupRoutes),
        options.access,
        options.emailSettings
    )
    const securitySettingsRoutesInner = registerSecuritySettingsRoutes(
        widenAuthenticatedElysia(emailSettingsRoutes),
        options.access,
        options.securitySettings
    )
    const updateSettingsRoutes = registerUpdateSettingsRoutes(
        widenAuthenticatedElysia(securitySettingsRoutesInner),
        options.access,
        options.updateSettings,
        options.updateStatus
    )
    const updateNoticeRoutes = registerUpdateNoticeRoutes(
        widenAuthenticatedElysia(updateSettingsRoutes),
        options.updateNotice
    )
    const oidcSettingsRoutes = registerOidcSettingsRoutes(
        widenAuthenticatedElysia(updateNoticeRoutes),
        options.access,
        options.oidcSettings
    )
    const diagnosticsRoutes = registerDiagnosticsRoutes(
        widenAuthenticatedElysia(oidcSettingsRoutes),
        options.access,
        {
            checks: options.diagnosticsChecks,
            installationProblems: options.installationProblems,
            report: options.diagnosticsReport,
        }
    )
    const assistantSettingsRoutes = registerAssistantSettingsRoutes(
        widenAuthenticatedElysia(diagnosticsRoutes),
        options.access,
        options.assistantSettings,
        options.transcriptionSettings,
        options.webSearch
    )
    const composerAssistSettingsRoutes = registerComposerAssistSettingsRoutes(
        widenAuthenticatedElysia(assistantSettingsRoutes),
        options.access,
        options.composerAssistStore
    )
    const assistantMemoryRoutes = registerAssistantMemoryRoutes(
        widenAuthenticatedElysia(composerAssistSettingsRoutes),
        options.access,
        options.assistantMemory,
        options.guidelines
    )
    const securitySettingsRoutes = registerAssistantUsageRoutes(
        widenAuthenticatedElysia(assistantMemoryRoutes),
        options.access,
        options.assistantUsageStore,
        options.mediaGenerationStore ?? createMediaGenerationStore(options.database),
        options.assistantSettings?.keepEffective
    )
    const assistantSearchRoutes = registerAssistantSearchRoutes(
        widenAuthenticatedElysia(securitySettingsRoutes),
        options.assistantSearch
    )
    const defaultSelection = () => {
        const active = options.assistantSettings?.current()
        if (active === undefined || active.defaultConnectionId === '' || active.defaultModel === '')
            return undefined
        return {
            connectionId: active.defaultConnectionId,
            model: active.defaultModel,
        }
    }
    const sharedModels = async () =>
        Promise.all(
            (options.assistantSettings?.current()?.connections ?? []).map(
                async ({ id, label, provider, models }) => ({
                    id,
                    label,
                    models: await Promise.all(
                        models.map(async model => {
                            const name = (await getCatalogModelInfo(provider, model.id))?.name
                            return {
                                id: model.id,
                                ...(name === undefined || name === model.id ? {} : { name }),
                            }
                        })
                    ),
                })
            )
        )
    const sharedAssistantRoutesInner = registerSharedAssistantRoutes(
        widenAuthenticatedElysia(assistantSearchRoutes),
        {
            labsSettings: options.labsSettings,
            configured: () => options.assistantSettings?.current() !== undefined,
            defaultSelection,
            isSessionActive: async (request, userId) =>
                (await options.auth.api.getSession({ headers: request.headers }))?.user.id ===
                userId,
            ...(options.sharedAssistant === undefined ? {} : options.sharedAssistant),
        }
    )
    const sharedAssistantRoutes = registerSharedAssistantDiscoveryRoutes(
        widenAuthenticatedElysia(sharedAssistantRoutesInner),
        {
            labsSettings: options.labsSettings,
            defaultSelection,
            models: sharedModels,
            ...(options.sharedAssistant === undefined ? {} : options.sharedAssistant),
        }
    )
    const accessRoutes = registerAccessRoutes(
        widenAuthenticatedElysia(sharedAssistantRoutes),
        options.access,
        options.auth,
        options.now,
        options.securitySettings,
        options.labsSettings,
        options.errorReporting,
        options.apiKeyUsage
    )
    const labsRoutes = registerLabsRoutes(widenAuthenticatedElysia(accessRoutes), {
        access: options.access,
        labsSettings: options.labsSettings,
        browserReadiness: options.browserReadiness,
        onWrite(features) {
            if (
                features.some(
                    feature => feature.id === 'shared-assistant-conversations' && feature.enabled
                )
            )
                options.sharedAssistant?.wake?.()
        },
        ...(options.browserAccessSettings === undefined
            ? {}
            : { browserAccessSettings: options.browserAccessSettings }),
    })
    const errorReportingRoutes = registerErrorReportingRoutes(
        widenAuthenticatedElysia(labsRoutes),
        options.access,
        options.errorReporting
    )
    const gifRoutes = registerGifRoutes(widenAuthenticatedElysia(errorReportingRoutes), {
        access: options.access,
        ...(options.gifSettings === undefined ? {} : { settings: options.gifSettings }),
        client:
            options.gifClient ??
            ((provider, apiKey) =>
                provider === 'giphy' ? createGiphyClient(apiKey) : createKlipyClient(apiKey)),
    })
    const channelGifRoutes = registerChannelGifRoutes(widenAuthenticatedElysia(gifRoutes), {
        access: options.access,
        ...(options.channelGifSettings === undefined
            ? {}
            : { settings: options.channelGifSettings }),
        listChannels: async (projectId, subjectId) =>
            await options.manualStore.listChannels(projectId, subjectId),
    })
    const usageTelemetryRoutes = registerUsageTelemetryRoutes(
        widenAuthenticatedElysia(channelGifRoutes),
        {
            access: options.access,
            ...(options.usageTelemetry === undefined
                ? {}
                : { usageTelemetry: options.usageTelemetry }),
        }
    )
    const userApiKeyRoutes = registerUserApiKeyRoutes(
        widenAuthenticatedElysia(usageTelemetryRoutes),
        options.auth,
        options.access,
        options.now,
        options.apiKeyUsage
    )
    const agentOnboardingRoutes = registerAgentOnboardingRoutes(
        widenAuthenticatedElysia(userApiKeyRoutes),
        options.agentOnboarding ?? createAgentOnboardingStore(options.database),
        options.now
    )
    const oauthConsentRoutes = registerOAuthConsentRoutes(
        widenAuthenticatedElysia(agentOnboardingRoutes),
        {
            store: options.oauth ?? createOAuthStore(options.database),
            access: options.access,
            now: options.now,
            ...(options.oauthIssuer === undefined ? {} : { issuer: options.oauthIssuer }),
            ...(options.oauthCookieSecret === undefined
                ? {}
                : { cookieSecret: options.oauthCookieSecret }),
            ...(options.oauthClientMetadata === undefined
                ? {}
                : { clientMetadata: options.oauthClientMetadata }),
        }
    )
    // Registered clients are an operator action, so they sit beside the consent
    // API and inherit its session-only authentication.
    const oauthClientRoutes = registerOAuthClientRoutes(
        widenAuthenticatedElysia(oauthConsentRoutes),
        {
            store: options.oauth ?? createOAuthStore(options.database),
            access: options.access,
            now: options.now,
        }
    )
    const workspaceRoutes = registerWorkspaceRoutes(
        widenAuthenticatedElysia(oauthClientRoutes),
        options.auth,
        options.access,
        options.resourceLifecycle,
        options.assistantMemory?.prune
    )
    const workspaceChannelRoutes = registerWorkspaceChannelRoutes(
        widenAuthenticatedElysia(workspaceRoutes),
        options.manualStore,
        options.access,
        options.onWorkScheduled
    )
    const connectionHealthRoutes = registerConnectionHealthRoutes(
        widenAuthenticatedElysia(workspaceChannelRoutes),
        {
            access: options.access,
            database: options.database,
            now: options.now,
        }
    )
    const providerSetupRoutes = registerProviderSetupRoutes(
        widenAuthenticatedElysia(connectionHealthRoutes),
        options.publisher,
        options.access
    )
    const providerApplicationRoutes = registerProviderApplicationRoutes(
        widenAuthenticatedElysia(providerSetupRoutes),
        options.publisher,
        options.access
    )
    const channelProfilePresetRoutes = registerChannelProfilePresetRoutes(
        widenAuthenticatedElysia(providerApplicationRoutes),
        options.publisher
    )
    const resourceLifecycleRoutes = registerResourceLifecycleRoutes(
        widenAuthenticatedElysia(channelProfilePresetRoutes),
        options.access,
        options.resourceLifecycle
    )
    const projectRoutes = registerProjectRoutes(
        widenAuthenticatedElysia(resourceLifecycleRoutes),
        options.manualStore,
        options.access,
        options.resourceLifecycle,
        options.clients
    )
    const projectOverviewRoutes = registerProjectOverviewRoutes(
        widenAuthenticatedElysia(projectRoutes),
        options.manualStore,
        options.access,
        options.resourceLifecycle,
        options.projectOverviews ?? createProjectOverviewStore(options.database),
        options.now
    )
    const onboardingChecklistRoutes = registerOnboardingChecklistRoutes(
        widenAuthenticatedElysia(projectOverviewRoutes),
        options.manualStore,
        options.access,
        options.resourceLifecycle,
        options.onboardingChecklist ?? createOnboardingChecklistStore(options.database),
        options.now
    )
    const automationStore =
        options.automations?.store ??
        createAgenticAutomationStore(options.database, { now: options.now })
    const automationRunNow =
        options.automations?.runNow ??
        createAutomationRunner({
            store: automationStore,
            usage: options.assistantUsageStore ?? createAssistantUsageStore(options.database),
            access: options.access,
            executor: createUnavailableAutomationExecutor(),
            ...(options.now === undefined ? {} : { now: options.now }),
        }).runNow
    const projectGuidelineRoutes = registerProjectGuidelineRoutes(
        widenAuthenticatedElysia(onboardingChecklistRoutes),
        options.guidelines,
        options.access,
        async (userId, id) =>
            options.sharedAssistant !== undefined &&
            (await options.labsSettings.isEnabled('shared-assistant-conversations')) &&
            (await options.sharedAssistant.conversations.read({ userId }, id)) !== null
    )
    const voiceRoutes = registerVoiceRoutes(
        widenAuthenticatedElysia(projectGuidelineRoutes),
        options.voice,
        { dispatch: options.dispatch, ...(options.now === undefined ? {} : { now: options.now }) }
    )
    const methodRoutes = registerMethodRoutes(
        widenAuthenticatedElysia(voiceRoutes),
        options.methods,
        {
            dispatch: options.dispatch,
            language: options.personLanguage,
            ...(options.now === undefined ? {} : { now: options.now }),
        }
    )
    const automationRoutes = registerAutomationRoutes(widenAuthenticatedElysia(methodRoutes), {
        store: automationStore,
        access: options.access,
        runNow: automationRunNow,
        ...(options.now === undefined ? {} : { now: options.now }),
        listChannelIds: async (projectId, userId) =>
            (await options.manualStore.listChannels(projectId, userId))?.map(
                channel => channel.id
            ) ?? null,
    })
    const projectChannelSetRoutes = registerProjectChannelSetRoutes(
        widenAuthenticatedElysia(automationRoutes),
        options.channelSets
    )
    const projectSignatureRoutes = registerProjectSignatureRoutes(
        widenAuthenticatedElysia(projectChannelSetRoutes),
        options.signatures
    )
    const imageDesignRoutes = registerImageDesignRoutes(
        widenAuthenticatedElysia(projectSignatureRoutes),
        options.imageDesigns
    )
    const linksPageRoutes = registerLinksPageRoutes(
        widenAuthenticatedElysia(imageDesignRoutes),
        options.linksPage,
        options.reviewLinkOrigin === undefined ? {} : { publicOrigin: options.reviewLinkOrigin }
    )
    const pastPostsRoutes = registerPastPostsRoutes(
        widenAuthenticatedElysia(linksPageRoutes),
        options.pastPosts
    )
    const lentTabRoutes = registerLentTabRoutes(
        widenAuthenticatedElysia(pastPostsRoutes),
        options.lentTabs
    )
    const extensionRoutes = registerExtensionRoutes(
        widenAuthenticatedElysia(lentTabRoutes),
        options.extension
    )
    const searchRoutes = registerSearchRoutes(
        widenAuthenticatedElysia(extensionRoutes),
        options.manualStore,
        options.access,
        options.auth,
        options.resourceLifecycle
    )
    const projectMemberRoutes = registerProjectMemberRoutes(
        widenAuthenticatedElysia(searchRoutes),
        options.auth,
        options.access
    )
    const projectAccessGrantRoutes = registerProjectAccessGrantRoutes(
        widenAuthenticatedElysia(projectMemberRoutes),
        options.access
    )
    const taxonomyRoutes = registerTaxonomyRoutes(
        widenAuthenticatedElysia(projectAccessGrantRoutes),
        options.taxonomy,
        options.access
    )
    const clientRoutes = registerClientRoutes(
        widenAuthenticatedElysia(taxonomyRoutes),
        options.clients,
        options.access
    )
    const shareLinkRoutes = registerProjectShareLinkRoutes(
        widenAuthenticatedElysia(clientRoutes),
        options.manualStore,
        options.access,
        {
            ...(options.reviewLinkOrigin === undefined
                ? {}
                : { publicOrigin: options.reviewLinkOrigin }),
            ...(options.now === undefined ? {} : { now: options.now }),
        }
    )
    const marketingRoutes = registerMarketingRoutes(
        widenAuthenticatedElysia(shareLinkRoutes),
        options.manualStore,
        options.access
    )
    const channelRoutes = registerChannelRoutes(
        widenAuthenticatedElysia(marketingRoutes),
        options.manualStore,
        options.access,
        options.onWorkScheduled,
        createAssistantDueStore(options.database),
        options.labsSettings
    )
    const projectBrowserRoutes = registerProjectBrowserRoutes(
        widenAuthenticatedElysia(channelRoutes),
        {
            browserAccess: options.browserAccess,
            queue: options.browserQueue,
            labsSettings: options.labsSettings,
            sessions: options.browserSessions,
            purger: options.browserPurger,
            tabs: options.browserTabs,
            conversations: createAssistantConversationStore(options.database),
            ...(options.browserTabActivated === undefined
                ? {}
                : { onTabActivated: options.browserTabActivated }),
            ...(options.browserCommand === undefined ? {} : { runCommand: options.browserCommand }),
            ...(options.browserStartSession === undefined
                ? {}
                : { startSession: options.browserStartSession }),
        }
    )
    const channelProfileRoutes = registerChannelProfileRoutes(
        widenAuthenticatedElysia(projectBrowserRoutes),
        options.manualStore,
        options.access
    )
    const publisherRoutes = registerPublisherRoutes(
        widenAuthenticatedElysia(channelProfileRoutes),
        options.publisher,
        {
            ...options,
            channels: options.manualStore,
        }
    )
    const channelConnectionLinkRoutes = registerChannelConnectionLinkRoutes(
        widenAuthenticatedElysia(publisherRoutes),
        {
            links: options.connectionLinks,
            manualStore: options.manualStore,
            access: options.access,
            connectionState: async (projectId, channelId, userId) =>
                (
                    await options.publisher?.publisherStore.getPublisherConnection(
                        projectId,
                        channelId,
                        userId
                    )
                )?.state ?? null,
            ...(options.now === undefined ? {} : { now: options.now }),
        }
    )
    const postRoutesInner = registerPostRoutes(
        widenAuthenticatedElysia(channelConnectionLinkRoutes),
        options.manualStore,
        options.access,
        {
            now: options.now,
            quotes: createQuoteValidation(options.manualStore, options.publisher),
            onWorkScheduled: options.onWorkScheduled,
            projectChanges: options.projectChanges,
            firstComments: options.publicationFirstComments,
            mediaUrlImporter: options.mediaUrlImporter,
            taxonomy: options.taxonomy,
        }
    )
    const postPendingQuoteRoutes = registerPostPendingQuoteRoutes(
        widenAuthenticatedElysia(postRoutesInner),
        {
            database: options.database,
            manualStore: options.manualStore,
            access: options.access,
            now: options.now,
        }
    )
    const postTrashRoutes = registerPostTrashRoutes(
        widenAuthenticatedElysia(postPendingQuoteRoutes),
        options.manualStore,
        options.access,
        options.trashSettings,
        { onWorkScheduled: options.onWorkScheduled }
    )
    const postCommentRoutes = registerPostCommentRoutes(
        widenAuthenticatedElysia(postTrashRoutes),
        options.manualStore,
        options.access
    )
    const postRoutes = registerPostIdeaRoutes(
        widenAuthenticatedElysia(postCommentRoutes),
        options.manualStore,
        options.access
    )
    const publicationRoutesInner = registerPublicationRoutes(
        widenAuthenticatedElysia(postRoutes),
        options.manualStore,
        options.access,
        {
            quotes: createQuoteValidation(options.manualStore, options.publisher),
            onWorkScheduled: options.onWorkScheduled,
            projectChanges: options.projectChanges,
            firstComments: options.publicationFirstComments,
        }
    )
    const publicationRemoteRemovalRoutes = registerPublicationRemoteRemovalRoutes(
        widenAuthenticatedElysia(publicationRoutesInner),
        {
            remoteRemoval: options.publicationRemoteRemoval,
            access: options.access,
        }
    )
    const publicationRoutes = registerPublicationReviewLinkRoutes(
        widenAuthenticatedElysia(publicationRemoteRemovalRoutes),
        options.manualStore,
        options.access,
        options.reviewLinkOrigin === undefined ? {} : { publicOrigin: options.reviewLinkOrigin }
    )
    const editRoutes = registerPublicationRemoteEditRoutes(
        widenAuthenticatedElysia(publicationRoutes),
        options.publicationRemoteEdit,
        options.access
    )
    const pinRoutes = registerPublicationRemotePinRoutes(
        widenAuthenticatedElysia(editRoutes),
        options.publicationRemotePin,
        options.access
    )
    const engagementRoutes = registerPublicationRemoteEngagementRoutes(
        widenAuthenticatedElysia(pinRoutes),
        options.publicationRemoteEngagement,
        options.access
    )
    const platformReviewRoutes = registerPublicationPlatformReviewRoutes(
        widenAuthenticatedElysia(engagementRoutes),
        options.database,
        options.access,
        options.manualStore,
        options.publicationRemotePin
    )
    const mediaRoutes = registerMediaRoutes(
        widenAuthenticatedElysia(platformReviewRoutes),
        options.media,
        options.access,
        {
            urlImporter: options.mediaUrlImporter,
            driveImporter: options.mediaDriveImporter,
            ...(options.demoMediaQuota === undefined
                ? {}
                : { demoMediaQuota: options.demoMediaQuota }),
        }
    )
    const identityImageRoutes = registerIdentityImageRoutes(widenAuthenticatedElysia(mediaRoutes), {
        identityImages: options.identityImages,
        resolver: options.identityImageResolver,
        manualStore: options.manualStore,
        access: options.access,
    })
    const notificationRoutes = registerNotificationRoutes(
        widenAuthenticatedElysia(identityImageRoutes),
        options.notifications,
        options.emailAlerts,
        options.personalNotifications,
        options.userChanges?.publishInboxChanged
    )
    const analyticsRoutes = registerAnalyticsRoutes(
        widenAuthenticatedElysia(notificationRoutes),
        options.analytics,
        options.manualStore,
        options.access
    )
    const bestTimeRoutes = registerBestTimeRoutes(
        widenAuthenticatedElysia(analyticsRoutes),
        options.bestTime ?? createBestTimeStore(options.database)
    )
    const analyticsInsights =
        options.analyticsInsights ?? createAnalyticsInsightsStore(options.database)
    const analyticsSettings =
        options.analyticsSettings ?? createAnalyticsSettingsStore(options.database)
    const analyticsServices = createProviderAnalyticsServices(options)
    const insightRoutes = registerAnalyticsInsightRoutes(widenAuthenticatedElysia(bestTimeRoutes), {
        insights: analyticsInsights,
        settings: analyticsSettings,
        bestTime: options.bestTime ?? createBestTimeStore(options.database),
        access: options.access,
        manualStore: options.manualStore,
        now: options.now,
    })
    const feedStore = options.feedStore ?? createFeedStore(options.database)
    const feedRoutes = registerFeedRoutes(widenAuthenticatedElysia(insightRoutes), {
        store: feedStore,
        access: options.access,
        ...(options.demoMode === true ? { demoMode: true } : {}),
        now: options.now,
        ...(options.feedResolveHostname === undefined
            ? {}
            : { resolveHostname: options.feedResolveHostname }),
    })
    const sourceStore = options.sourceStore ?? createProjectSourceStore(options.database)
    const serviceRoutes = registerServiceRoutes(widenAuthenticatedElysia(feedRoutes), {
        access: options.access,
        sources: sourceStore,
        github: options.github,
        drive: options.drive,
        driveImporter: options.mediaDriveImporter,
        slack: options.slack,
        notion: options.notion,
        changed: options.onSourceChanged,
        now: options.now ?? Date.now,
        demo: options.demoMode === true,
    })
    const sourceRoutes = registerSourceRoutes(widenAuthenticatedElysia(serviceRoutes), {
        store: sourceStore,
        access: options.access,
        mediaAssets: options.media,
        ...(options.drive === undefined ? {} : { drive: options.drive }),
        ...(options.demoMode === true ? { demoMode: true } : {}),
        ...(options.sourceOwnOrigins === undefined ? {} : { ownOrigins: options.sourceOwnOrigins }),
        ...(options.sourceResolveHostname === undefined
            ? {}
            : { resolveHostname: options.sourceResolveHostname }),
        ...(options.onSourceChanged === undefined ? {} : { onChanged: options.onSourceChanged }),
        now: options.now,
    })
    const projectArchives = options.projectArchives ?? createProjectArchiveStore(options.database)
    // A minimal test app has no object store; the routes still describe the
    // surface, and asking for an archive there fails with a clear error instead
    // of pretending the installation can store one.
    const exportMedia: MediaStore =
        options.mediaStore ??
        ({
            storeId: 'unavailable',
            maxObjectBytes: 0,
            async put() {
                throw new Error('This installation has no media store to write an archive to')
            },
            async stat() {
                return null
            },
            async open() {
                return null
            },
            async delete() {
                return
            },
        } satisfies MediaStore)
    const exportRoutes = registerExportRoutes(widenAuthenticatedElysia(sourceRoutes), {
        store: projectArchives,
        access: options.access,
        media: exportMedia,
        manualStore: options.manualStore,
        database: options.database,
        now: options.now,
    })
    const providerAnalyticsRoutes = registerProjectProviderAnalytics(
        widenAuthenticatedElysia(exportRoutes),
        options,
        analyticsServices
    )
    const commentRoutes = registerPublicationCommentsRoutes(
        widenAuthenticatedElysia(providerAnalyticsRoutes),
        {
            store: options.publicationComments,
            manual: options.manualStore,
            access: options.access,
            publisher: options.publisher,
            database: options.database,
            readers: createProjectCommentsReaders(options),
            now: options.now,
            ...(options.automations?.triggerEvent === undefined
                ? {}
                : {
                      onCommentReceived: event => {
                          // Fire-and-forget: a comment refresh must never wait
                          // for an agent run to finish.
                          void options.automations!.triggerEvent!({
                              projectId: event.projectId,
                              eventKind: 'comment_received',
                              eventId: `${event.publicationId}:${event.commentId}`,
                              summary: `New comment on publication ${event.publicationId}.`,
                              payload: {
                                  publicationId: event.publicationId,
                                  commentId: event.commentId,
                                  author: event.authorHandle ?? '',
                                  text: event.text,
                                  url: event.externalUrl ?? '',
                              },
                          }).catch(() => undefined)
                      },
                  }),
        }
    )
    const replyRoutes = registerPublicationRepliesRoutes(widenAuthenticatedElysia(commentRoutes), {
        replies: options.publicationReplies,
        access: options.access,
        onWorkScheduled: options.onWorkScheduled,
    })
    const inboxRoutes = registerProjectInboxRoutes(widenAuthenticatedElysia(replyRoutes), {
        replies: options.publicationReplies,
        database: options.database,
    })
    const inboxAssistService =
        options.assistantSettings === undefined
            ? undefined
            : createInboxAssistService({
                  settings: options.assistantSettings,
                  store:
                      options.composerAssistStore ?? createAssistantComposerStore(options.database),
                  ...(options.assistantUsageStore === undefined
                      ? {}
                      : { usage: options.assistantUsageStore }),
                  access: options.access,
                  loadComment: createDbInboxCommentLoader(options.database),
                  ...(options.inboxAssistComplete === undefined
                      ? {}
                      : { complete: options.inboxAssistComplete }),
              })
    const inboxAssistRoutes = registerProjectInboxAssistRoutes(
        widenAuthenticatedElysia(inboxRoutes),
        inboxAssistService === undefined ? {} : { service: inboxAssistService }
    )
    const firstCommentRoutes = registerPublicationFirstCommentRoutes(
        widenAuthenticatedElysia(inboxAssistRoutes),
        {
            firstComments: options.publicationFirstComments,
            access: options.access,
            onWorkScheduled: options.onWorkScheduled,
        }
    )
    const auditRoutes = registerAuditEventRoutes(
        widenAuthenticatedElysia(firstCommentRoutes),
        options.manualStore
    )
    const webhookRoutes = registerWebhookRoutes(widenAuthenticatedElysia(auditRoutes), {
        webhooks: options.webhooks,
        access: options.access,
        ...(options.demoMode === true ? { demoMode: true } : {}),
        privateDestinations: options.webhookPrivateDestinations,
        resolveHostname: options.webhookResolveHostname,
        sender: options.webhookSender,
        studioOrigin: options.webhookStudioOrigin,
        now: options.now,
    })
    const routes = registerRealtimeRoutes(
        widenAuthenticatedElysia(webhookRoutes),
        options.eventJournal,
        options.notifications,
        options.access,
        options.auth,
        options.projectChanges,
        options.userChanges
    )
    // Leader-only work, started by the server under leadership (see apps/api/src/index.ts).
    const connectionHealthStore = createConnectionHealthStore(options.database, {
        now: options.now,
    })
    const connectionHealth: ConnectionHealthRuntime = createConnectionHealthRuntime({
        store: connectionHealthStore,
        policyOf: providerConnectionHealthPolicy,
        maintainer: createConnectionMaintainer(options.publisher),
        notifier: createConnectionAttentionNotifier({
            journal: options.eventJournal,
            store: connectionHealthStore,
            systemActor: createWorkflowStore(options.database).ensureSystemActor,
        }),
        now: options.now,
        onError: (_error, { provider }) => {
            options.logger?.warn({ provider }, 'Connection health check or notification failed')
        },
    })
    const analyticsCollection: AnalyticsCollectionRuntime = createAnalyticsCollectionRuntime({
        settings: analyticsSettings,
        insights: analyticsInsights,
        collector: createProviderAnalyticsCollector(analyticsServices, { now: options.now }),
        now: options.now,
    })
    options.onAnalyticsCollection?.(analyticsCollection)
    options.onConnectionHealth?.(connectionHealth)
    return Object.assign(
        preserveAuthenticatedRoutes<
            (typeof recoveryRoutes)['~Routes'] &
                (typeof backupRoutes)['~Routes'] &
                (typeof emailSettingsRoutes)['~Routes'] &
                (typeof securitySettingsRoutesInner)['~Routes'] &
                (typeof updateSettingsRoutes)['~Routes'] &
                (typeof updateNoticeRoutes)['~Routes'] &
                (typeof oidcSettingsRoutes)['~Routes'] &
                (typeof diagnosticsRoutes)['~Routes'] &
                (typeof assistantSettingsRoutes)['~Routes'] &
                (typeof composerAssistSettingsRoutes)['~Routes'] &
                (typeof assistantMemoryRoutes)['~Routes'] &
                (typeof securitySettingsRoutes)['~Routes'] &
                (typeof assistantSearchRoutes)['~Routes'] &
                (typeof sharedAssistantRoutesInner)['~Routes'] &
                (typeof sharedAssistantRoutes)['~Routes'] &
                (typeof accessRoutes)['~Routes'] &
                (typeof labsRoutes)['~Routes'] &
                (typeof errorReportingRoutes)['~Routes'] &
                (typeof gifRoutes)['~Routes'] &
                (typeof channelGifRoutes)['~Routes'] &
                (typeof usageTelemetryRoutes)['~Routes'] &
                (typeof userApiKeyRoutes)['~Routes'] &
                (typeof agentOnboardingRoutes)['~Routes'] &
                (typeof oauthConsentRoutes)['~Routes'] &
                (typeof oauthClientRoutes)['~Routes'] &
                (typeof workspaceRoutes)['~Routes'] &
                (typeof workspaceChannelRoutes)['~Routes'] &
                (typeof connectionHealthRoutes)['~Routes'] &
                (typeof providerSetupRoutes)['~Routes'] &
                (typeof providerApplicationRoutes)['~Routes'] &
                (typeof channelProfilePresetRoutes)['~Routes'] &
                (typeof resourceLifecycleRoutes)['~Routes'] &
                (typeof projectRoutes)['~Routes'] &
                (typeof projectOverviewRoutes)['~Routes'] &
                (typeof onboardingChecklistRoutes)['~Routes'] &
                (typeof projectGuidelineRoutes)['~Routes'] &
                (typeof voiceRoutes)['~Routes'] &
                (typeof dotRoutes)['~Routes'] &
                (typeof methodRoutes)['~Routes'] &
                (typeof automationRoutes)['~Routes'] &
                (typeof projectChannelSetRoutes)['~Routes'] &
                (typeof projectSignatureRoutes)['~Routes'] &
                (typeof imageDesignRoutes)['~Routes'] &
                (typeof linksPageRoutes)['~Routes'] &
                (typeof pastPostsRoutes)['~Routes'] &
                (typeof lentTabRoutes)['~Routes'] &
                (typeof searchRoutes)['~Routes'] &
                (typeof projectMemberRoutes)['~Routes'] &
                (typeof projectAccessGrantRoutes)['~Routes'] &
                (typeof taxonomyRoutes)['~Routes'] &
                (typeof clientRoutes)['~Routes'] &
                (typeof shareLinkRoutes)['~Routes'] &
                (typeof marketingRoutes)['~Routes'] &
                (typeof channelRoutes)['~Routes'] &
                (typeof projectBrowserRoutes)['~Routes'] &
                (typeof channelProfileRoutes)['~Routes'] &
                (typeof publisherRoutes)['~Routes'] &
                (typeof channelConnectionLinkRoutes)['~Routes'] &
                (typeof postRoutesInner)['~Routes'] &
                (typeof postPendingQuoteRoutes)['~Routes'] &
                (typeof postTrashRoutes)['~Routes'] &
                (typeof postCommentRoutes)['~Routes'] &
                (typeof postRoutes)['~Routes'] &
                (typeof publicationRoutesInner)['~Routes'] &
                (typeof publicationRemoteRemovalRoutes)['~Routes'] &
                (typeof publicationRoutes)['~Routes'] &
                (typeof editRoutes)['~Routes'] &
                (typeof pinRoutes)['~Routes'] &
                (typeof engagementRoutes)['~Routes'] &
                (typeof platformReviewRoutes)['~Routes'] &
                (typeof mediaRoutes)['~Routes'] &
                (typeof identityImageRoutes)['~Routes'] &
                (typeof notificationRoutes)['~Routes'] &
                (typeof analyticsRoutes)['~Routes'] &
                (typeof bestTimeRoutes)['~Routes'] &
                (typeof insightRoutes)['~Routes'] &
                (typeof feedRoutes)['~Routes'] &
                (typeof serviceRoutes)['~Routes'] &
                (typeof sourceRoutes)['~Routes'] &
                (typeof exportRoutes)['~Routes'] &
                (typeof providerAnalyticsRoutes)['~Routes'] &
                (typeof commentRoutes)['~Routes'] &
                (typeof replyRoutes)['~Routes'] &
                (typeof inboxRoutes)['~Routes'] &
                (typeof inboxAssistRoutes)['~Routes'] &
                (typeof firstCommentRoutes)['~Routes'] &
                (typeof auditRoutes)['~Routes'] &
                (typeof webhookRoutes)['~Routes'] &
                (typeof routes)['~Routes']
        >(routes),
        { analyticsCollection, connectionHealth }
    )
}
