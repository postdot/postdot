import { openapi } from '@elysia/openapi'
import type { Logger as OtelLogger } from '@opentelemetry/api'
import type { PostdotAuth } from '@postdot/auth'
import {
    blueskyChannelProfileValidationAdapter,
    type BlueskyFetcher,
    type BlueskyThreadReader,
} from '@postdot/bluesky'
import { ChannelProfileCompiler, type GifProvider } from '@postdot/core'
import {
    createCustomHttpTransport,
    type CustomHttpEgressOptions,
    type CustomHttpFetcher,
    type PrivateDestinationRule,
} from '@postdot/custom-http'
import type { DailydevCommentsReader } from '@postdot/dailydev'
import { dailydevChannelProfileValidationAdapter, type DailydevFetcher } from '@postdot/dailydev'
import {
    createAgenticAutomationStore,
    createAssistantConversationStore,
    createAssistantDueStore,
    createAssistantPermissionStore,
    createProjectBrowserAccessStore,
    type ProjectBrowserAccessStore,
    createAssistantSearchStore,
    createDotStore,
    dotOfBrowserSession,
    type AssistantSearchStore,
    createAssistantComposerStore,
    type AssistantComposerStore,
    createAssistantUsageStore,
    type AssistantUsageStore,
    createMediaGenerationStore,
    createAssistantMemoryStore,
    createProjectGuidelineStore,
    createProjectSourceStore,
    createProjectChannelSetStore,
    createImageDesignStore,
    createLinksPageStore,
    createPastPostsStore,
    createProjectSignatureStore,
    createResourceLifecycleStore,
    createSharedAssistantApprovalStore,
    createSharedAssistantConversationStore,
    createSharedAssistantMentionStore,
    createSharedAssistantSearchStore,
    createSharedAssistantTurnStore,
    createChannelConnectionLinkStore,
} from '@postdot/db'
import type {
    AssistantPeopleStore,
    InstallationUsageTelemetryStore,
    NotificationEmailStore,
} from '@postdot/db'
import { createPersonalNotificationStore, withRequestAttribution } from '@postdot/db'
import {
    createManualStore,
    createAnalyticsStore,
    createBestTimeStore,
    createEventJournalStore,
    createIdentityImageStore,
    createInstallationErrorReportingStore,
    createInstallationLabsSettingsStore,
    createInstallationProblemsStore,
    createInstallationSecuritySettingsStore,
    createInstallationTrashSettingsStore,
    createInstallationUpdateSettingsStore,
    createUpdateNoticeDismissalsStore,
    createNotificationStore,
    createProviderAnalyticsStore,
    createPublicationCommentStore,
    createAccessStore,
    createAgentOnboardingStore,
    createApiKeyUsageStore,
    createOAuthStore,
    createOnboardingChecklistStore,
    createProjectOverviewStore,
    createClientGroupsStore,
    createTaxonomyStore,
    createWebhookStore,
    type AgentOnboardingStore,
    type ApiKeyUsageStore,
    type OAuthStore,
    type OnboardingChecklistStore,
    type ProjectOverviewStore,
    type DatabaseHandle,
    type IdentityImageStore,
    type InstallationErrorReportingStore,
    type InstallationLabsSettingsStore,
    type InstallationProblemsStore,
    type InstallationSecuritySettingsStore,
    type InstallationTrashSettingsStore,
    type InstallationUpdateSettingsStore,
    type UpdateNoticeDismissalsStore,
    type ManualStoreOptions,
    type MediaAssetStore,
    type NotificationStore,
    type AnalyticsStore,
    type AccessStore,
    type ProviderAnalyticsStore,
    type ClientGroupsStore,
    type TaxonomyStore,
    type UserAvatarStore,
    type WebhookStore,
} from '@postdot/db'
import type { BrowserTabRecord, BrowserTabStore, ProjectBrowserSessionsStore } from '@postdot/db'
import type { ChannelGifSettingsStore } from '@postdot/db'
import type { DesignRenderer } from '@postdot/design-renderer'
import type { DevtoCommentsReader } from '@postdot/devto'
import { devtoChannelProfileValidationAdapter, type DevtoFetcher } from '@postdot/devto'
import type { DiscordFetcher } from '@postdot/discord'
import { discourseChannelProfileValidationAdapter, type DiscourseFetcher } from '@postdot/discourse'
import {
    facebookChannelProfileValidationAdapter,
    type FacebookAnalyticsReader,
    type FacebookCommentsReader,
    type FacebookFetcher,
} from '@postdot/facebook'
import { ghostChannelProfileValidationAdapter, type GhostFetcher } from '@postdot/ghost'
import { hashnodeChannelProfileValidationAdapter, type HashnodeFetcher } from '@postdot/hashnode'
import {
    instagramChannelProfileValidationAdapter,
    type InstagramAnalyticsReader,
    type InstagramCommentsReader,
    type InstagramFetcher,
} from '@postdot/instagram'
import { lemmyChannelProfileValidationAdapter, type LemmyFetcher } from '@postdot/lemmy'
import { linkedinChannelProfileValidationAdapter } from '@postdot/linkedin'
import {
    mastodonChannelProfileValidationAdapter,
    type MastodonThreadReader,
    type MastodonAnalyticsReader,
} from '@postdot/mastodon'
import { matrixChannelProfileValidationAdapter, type MatrixFetcher } from '@postdot/matrix'
import type { MediaStore } from '@postdot/media'
import { mediumChannelProfileValidationAdapter, type MediumFetcher } from '@postdot/medium'
import { micropubChannelProfileValidationAdapter, type MicropubFetcher } from '@postdot/micropub'
import { misskeyChannelProfileValidationAdapter, type MisskeyFetcher } from '@postdot/misskey'
import { nostrChannelProfileValidationAdapter, type NostrPublisherOptions } from '@postdot/nostr'
import { pinterestChannelProfileValidationAdapter, type PinterestFetcher } from '@postdot/pinterest'
import { pixelfedChannelProfileValidationAdapter, type PixelfedFetcher } from '@postdot/pixelfed'
import { redditChannelProfileValidationAdapter, type RedditFetcher } from '@postdot/reddit'
import { slackChannelProfileValidationAdapter, type SlackFetcher } from '@postdot/slack'
import type { TelegramFetcher } from '@postdot/telegram'
import { telegramChannelProfileValidationAdapter } from '@postdot/telegram'
import { threadsChannelProfileValidationAdapter, type ThreadsFetcher } from '@postdot/threads'
import { tiktokChannelProfileValidationAdapter, type TikTokFetcher } from '@postdot/tiktok'
import { wordpressChannelProfileValidationAdapter, type WordPressFetcher } from '@postdot/wordpress'
import { xChannelProfileValidationAdapter } from '@postdot/x'
import { youtubeChannelProfileValidationAdapter } from '@postdot/youtube'
import type { Registry } from '@prometheus-io/client'
import { Elysia, setupTypebox } from 'elysia'
import { createMirror } from 'exact-mirror'
import { Type } from 'typebox'
import * as typeboxCompile from 'typebox/compile'
import * as typeboxSchema from 'typebox/schema'
import * as typeboxSystem from 'typebox/system'
import * as typeboxType from 'typebox/type'
import * as typeboxValue from 'typebox/value'

import type { PostdotLoggingConfig } from './config'
import {
    createPublicInstanceRoutes,
    type PostdotBootstrapController,
} from './modules/access/public-routes'
import type { ApiKeyFirstUse } from './modules/access/user-api-key-authentication'
import { createAccountRoutes } from './modules/account/routes'
import type { AnalyticsCollectionRuntime } from './modules/analytics/collection-runtime'
import { assistantKeyCapabilities } from './modules/assistant/assistant-tools'
import {
    createAutomationRunner,
    createRuntimeAutomationExecutor,
} from './modules/assistant/automation-runtime'
import type { AssistantBrowser } from './modules/assistant/browser'
import type { BrowserArchivePurger } from './modules/assistant/browser-purge'
import {
    createBrowserReadiness,
    type BrowserReadiness,
} from './modules/assistant/browser-readiness'
import { createAssistantBrowserRoutes } from './modules/assistant/browser-routes'
import { createComposerAssistService } from './modules/assistant/composer-assist'
import { createComposerAssistRoutes } from './modules/assistant/composer-assist-routes'
import { createAssistantCredentials } from './modules/assistant/credentials'
import { createAssistantDueAuthorization } from './modules/assistant/due-authorization'
import { createAssistantImageAccess } from './modules/assistant/image-tools'
import type { InboxAssistComplete } from './modules/assistant/inbox-assist'
import { createAssistantLeadership, type AssistantLeadership } from './modules/assistant/leadership'
import { createLentTabs, type LentTabs } from './modules/assistant/lent-tab'
import {
    createAssistantMemoryService,
    type AssistantMemoryService,
} from './modules/assistant/memory'
import { createAssistantPermissionRoutes } from './modules/assistant/permission-routes'
import { createPostActionTransaction } from './modules/assistant/post-action-transaction'
import { createAssistantRelay, type AssistantRelay } from './modules/assistant/relay'
import { createAssistantRoutes } from './modules/assistant/routes'
import { createAssistantRuntime, type AssistantRuntime } from './modules/assistant/runtime'
import type { AssistantSettingsService } from './modules/assistant/settings'
import type { WebSearchAdministration } from './modules/assistant/settings-routes'
import { startSharedAssistantWorker } from './modules/assistant/shared-worker'
import type { TranscriptionSettingsService } from './modules/assistant/transcription'
import { loadAssistantMediaImage } from './modules/assistant/user-content'
import { createAssistantVideoAccess } from './modules/assistant/video-tools'
import type { WebPageFetcher } from './modules/assistant/web-fetch'
import type { WebSearcher, WebSearchSettingsService } from './modules/assistant/web-search'
import { createAssistantWebAccess, createWebUsage } from './modules/assistant/web-tools'
import type { BackupRoutesOptions } from './modules/backups/routes'
import { createConnectPageRoutes } from './modules/connect/routes'
import { createConnectionLinkService } from './modules/connect/service'
import type { DemoService } from './modules/demo/demo-service'
import { createDemoRoutes } from './modules/demo/routes'
import {
    createDiagnosticsChecksService,
    type AssistantDiagnosticsState,
    type DiagnosticsChecksService,
    type DiagnosticsDiskPaths,
} from './modules/diagnostics/checks'
import {
    createDiagnosticsReportService,
    type DiagnosticsReportService,
} from './modules/diagnostics/report'
import { createDotLife, type DotLife } from './modules/dots/life'
import { createDotMemory, type DotMemory } from './modules/dots/memory'
import type { DotReach } from './modules/dots/reach'
import type { DotRoutesOptions } from './modules/dots/routes'
import { createDotWork, type DotComplete, type DotWork } from './modules/dots/work'
import type { EmailSettingsService } from './modules/email/settings'
import { createStudioFrames, studioPersonReader } from './modules/extension/studio-frame'
import type { GifSearchClient } from './modules/gif/routes'
import type { GifSettingsService } from './modules/gif/settings'
import { createHealthRoutes, type HealthRoutesOptions } from './modules/health/routes'
import {
    createIdentityImageResolver,
    type IdentityImageResolver,
} from './modules/identity-images/resolver'
import { isLabsFeatureEnabled } from './modules/labs/gate'
import { createLinksPageRenderer } from './modules/links/render'
import { createLinksPageRoutes } from './modules/links/routes'
import { createMcpRoutes } from './modules/mcp/routes'
import type { DriveMediaImporter } from './modules/media/drive-import'
import type { MediaPublicDelivery } from './modules/media/public-delivery'
import { createPublicMediaRoutes } from './modules/media/public-routes'
import type { MediaUrlImporter } from './modules/media/url-import'
import { createAccountReader } from './modules/methods/account-reader'
import { createMethodService, type MethodService } from './modules/methods/methods'
import { createWriter } from './modules/methods/model'
import { createMetricsRoutes } from './modules/metrics/routes'
import { createAgentTokenAuthenticator } from './modules/oauth/authentication'
import {
    createClientMetadataResolver,
    type ClientMetadataResolver,
} from './modules/oauth/client-metadata-document'
import { createOAuthRoutes } from './modules/oauth/routes'
import {
    createPastPostsService,
    type PastPostsService,
    type PastPostsServiceOptions,
} from './modules/past-posts/service'
import { createProjectModule, type ProjectModuleOptions } from './modules/projects'
import { createProjectBrowserAccessGate } from './modules/projects/browser-access'
import type { ProjectBrowserAccessGate } from './modules/projects/browser-access'
import { createBrowserSessionQueue } from './modules/projects/browser-queue'
import type { BrowserSessionQueue } from './modules/projects/browser-queue'
import {
    createProjectChannelSetService,
    type ProjectChannelSetService,
} from './modules/projects/channel-sets'
import {
    createProjectGuidelineService,
    type ProjectGuidelineService,
} from './modules/projects/guidelines'
import { createImageDesignService, type ImageDesignService } from './modules/projects/image-designs'
import { createLinksPageService, type LinksPageService } from './modules/projects/links-page'
import type { PersonalNotificationRoutesOptions } from './modules/projects/notification-routes'
import {
    createPublicationFirstCommentService,
    type PublicationFirstCommentService,
} from './modules/projects/publication-first-comment-service'
import {
    createPublicationRemoteEditService,
    type PublicationRemoteEditService,
} from './modules/projects/publication-remote-edit-service'
import {
    createPublicationRemotePinService,
    type PublicationRemotePinService,
} from './modules/projects/publication-remote-pin-service'
import {
    createPublicationRemoteRemovalService,
    type PublicationRemoteRemovalService,
} from './modules/projects/publication-remote-removal-service'
import {
    createPublicationRepliesService,
    type PublicationRepliesService,
} from './modules/projects/publication-replies-service'
import type { ProjectRealtimeHub, UserRealtimeHub } from './modules/projects/realtime-runtime'
import {
    createProjectSignatureService,
    type ProjectSignatureService,
} from './modules/projects/signatures'
import type { ConnectionHealthRuntime } from './modules/publishers/connection-health-runtime'
import type { PublisherRuntime } from './modules/publishers/runtime'
import { createReviewPageRoutes } from './modules/review/routes'
import { createSharePageRoutes } from './modules/share/routes'
import type { OidcSettingsService } from './modules/sign-in/oidc-settings'
import type { GitHubService } from './modules/sources/github'
import type { DriveService } from './modules/sources/google-drive'
import type { NotionService } from './modules/sources/notion'
import type { SlackService } from './modules/sources/slack'
import { createSourceHttpClient, type SourceHttpClient } from './modules/sources/source-http'
import { sourceShellCommand } from './modules/sources/source-shell'
import { createUpdateStatusReader, type UpdateStatusReader } from './modules/updates/release-check'
import type { UsagePulseService } from './modules/usage-telemetry/pulse'
import { createVoiceService, type VoiceService } from './modules/voice/voice'
import type { WebhookEventSender } from './modules/webhooks/runtime'
import { createAuthRoutes } from './plugins/auth'
import { createClientIpPolicy } from './plugins/client-ip'
import { createErrorHandler } from './plugins/error-handler'
import { createHttpPolicy } from './plugins/http-policy'
import { createPostdotLogger, createRequestLogger } from './plugins/logger'
import { createResponseCompression } from './plugins/response-compression'
import { createBlueskyMetadataRoutes } from './providers/bluesky/metadata-routes'
import { providerPostEngagement } from './providers/post-engagement-registry'
import { providerPublicAccounts } from './providers/public-account-registry'
import { validateThreadReceipt } from './providers/registry'
import { recoveryBlocksRequest, type RecoveryService } from './recovery'
import { guardRequestBody } from './request-body'
import { readTelemetryStatus, type TelemetryStatusSummary } from './telemetry'
import { createHttpTracingPlugin } from './telemetry-instrumentation'

export interface PostdotAppOptions {
    readonly trustedProxies?: readonly string[]
    readonly auth: PostdotAuth
    readonly database: DatabaseHandle
    readonly publisher: PublisherRuntime
    readonly avatars?: UserAvatarStore
    readonly identityImages?: IdentityImageStore
    readonly identityImageResolver?: IdentityImageResolver
    readonly accountOrigins?: readonly string[]
    /** The agent endpoint (ADR-096); enabled unless a deployment turns it off. */
    readonly mcp?: { readonly enabled: boolean }
    readonly browserService?: { readonly origin: string; readonly token: string }
    /** Project browser sessions (SPEC-022 PR 2); absent in minimal test apps. */
    readonly browserSessions?: ProjectBrowserSessionsStore
    readonly browserPurger?: BrowserArchivePurger
    /** Browser tab records (SPEC-022 PR 3); absent in minimal test apps. */
    readonly browserTabs?: BrowserTabStore
    /** Who may open a project browser (SPEC-022 PR 5); created from the database when absent. */
    readonly browserAccessSettings?: ProjectBrowserAccessStore
    /** Shared browser access gate (SPEC-022 PR 5); created here when absent. */
    readonly browserAccess?: ProjectBrowserAccessGate
    /** Shared browser start queue (SPEC-022 PR 5); created here when absent. */
    readonly browserQueue?: BrowserSessionQueue
    /** Runs a toolbar action on the live page; absent without a browser service. */
    readonly browserCommand?: ProjectModuleOptions['browserCommand']
    /** Starts the session the queue admitted; absent without a browser service. */
    readonly browserStartSession?: ProjectModuleOptions['browserStartSession']
    /** Materializes an activated tab on the one live page; absent without a browser service. */
    readonly browserTabActivated?: (
        projectId: string,
        sessionName: string,
        tab: BrowserTabRecord,
        actorUserId: string
    ) => void | Promise<void>
    /** The Studio assistant (ADR-104). */
    readonly assistant?: {
        readonly settings: AssistantSettingsService
        /** Dictation in the composer (SPEC-019); absent in tests that do not need it. */
        readonly transcription?: TranscriptionSettingsService
        /** Web search and page reading (SPEC-019); absent in tests that do not need it. */
        readonly webSearch?: {
            readonly settings: WebSearchSettingsService
            readonly searcher: WebSearcher
            readonly pages: WebPageFetcher
        }
        readonly people: AssistantPeopleStore
        readonly directory: string
        readonly browser?: AssistantBrowser
        /** The API's public origin, for in-process tool requests. */
        readonly origin: string
        /**
         * This process's identity in due run leases, shared with the scheduler that
         * drives them so only the lease holder resumes a scheduled run.
         */
        readonly instanceId?: string
        /** Allows embeddings that expose settings only. */
        readonly conversations?: boolean
        readonly cluster?: {
            readonly authSecret: string
            readonly isLeader: () => boolean
            readonly publishAddress: () => Promise<boolean>
            readonly findAddress: (signal: AbortSignal) => Promise<string | null>
            readonly onLeadership: (leadership: AssistantLeadership) => void
        }
        readonly onRuntime?: (runtime: AssistantRuntime) => void
        /** The dots (ADR-118): how they reach the person, and what the server drives them with. */
        readonly dots?: {
            readonly reach?: DotReach['reach']
            /** Where a message to a person would ring. */
            readonly rings?: DotReach['rings']
            readonly language?: (userId: string) => Promise<string | null>
            /** Replaces the small questions to the model in tests. */
            readonly complete?: DotComplete
            readonly now?: () => number
            readonly onReady?: (dots: {
                readonly life: DotLife
                readonly work: DotWork
                readonly memory: DotMemory
            }) => void
        }
        readonly onError?: (error: unknown) => void
    }
    readonly media?: MediaAssetStore
    readonly mediaUrlImporter?: MediaUrlImporter
    readonly mediaDriveImporter?: DriveMediaImporter
    /** What brings past posts (SPEC-030): its pictures, its networks, and how to wake it. */
    readonly pastPosts?: Partial<
        Pick<PastPostsServiceOptions, 'enabled' | 'pictures' | 'readers' | 'wake'>
    >
    /**
     * Official demo mode (Track B): present only when the deployment enables
     * `POSTDOT_DEMO_MODE`. Mounts the demo session routes and the
     * per-workspace media quota; absent everywhere else.
     */
    readonly demo?: {
        readonly service: DemoService
    }
    readonly mediaPublicDelivery?: MediaPublicDelivery
    readonly manualStore?: ManualStoreOptions
    readonly logging?: PostdotLoggingConfig
    /** OpenTelemetry export (OPS-706): request spans and, when a logs endpoint is set, logs. */
    readonly telemetry?: {
        readonly tracing: boolean
        readonly logger?: OtelLogger
        /** Shown in Diagnostics; defaults to reading the OTEL_* variables. */
        readonly status?: TelemetryStatusSummary
    }
    readonly metrics?: {
        readonly registry: Registry
        readonly bearerToken: string
    }
    readonly onWorkScheduled?: () => void
    /** Bootstrap guard controlling open vs token-gated initial instance claim. */
    readonly bootstrap?: PostdotBootstrapController
    /** Test-only escape hatch for independent browser fixtures. */
    readonly allowAdditionalSignups?: boolean | 'members'
    readonly discordFetcher?: DiscordFetcher
    readonly telegramFetcher?: TelegramFetcher
    readonly dailydevFetcher?: DailydevFetcher
    readonly devtoFetcher?: DevtoFetcher
    readonly tiktokFetcher?: TikTokFetcher
    readonly ghostFetcher?: GhostFetcher
    readonly hashnodeFetcher?: HashnodeFetcher
    readonly misskeyFetcher?: MisskeyFetcher
    /** Outbound reads the composer makes through a channel's own connection. */
    readonly composerFetcher?: CustomHttpFetcher
    readonly redditFetcher?: RedditFetcher
    readonly mediumFetcher?: MediumFetcher
    readonly slackFetcher?: SlackFetcher
    readonly matrixFetcher?: MatrixFetcher
    readonly discourseFetcher?: DiscourseFetcher
    readonly pixelfedFetcher?: PixelfedFetcher
    readonly lemmyFetcher?: LemmyFetcher
    readonly nostrPublisherOptions?: NostrPublisherOptions
    readonly threadsFetcher?: ThreadsFetcher
    readonly pinterestFetcher?: PinterestFetcher

    readonly micropubFetcher?: MicropubFetcher
    readonly wordpressFetcher?: WordPressFetcher
    readonly runtime?: HealthRoutesOptions['runtime']
    /** The shared Postdot instance access store. */
    readonly access?: AccessStore
    readonly securitySettings?: InstallationSecuritySettingsStore
    /** How long deleted posts stay in the trash; seeded from the environment at startup. */
    readonly trashSettings?: InstallationTrashSettingsStore
    /** Experimental Labs switches; environment variables only seed initial values. */
    readonly errorReporting?: InstallationErrorReportingStore
    readonly labsSettings?: InstallationLabsSettingsStore
    /** The GIF picker's key and switch; absent in minimal test apps, which serve no GIF routes. */
    readonly gifSettings?: GifSettingsService
    /** Composer writing help storage; created from the database when absent. */
    readonly composerAssistStore?: AssistantComposerStore
    /** Assistant token ledger and budget caps; created from the database when absent. */
    readonly assistantUsageStore?: AssistantUsageStore
    /** Agentic automations (issue 573 step 2); store and runner are built here when absent. */
    readonly automations?: ProjectModuleOptions['automations']
    readonly channelGifSettings?: ChannelGifSettingsStore
    /** Replaces the provider client in tests, so no request leaves the machine. */
    readonly gifClient?: (provider: GifProvider, apiKey: string) => GifSearchClient
    /** Replaces the inbox assist model call in tests, so no request leaves the machine. */
    readonly inboxAssistComplete?: InboxAssistComplete
    /** Whether this server asks GitHub for a newer release; seeded from the environment. */
    readonly updateSettings?: InstallationUpdateSettingsStore
    /** The newest release this server checked for; built from `updateSettings` when absent. */
    readonly updateStatus?: UpdateStatusReader
    /** Telemetry settings and sender (SPEC-024); built by the server entrypoint. */
    readonly usageTelemetry?: {
        readonly settings: InstallationUsageTelemetryStore
        readonly service: UsagePulseService
        readonly doNotTrack: boolean
    }
    /** Releases each person dismissed from the update notice. */
    readonly updateNotice?: UpdateNoticeDismissalsStore
    readonly installationProblems?: InstallationProblemsStore
    readonly mediaStore?: MediaStore
    /** Draws designs on the server; without it they can only be changed. */
    readonly designRenderer?: DesignRenderer
    readonly mediaDriver?: 'local' | 's3'
    readonly diskPaths?: DiagnosticsDiskPaths
    readonly diagnosticsChecks?: DiagnosticsChecksService
    readonly diagnosticsReport?: DiagnosticsReportService
    readonly recovery?: RecoveryService
    /** Backups made and restored from Studio (SPEC-029); absent in minimal test apps. */
    readonly backups?: BackupRoutesOptions
    readonly emailSettings?: EmailSettingsService
    readonly oidcSettings?: OidcSettingsService
    readonly assistantSettings?: AssistantSettingsService
    readonly transcriptionSettings?: TranscriptionSettingsService
    readonly webSearch?: WebSearchAdministration
    readonly emailAlerts?: {
        store: NotificationEmailStore
        available: boolean | (() => boolean)
    }
    readonly personalNotifications?: PersonalNotificationRoutesOptions
    readonly notifications?: NotificationStore
    readonly analytics?: AnalyticsStore
    /** Receives the leader-only scheduled engagement collection runtime. */
    readonly onAnalyticsCollection?: (runtime: AnalyticsCollectionRuntime) => void
    /** The leader-only connection health runtime, handed back to start and stop it. */
    readonly onConnectionHealth?: (runtime: ConnectionHealthRuntime) => void
    readonly providerAnalytics?: ProviderAnalyticsStore
    readonly taxonomy?: TaxonomyStore
    readonly clientGroups?: ClientGroupsStore
    readonly webhooks?: WebhookStore
    readonly webhookPrivateDestinations?: readonly PrivateDestinationRule[]
    /** Private destinations an administrator allows the browser to open, when they listed any. */
    readonly browserPrivateDestinations?: readonly PrivateDestinationRule[]
    readonly webhookResolveHostname?: CustomHttpEgressOptions['resolveHostname']
    readonly feedResolveHostname?: CustomHttpEgressOptions['resolveHostname']
    readonly sourceResolveHostname?: CustomHttpEgressOptions['resolveHostname']
    readonly github?: GitHubService
    readonly drive?: DriveService
    readonly slack?: SlackService
    readonly notion?: NotionService
    readonly sourceOwnOrigins?: readonly string[]
    /** Reads the public accounts a method is drawn from. */
    readonly accountHttp?: Pick<SourceHttpClient, 'request'>
    readonly onSourceChanged?: () => void
    readonly onConnectionLinkConnected?: () => void
    readonly webhookSender?: WebhookEventSender
    readonly webhookStudioOrigin?: string | null
    readonly publicationFirstComments?: PublicationFirstCommentService
    readonly publicationReplies?: PublicationRepliesService
    readonly publicationRemoteEdit?: PublicationRemoteEditService
    readonly publicationRemotePin?: PublicationRemotePinService
    readonly publicationRemoteRemoval?: PublicationRemoteRemovalService
    readonly blueskyCommentsReader?: BlueskyThreadReader
    readonly mastodonCommentsReader?: MastodonThreadReader
    readonly facebookCommentsReader?: FacebookCommentsReader
    readonly instagramCommentsReader?: InstagramCommentsReader
    readonly dailydevCommentsReader?: DailydevCommentsReader
    readonly devtoCommentsReader?: DevtoCommentsReader
    readonly mastodonAnalyticsReader?: MastodonAnalyticsReader
    readonly facebookAnalyticsReader?: FacebookAnalyticsReader
    readonly facebookAnalyticsFetcher?: FacebookFetcher
    readonly instagramAnalyticsReader?: InstagramAnalyticsReader
    readonly instagramAnalyticsFetcher?: InstagramFetcher
    readonly blueskyAnalyticsFetcher?: BlueskyFetcher
    readonly blueskyAnalyticsTimeoutMs?: number
    readonly blueskyAnalyticsNow?: () => number
    readonly projectChanges?: ProjectRealtimeHub
    readonly userChanges?: UserRealtimeHub
    /** Records API key use for last-used reporting; created from the database when absent. */
    readonly apiKeyUsage?: ApiKeyUsageStore
    /** Persists the agent onboarding pill dismissal per user. */
    readonly agentOnboarding?: AgentOnboardingStore
    /** Aggregates the all-projects home summaries; created from the database when absent. */
    readonly projectOverviews?: ProjectOverviewStore
    /** OAuth 2.1 agent grants; created from the database when absent. */
    readonly oauth?: OAuthStore
    /** Configured OAuth issuer origin; defaults to the auth baseURL origin. */
    readonly oauthIssuer?: string
    /** HMAC secret for the OAuth browser-binding cookie; defaults to the auth secret. */
    readonly oauthCookieSecret?: string
    /** Resolves Client ID Metadata Documents; a real one is built when absent. */
    readonly oauthClientMetadata?: ClientMetadataResolver
    /** Persists the first-run checklist dismissal and derives its steps. */
    readonly onboardingChecklist?: OnboardingChecklistStore
    /** Runs at a key's first authenticated call, for live connection confirmation. */
    readonly onApiKeyFirstUse?: (use: ApiKeyFirstUse) => void
    /** Runs after a shared message commits, with the people its mentions notified. */
    readonly onMentionsDelivered?: (userIds: readonly string[]) => void
}

function issuerOriginFromAuth(auth: PostdotAuth): string | undefined {
    const baseURL = (auth as { readonly options?: { readonly baseURL?: unknown } }).options?.baseURL
    if (typeof baseURL !== 'string' || baseURL.length === 0) return undefined
    try {
        return new URL(baseURL).origin
    } catch {
        return undefined
    }
}

function cookieSecretFromAuth(auth: PostdotAuth): string | undefined {
    const secret = (auth as { readonly options?: { readonly secret?: unknown } }).options?.secret
    return typeof secret === 'string' && secret.length > 0 ? secret : undefined
}

function resolveOAuthSecurity(
    auth: PostdotAuth,
    issuer: string | undefined,
    cookieSecret: string | undefined
): { readonly issuer: string | undefined; readonly cookieSecret: string } {
    return {
        issuer: issuer?.replace(/\/+$/u, '') ?? issuerOriginFromAuth(auth),
        cookieSecret:
            cookieSecret ??
            cookieSecretFromAuth(auth) ??
            `${crypto.randomUUID()}${crypto.randomUUID()}`,
    }
}

/** Counts and refuses a text the way each network does. */
function createProfileCompiler() {
    return new ChannelProfileCompiler({
        validationAdapters: [
            blueskyChannelProfileValidationAdapter,
            dailydevChannelProfileValidationAdapter,
            devtoChannelProfileValidationAdapter,
            ghostChannelProfileValidationAdapter,
            hashnodeChannelProfileValidationAdapter,
            wordpressChannelProfileValidationAdapter,
            misskeyChannelProfileValidationAdapter,
            pixelfedChannelProfileValidationAdapter,
            redditChannelProfileValidationAdapter,
            mediumChannelProfileValidationAdapter,
            slackChannelProfileValidationAdapter,
            matrixChannelProfileValidationAdapter,
            discourseChannelProfileValidationAdapter,
            lemmyChannelProfileValidationAdapter,
            nostrChannelProfileValidationAdapter,
            threadsChannelProfileValidationAdapter,
            pinterestChannelProfileValidationAdapter,

            micropubChannelProfileValidationAdapter,
            xChannelProfileValidationAdapter,
            telegramChannelProfileValidationAdapter,
            facebookChannelProfileValidationAdapter,
            instagramChannelProfileValidationAdapter,
            youtubeChannelProfileValidationAdapter,
            tiktokChannelProfileValidationAdapter,
            mastodonChannelProfileValidationAdapter,
            linkedinChannelProfileValidationAdapter,
        ],
    })
}

function createDomainApp({
    onAnalyticsCollection,
    onConnectionHealth,
    browserAccess,
    browserQueue,
    browserCommand,
    browserStartSession,
    browserAccessSettings,
    browserSessions,
    browserPurger,
    browserTabs,
    browserTabActivated,
    browserReadiness,
    lentTabs,
    trustedProxies,
    auth,
    database,
    publisher,
    media,
    avatars,
    identityImages,
    identityImageResolver,
    accountOrigins,
    mediaUrlImporter,
    mediaDriveImporter,
    demo,
    mediaPublicDelivery,
    manualStore: manualStoreOptions,
    logging,
    telemetry,
    metrics,
    onWorkScheduled,
    bootstrap,
    allowAdditionalSignups,
    runtime,
    access,
    securitySettings,
    trashSettings,
    errorReporting,
    labsSettings,
    gifSettings,
    channelGifSettings,
    gifClient,
    inboxAssistComplete,
    composerAssistStore: composerAssistStoreOption,
    assistantUsageStore: assistantUsageStoreOption,
    automations,
    updateSettings,
    updateStatus,
    usageTelemetry,
    updateNotice,
    installationProblems,
    mediaStore,
    mediaDriver,
    diskPaths,
    diagnosticsChecks,
    diagnosticsReport,
    assistantState,
    assistantRelay,
    notifications,
    emailAlerts,
    personalNotifications,
    emailSettings,
    oidcSettings,
    assistantSettings,
    transcriptionSettings,
    webSearch,
    recovery,
    backups,
    analytics,
    providerAnalytics,
    taxonomy,
    clientGroups,
    webhooks,
    webhookPrivateDestinations,
    webhookResolveHostname,
    feedResolveHostname,
    sourceResolveHostname,
    sourceOwnOrigins,
    github,
    drive,
    slack,
    notion,
    onSourceChanged,
    onConnectionLinkConnected,
    webhookSender,
    webhookStudioOrigin,
    publicationReplies,
    publicationFirstComments,
    publicationRemoteEdit,
    publicationRemotePin,
    publicationRemoteRemoval,
    blueskyCommentsReader,
    mastodonCommentsReader,
    facebookCommentsReader,
    instagramCommentsReader,
    dailydevCommentsReader,
    devtoCommentsReader,
    mastodonAnalyticsReader,
    facebookAnalyticsReader,
    facebookAnalyticsFetcher,
    instagramAnalyticsReader,
    instagramAnalyticsFetcher,
    blueskyAnalyticsFetcher,
    blueskyAnalyticsTimeoutMs,
    blueskyAnalyticsNow,
    projectChanges,
    userChanges,
    apiKeyUsage,
    agentOnboarding,
    oauth,
    oauthIssuer,
    oauthCookieSecret,
    projectOverviews,
    onboardingChecklist,
    onApiKeyFirstUse,
    onMentionsDelivered,
    discordFetcher,
    telegramFetcher,
    dailydevFetcher,
    devtoFetcher,
    tiktokFetcher,
    ghostFetcher,
    hashnodeFetcher,
    misskeyFetcher,
    composerFetcher,
    slackFetcher,
    matrixFetcher,
    discourseFetcher,
    pixelfedFetcher,
    lemmyFetcher,
    nostrPublisherOptions,
    threadsFetcher,
    pinterestFetcher,

    micropubFetcher,
    wordpressFetcher,
    redditFetcher,
    mediumFetcher,
    assistantMemory,
    dotMemory,
    dotRoutes,
    assistantSearch,
    guidelines,
    voice,
    methods,
    personLanguage,
    dispatch,
    channelSets,
    imageDesigns,
    linksPage,
    pastPosts,
    linksPageRoutes,
    signatures,
    sharedAssistantWake,
    oauthClientMetadata,
}: PostdotAppOptions & {
    readonly browserReadiness: () => Promise<BrowserReadiness>
    readonly lentTabs: LentTabs
    assistantState?: () => Promise<AssistantDiagnosticsState>
    assistantRelay?: AssistantRelay
    guidelines: ProjectGuidelineService
    channelSets: ProjectChannelSetService
    voice: VoiceService
    methods: MethodService
    personLanguage: ((userId: string) => Promise<string | null>) | undefined
    dispatch: (request: Request) => Promise<Response>
    imageDesigns: ImageDesignService
    linksPage: LinksPageService
    pastPosts: PastPostsService
    linksPageRoutes: ReturnType<typeof createLinksPageRoutes>
    signatures: ProjectSignatureService
    assistantMemory?: AssistantMemoryService
    dotRoutes?: DotRoutesOptions
    dotMemory?: DotMemory
    assistantSearch?: AssistantSearchStore
    /** Asks the shared Assistant worker to poll now; owned by the caller that starts it. */
    sharedAssistantWake?: () => void
}) {
    // Elysia compiles its routes at runtime and loads the TypeBox namespaces
    // through a dynamic require it cannot bundle. The production image carries
    // the bundle only, so those namespaces are wired statically here: the
    // bundler includes them and the image needs no node_modules. The mirror
    // cleaner is wired the same way: Elysia loads `exact-mirror` through a
    // dynamic require that fails inside `bun build --compile` executables,
    // and without this registration every validator silently falls back to
    // TypeBox `Value.Clean()` on each request (Issue #572).
    setupTypebox({
        exactMirror: createMirror,
        typebox: {
            type: typeboxType,
            system: typeboxSystem,
            value: typeboxValue,
            schema: typeboxSchema,
            compile: typeboxCompile,
        },
    })
    const accessStore = access ?? createAccessStore(database)
    // Every browser surface asks one gate, so the Studio panel, the stream
    // socket, the HTTP routes, MCP, the CLI and the Assistant's tools cannot
    // disagree about who may open a project's browser.
    const resolvedBrowserAccess =
        browserAccess ??
        createProjectBrowserAccessGate({
            access: accessStore,
            ...(browserAccessSettings === undefined ? {} : { settings: browserAccessSettings }),
            botOwner: async id => (await createDotStore(database).read(id))?.userId ?? null,
        })
    const resolvedBrowserQueue = browserQueue ?? createBrowserSessionQueue()
    const resolvedApiKeyUsage = apiKeyUsage ?? createApiKeyUsageStore(database)
    const resolvedOAuth = oauth ?? createOAuthStore(database)
    const oauthSecurity = resolveOAuthSecurity(auth, oauthIssuer, oauthCookieSecret)
    const connectionLinks = createConnectionLinkService({
        store: createChannelConnectionLinkStore(database, { now: manualStoreOptions?.now }),
        // Providers answer to the API's own address, so the page lives there too.
        publicOrigin: oauthSecurity.issuer ?? accountOrigins?.[0] ?? 'http://localhost:3000',
        ...(onConnectionLinkConnected === undefined
            ? {}
            : { onConnected: onConnectionLinkConnected }),
    })
    const resolvedAgentOnboarding = agentOnboarding ?? createAgentOnboardingStore(database)
    const resolvedProjectOverviews = projectOverviews ?? createProjectOverviewStore(database)
    const resolvedOnboardingChecklist =
        onboardingChecklist ?? createOnboardingChecklistStore(database)
    const securitySettingsStore =
        securitySettings ??
        createInstallationSecuritySettingsStore(database, { now: manualStoreOptions?.now })
    const installationProblemsStore =
        installationProblems ??
        createInstallationProblemsStore(database, {
            now: manualStoreOptions?.now,
        })
    const updateSettingsStore =
        updateSettings ??
        createInstallationUpdateSettingsStore(database, { now: manualStoreOptions?.now })
    // One reader per process: its cache is what keeps GitHub down to a request per half day.
    const updateStatusReader =
        updateStatus ?? createUpdateStatusReader({ settings: updateSettingsStore })
    const telemetryStatus = telemetry?.status ?? readTelemetryStatus()
    const resolvedDiagnosticsChecks =
        diagnosticsChecks ??
        createDiagnosticsChecksService({
            database,
            runtime,
            mediaStore,
            mediaDriver,
            diskPaths,
            emailSettings,
            oidcSettings,
            assistantState,
            browser: async () => {
                const readiness = await browserReadiness()
                const snapshot = resolvedBrowserQueue.snapshot()
                return {
                    ready: readiness.state === 'connected',
                    state: readiness.state,
                    liveSessions: snapshot.live,
                    maxLiveSessions: snapshot.maxLive,
                }
            },
            telemetry: telemetryStatus,
            listConfiguredApplicationProviders: () =>
                publisher.listConfiguredApplicationProviders(),
            now: manualStoreOptions?.now,
        })
    const resolvedDiagnosticsReport =
        diagnosticsReport ??
        createDiagnosticsReportService({
            database,
            checks: resolvedDiagnosticsChecks,
            installationProblems: installationProblemsStore,
            mediaDriver,
            emailSettings,
            oidcSettings,
            telemetry: telemetryStatus,
            listConfiguredApplicationProviders: () =>
                publisher.listConfiguredApplicationProviders(),
            now: manualStoreOptions?.now,
        })
    const identityImageStore =
        identityImages ?? createIdentityImageStore(database, { now: manualStoreOptions?.now })
    const resolvedIdentityImageResolver = identityImageResolver ?? createIdentityImageResolver()
    const manualStore = createManualStore(database, {
        validateThreadReceipt,
        ...manualStoreOptions,
        profileCompiler: manualStoreOptions?.profileCompiler ?? createProfileCompiler(),
        media,
        publicMediaUrlAvailable:
            media !== undefined &&
            (manualStoreOptions?.publicMediaUrlAvailable ?? mediaPublicDelivery !== undefined),
    })
    const publicMediaRoutes =
        media === undefined || mediaPublicDelivery === undefined
            ? new Elysia({ name: 'postdot-public-media-disabled' })
            : createPublicMediaRoutes(media, mediaPublicDelivery)
    const logger =
        logging?.enabled === true ? createPostdotLogger(logging, telemetry?.logger) : undefined
    const notificationStore = notifications ?? createNotificationStore(database)
    const resolvedPersonalNotifications: PersonalNotificationRoutesOptions =
        personalNotifications ?? {
            store: createPersonalNotificationStore(database, {
                channelIds: ['email', 'ntfy', 'telegram'],
                emailChannelId: 'email',
                ...(manualStoreOptions?.createId === undefined
                    ? {}
                    : { createId: manualStoreOptions.createId }),
                ...(manualStoreOptions?.now === undefined ? {} : { now: manualStoreOptions.now }),
            }),
            emailChannelId: 'email',
            emailAvailable: false,
        }
    const analyticsStore = analytics ?? createAnalyticsStore(database)
    const bestTimeStore = createBestTimeStore(database, { now: manualStoreOptions?.now })
    const providerAnalyticsStore = providerAnalytics ?? createProviderAnalyticsStore(database)
    const taxonomyStore =
        taxonomy ??
        createTaxonomyStore(database, {
            now: manualStoreOptions?.now,
            createId: manualStoreOptions?.createId,
        })
    const clientGroupsStore =
        clientGroups ??
        createClientGroupsStore(database, {
            now: manualStoreOptions?.now,
            createId: manualStoreOptions?.createId,
        })
    const webhookStore =
        webhooks ??
        createWebhookStore(database, {
            cipher: publisher.webhookSecretCipher,
            now: manualStoreOptions?.now,
            createId: manualStoreOptions?.createId,
        })
    const eventJournal = createEventJournalStore(database)
    // The shared Assistant conversation contract reads these stores directly: every route is a
    // database read or write with its own live authorization, never a relay to the leader.
    // The worker starts with the assistant runtime (later, on the elected host), so routes wake
    // it through the caller's holder; while no worker runs, wake is a no-op and the fallback
    // timer and the next start cover any pending turn.
    const sharedAssistant = {
        conversations: createSharedAssistantConversationStore(database),
        turns: createSharedAssistantTurnStore(database, {
            onMentionsDelivered: userIds => onMentionsDelivered?.(userIds),
        }),
        search: createSharedAssistantSearchStore(database),
        mentions: createSharedAssistantMentionStore(database),
        approvals: createSharedAssistantApprovalStore(database),
        wake: sharedAssistantWake,
    }

    const resolvedComposerAssistStore =
        composerAssistStoreOption ?? createAssistantComposerStore(database)
    const resolvedAssistantUsageStore =
        assistantUsageStoreOption ?? createAssistantUsageStore(database)

    const app = new Elysia({ name: 'postdot-api' })
        .use(createHttpTracingPlugin(telemetry?.tracing === true))
        // Every history entry of one request can say which agent acted for the person.
        .wrap(handle => request => withRequestAttribution(() => handle(request)))
        .use(createClientIpPolicy(trustedProxies))
        .use(createResponseCompression())
        .use(createHttpPolicy(async (request): Promise<Response> => app.handle(request)))
        .onRequest(({ request }) => {
            if (recovery?.held() && recoveryBlocksRequest(request))
                return Response.json(
                    {
                        error: {
                            code: 'recovery_hold',
                            message:
                                'Postdot is in recovery mode; an administrator must authorize resumption',
                        },
                    },
                    { status: 503 }
                )
        })
        .onRequest(({ request }) => {
            // The present state is being saved to be replaced: a change made now is lost.
            if (
                backups?.service.restoring() &&
                !['GET', 'HEAD', 'OPTIONS'].includes(request.method)
            )
                return Response.json(
                    {
                        error: {
                            code: 'restoring',
                            message: 'Postdot is restoring a backup and will be back in a moment',
                        },
                    },
                    { status: 503 }
                )
        })
        .onRequest(guardRequestBody)
        .onRequest(({ request }) => assistantRelay?.intercept(request))
        .get(
            '/api/recovery/status',
            {
                response: { 200: Type.Object({ held: Type.Boolean() }) },
                detail: { operationId: 'getRecoveryStatus', tags: ['System'] },
            },
            () => ({ held: recovery?.held() ?? false })
        )
        .use(createBlueskyMetadataRoutes(publisher))
        .use(
            openapi({
                documentation: {
                    info: {
                        title: 'Postdot API',
                        version: '0.1.0',
                        description:
                            'The HTTP API for the lightweight, self-hosted Postdot publication orchestrator.',
                    },
                    components: {
                        securitySchemes: {
                            bearerAuth: {
                                type: 'http',
                                scheme: 'bearer',
                                bearerFormat: 'Postdot API key',
                                description:
                                    'A user-owned Postdot API key sent as `Authorization: Bearer <token>`. Its project scope is limited by the creator’s current access.',
                            },
                            sessionCookie: {
                                type: 'apiKey',
                                in: 'cookie',
                                name: 'better-auth.session_token',
                                description:
                                    'The Better Auth email/password session cookie used by the web application.',
                            },
                            ...(metrics === undefined
                                ? {}
                                : {
                                      metricsBearerAuth: {
                                          type: 'http',
                                          scheme: 'bearer',
                                          bearerFormat: 'monitoring token',
                                          description:
                                              'A dedicated monitoring token configured with POSTDOT_METRICS_TOKEN. It is separate from Postdot user API keys.',
                                      },
                                  }),
                        },
                    },
                    security: [{ bearerAuth: [] }, { sessionCookie: [] }],
                    tags: [
                        { name: 'System', description: 'Service health and runtime information.' },
                        { name: 'Access', description: 'Installation membership and invitations.' },
                        { name: 'Projects', description: 'Project lifecycle and access.' },
                        { name: 'Channels', description: 'Project publication destinations.' },
                        { name: 'Posts', description: 'Source posts and publication creation.' },
                        { name: 'Publications', description: 'Publication workflow operations.' },
                        {
                            name: 'Taxonomy',
                            description: 'Project categories and publication tags.',
                        },
                        { name: 'Media', description: 'Project media assets and uploads.' },
                        {
                            name: 'Settings',
                            description: 'Installation-level runtime configuration.',
                        },
                        { name: 'Audit', description: 'Project audit history.' },
                        {
                            name: 'Notifications',
                            description:
                                'Signed-in user notification inboxes with optional project context.',
                        },
                        {
                            name: 'Analytics',
                            description: 'Provider-neutral publication and execution analytics.',
                        },
                        {
                            name: 'Provider Analytics',
                            description: 'Persisted provider-owned metric observations.',
                        },
                        {
                            name: 'Webhooks',
                            description: 'Project webhook subscriptions and delivery history.',
                        },
                    ],
                },
                /*
                 * The CSV downloads end in `.csv`, and the plugin treats every
                 * dotted path as a static file. Enabling them is the only way
                 * to publish those two contracts, so the other dotted routes
                 * this instance also serves are listed instead: a page, an
                 * asset and the provider callback document.
                 */
                exclude: {
                    staticFile: false,
                    paths: ['/robots.txt', '/index.html', '/oauth/bluesky/client-metadata.json'],
                },
                path: '/openapi',
                specPath: '/openapi/json',
            })
        )
        .use(
            createErrorHandler(logger, route => {
                // A failed request shows up in Diagnostics; recording must never throw here.
                void installationProblemsStore
                    .record({
                        source: 'request',
                        code: 'internal_error',
                        message:
                            route === undefined
                                ? 'A request failed on the server.'
                                : `A request to ${route} failed on the server.`,
                    })
                    .catch(() => {})
            })
        )
        .use(createRequestLogger(logging, logger))
        .use(createHealthRoutes({ database, runtime }))
        .use(createAccountRoutes(auth, avatars, accountOrigins))
        .use(createMetricsRoutes(metrics))
        .use(
            createPublicInstanceRoutes(accessStore, {
                auth,
                database,
                allowAdditionalSignups,
                bootstrap,
                demoMode: demo !== undefined,
                now: manualStoreOptions?.now,
                singleSignOnLabel: () => oidcSettings?.current()?.buttonLabel,
                ...(accountOrigins?.[0] === undefined ? {} : { studioUrl: accountOrigins[0] }),
            })
        )
        .use(
            createReviewPageRoutes({
                manualStore,
                ...(mediaPublicDelivery === undefined
                    ? {}
                    : { mediaDelivery: mediaPublicDelivery }),
                ...(manualStoreOptions?.now === undefined ? {} : { now: manualStoreOptions.now }),
            })
        )
        .use(
            createSharePageRoutes({
                manualStore,
                access: accessStore,
                ...(mediaPublicDelivery === undefined
                    ? {}
                    : { mediaDelivery: mediaPublicDelivery }),
                ...(manualStoreOptions?.now === undefined ? {} : { now: manualStoreOptions.now }),
            })
        )
        .use(linksPageRoutes)
        .use(
            createConnectPageRoutes({
                links: connectionLinks,
                dispatch: async (request): Promise<Response> => app.handle(request),
                ...(manualStoreOptions?.now === undefined ? {} : { now: manualStoreOptions.now }),
            })
        )
        .use(
            createProjectModule({
                connectionLinks,
                ...(mediaStore === undefined ? {} : { mediaStore }),
                ...(accountOrigins?.[0] === undefined
                    ? {}
                    : { reviewLinkOrigin: accountOrigins[0] }),
                // Consent reads the client through the same resolver the authorize
                // route uses, so a metadata document is re-read there too.
                oauthClientMetadata,
                resourceLifecycle: createResourceLifecycleStore(database),
                guidelines,
                voice,
                methods,
                personLanguage,
                dispatch,
                channelSets,
                imageDesigns,
                linksPage,
                pastPosts,
                signatures,
                auth,
                emailAlerts,
                personalNotifications: resolvedPersonalNotifications,
                emailSettings,
                oidcSettings,
                ...(assistantSettings === undefined ? {} : { assistantSettings }),
                assistantUsageStore: resolvedAssistantUsageStore,
                ...(automations === undefined ? {} : { automations }),
                ...(transcriptionSettings === undefined ? {} : { transcriptionSettings }),
                ...(webSearch === undefined ? {} : { webSearch }),
                ...(assistantMemory === undefined ? {} : { assistantMemory }),
                ...(dotRoutes === undefined ? {} : { dotRoutes }),
                ...(dotMemory === undefined ? {} : { dotMemory }),
                ...(assistantSearch === undefined ? {} : { assistantSearch }),
                sharedAssistant,
                recovery,
                backups,
                manualStore,
                publisher,
                identityImages: identityImageStore,
                identityImageResolver: resolvedIdentityImageResolver,
                media,
                mediaUrlImporter,
                mediaDriveImporter,
                ...(demo === undefined
                    ? {}
                    : {
                          demoMediaQuota: {
                              maxWorkspaceMediaBytes: demo.service.maxWorkspaceMediaBytes,
                              exceedsWorkspaceQuota: demo.service.exceedsWorkspaceMediaQuota,
                              uploadByteLimit: demo.service.uploadByteLimit,
                              withWorkspaceQuota: demo.service.withWorkspaceQuota,
                          },
                          demoMode: true,
                      }),
                logger,
                onWorkScheduled,
                now: manualStoreOptions?.now,
                discordFetcher,
                telegramFetcher,
                dailydevFetcher,
                devtoFetcher,
                tiktokFetcher,
                ghostFetcher,
                hashnodeFetcher,
                misskeyFetcher,
                composerFetcher,
                redditFetcher,
                mediumFetcher,
                slackFetcher,
                matrixFetcher,
                discourseFetcher,
                pixelfedFetcher,
                lemmyFetcher,
                nostrPublisherOptions,
                threadsFetcher,
                pinterestFetcher,

                micropubFetcher,
                wordpressFetcher,
                access: accessStore,
                securitySettings: securitySettingsStore,
                trashSettings:
                    trashSettings ??
                    createInstallationTrashSettingsStore(database, {
                        now: manualStoreOptions?.now,
                    }),
                errorReporting: errorReporting ?? createInstallationErrorReportingStore(database),
                labsSettings:
                    labsSettings ??
                    createInstallationLabsSettingsStore(database, {
                        now: manualStoreOptions?.now,
                    }),
                ...(gifSettings === undefined ? {} : { gifSettings }),
                ...(channelGifSettings === undefined ? {} : { channelGifSettings }),
                ...(gifClient === undefined ? {} : { gifClient }),
                ...(inboxAssistComplete === undefined ? {} : { inboxAssistComplete }),
                composerAssistStore: resolvedComposerAssistStore,
                updateSettings: updateSettingsStore,
                updateStatus: updateStatusReader,
                ...(usageTelemetry === undefined ? {} : { usageTelemetry }),
                updateNotice:
                    updateNotice ??
                    createUpdateNoticeDismissalsStore(database, {
                        now: manualStoreOptions?.now,
                    }),
                browserReadiness,
                lentTabs,
                extension: {
                    frames: createStudioFrames({
                        store: resolvedOAuth,
                        secret: oauthSecurity.cookieSecret,
                        personOf: studioPersonReader(auth),
                    }),
                    ...(accountOrigins?.[0] === undefined ? {} : { studioUrl: accountOrigins[0] }),
                    secure: oauthSecurity.issuer?.startsWith('https:') === true,
                },
                browserAccess: resolvedBrowserAccess,
                browserQueue: resolvedBrowserQueue,
                ...(browserAccessSettings === undefined ? {} : { browserAccessSettings }),
                ...(browserSessions === undefined ? {} : { browserSessions }),
                ...(browserPurger === undefined ? {} : { browserPurger }),
                ...(browserTabs === undefined ? {} : { browserTabs }),
                ...(browserTabActivated === undefined ? {} : { browserTabActivated }),
                ...(browserCommand === undefined ? {} : { browserCommand }),
                ...(browserStartSession === undefined ? {} : { browserStartSession }),
                installationProblems: installationProblemsStore,
                diagnosticsChecks: resolvedDiagnosticsChecks,
                diagnosticsReport: resolvedDiagnosticsReport,
                notifications: notificationStore,
                analytics: analyticsStore,
                bestTime: bestTimeStore,
                ...(onAnalyticsCollection === undefined
                    ? {}
                    : { onAnalyticsCollection: onAnalyticsCollection }),
                ...(onConnectionHealth === undefined
                    ? {}
                    : { onConnectionHealth: onConnectionHealth }),
                publicationComments: createPublicationCommentStore(database),
                database,
                providerAnalytics: providerAnalyticsStore,
                taxonomy: taxonomyStore,
                clients: clientGroupsStore,
                webhooks: webhookStore,
                webhookPrivateDestinations,
                webhookResolveHostname,
                feedResolveHostname,
                sourceResolveHostname,
                sourceOwnOrigins: sourceOwnOrigins ?? accountOrigins,
                github,
                drive,
                slack,
                notion,
                onSourceChanged,
                webhookSender,
                webhookStudioOrigin: webhookStudioOrigin ?? accountOrigins?.[0] ?? null,
                publicationReplies:
                    publicationReplies ??
                    createPublicationRepliesService({
                        database,
                        publisher,
                        ...(demo === undefined
                            ? {}
                            : {
                                  isDemoProject: (projectId: string) =>
                                      demo.service.isDemoProject(projectId),
                              }),
                    }),
                publicationFirstComments:
                    publicationFirstComments ??
                    createPublicationFirstCommentService({
                        database,
                        publisher,
                        ...(demo === undefined
                            ? {}
                            : {
                                  isDemoProject: (projectId: string) =>
                                      demo.service.isDemoProject(projectId),
                              }),
                    }),
                publicationRemoteEdit:
                    publicationRemoteEdit ??
                    createPublicationRemoteEditService({ database, publisher, onWorkScheduled }),
                publicationRemotePin:
                    publicationRemotePin ??
                    createPublicationRemotePinService({ database, publisher, onWorkScheduled }),
                publicationRemoteEngagement: {
                    like: createPublicationRemotePinService({
                        database,
                        publisher,
                        onWorkScheduled,
                        action: 'like',
                        findAdapter: id => providerPostEngagement('like', id),
                    }),
                    repost: createPublicationRemotePinService({
                        database,
                        publisher,
                        onWorkScheduled,
                        action: 'repost',
                        findAdapter: id => providerPostEngagement('repost', id),
                    }),
                },
                publicationRemoteRemoval:
                    publicationRemoteRemoval ??
                    createPublicationRemoteRemovalService({
                        database,
                        publisher,
                        onWorkScheduled,
                        customHttpTransport: createCustomHttpTransport({
                            privateDestinations: webhookPrivateDestinations,
                            resolveHostname: webhookResolveHostname,
                        }),
                    }),
                blueskyCommentsReader,
                mastodonCommentsReader,
                facebookCommentsReader,
                instagramCommentsReader,
                dailydevCommentsReader,
                devtoCommentsReader,
                mastodonAnalyticsReader,
                facebookAnalyticsReader,
                facebookAnalyticsFetcher,
                instagramAnalyticsReader,
                instagramAnalyticsFetcher,
                blueskyAnalyticsFetcher,
                blueskyAnalyticsTimeoutMs,
                blueskyAnalyticsNow,
                eventJournal,
                projectChanges,
                userChanges,
                apiKeyUsage: resolvedApiKeyUsage,
                oauth: resolvedOAuth,
                ...(oauthSecurity.issuer === undefined
                    ? {}
                    : { oauthIssuer: oauthSecurity.issuer }),
                oauthCookieSecret: oauthSecurity.cookieSecret,
                agentOnboarding: resolvedAgentOnboarding,
                projectOverviews: resolvedProjectOverviews,
                onboardingChecklist: resolvedOnboardingChecklist,
                onApiKeyFirstUse,
            })
        )
        .use(publicMediaRoutes)
    return app
}

/**
 * The Eden contract intentionally covers the typed Postdot API routes only.
 * Better Auth's mounted handler is dynamically routed and would otherwise
 * make `/api` ambiguous in Eden's generated path tree.
 */
export type PostdotApp = ReturnType<typeof createDomainApp>

export function createApp({
    onAnalyticsCollection,
    onConnectionHealth,
    browserService,
    browserSessions,
    browserPurger,
    browserTabs,
    browserTabActivated,
    browserAccessSettings,
    browserAccess: providedBrowserAccess,
    browserQueue: providedBrowserQueue,
    trustedProxies,
    auth,
    database,
    publisher,
    media,
    avatars,
    identityImages,
    identityImageResolver,
    accountOrigins,
    mcp,
    assistant,
    composerAssistStore: composerAssistStoreOption,
    assistantUsageStore: assistantUsageStoreOption,
    automations,
    mediaUrlImporter,
    mediaDriveImporter,
    pastPosts: pastPostsOptions,
    demo,
    mediaPublicDelivery,
    manualStore: manualStoreOptions,
    logging,
    telemetry,
    metrics,
    onWorkScheduled,
    bootstrap,
    allowAdditionalSignups,
    runtime,
    access,
    securitySettings,
    trashSettings,
    errorReporting,
    labsSettings,
    gifSettings,
    channelGifSettings,
    gifClient,
    inboxAssistComplete,
    updateSettings,
    updateStatus,
    usageTelemetry,
    updateNotice,
    installationProblems,
    mediaStore,
    designRenderer,
    mediaDriver,
    diskPaths,
    diagnosticsChecks,
    diagnosticsReport,
    notifications,
    emailAlerts,
    personalNotifications,
    emailSettings,
    oidcSettings,
    recovery,
    backups,
    analytics,
    providerAnalytics,
    taxonomy,
    clientGroups,
    webhooks,
    webhookPrivateDestinations,
    browserPrivateDestinations,
    webhookResolveHostname,
    feedResolveHostname,
    sourceResolveHostname,
    sourceOwnOrigins,
    accountHttp,
    github,
    drive,
    slack,
    notion,
    onSourceChanged,
    webhookSender,
    webhookStudioOrigin,
    publicationReplies,
    publicationFirstComments,
    publicationRemoteEdit,
    publicationRemotePin,
    publicationRemoteRemoval,
    blueskyCommentsReader,
    mastodonCommentsReader,
    facebookCommentsReader,
    instagramCommentsReader,
    dailydevCommentsReader,
    devtoCommentsReader,
    mastodonAnalyticsReader,
    facebookAnalyticsReader,
    facebookAnalyticsFetcher,
    instagramAnalyticsReader,
    instagramAnalyticsFetcher,
    blueskyAnalyticsFetcher,
    blueskyAnalyticsTimeoutMs,
    blueskyAnalyticsNow,
    projectChanges,
    userChanges,
    apiKeyUsage,
    agentOnboarding,
    oauth,
    oauthIssuer,
    oauthCookieSecret,
    oauthClientMetadata: injectedClientMetadata,
    projectOverviews,
    onboardingChecklist,
    onApiKeyFirstUse,
    onMentionsDelivered,
    discordFetcher,
    telegramFetcher,
    dailydevFetcher,
    devtoFetcher,
    tiktokFetcher,
    ghostFetcher,
    hashnodeFetcher,
    misskeyFetcher,
    composerFetcher,
    slackFetcher,
    matrixFetcher,
    discourseFetcher,
    pixelfedFetcher,
    lemmyFetcher,
    nostrPublisherOptions,
    threadsFetcher,
    pinterestFetcher,

    micropubFetcher,
    wordpressFetcher,
    redditFetcher,
    mediumFetcher,
}: PostdotAppOptions) {
    const resolvedOAuth = oauth ?? createOAuthStore(database)
    const oauthSecurity = resolveOAuthSecurity(auth, oauthIssuer, oauthCookieSecret)
    const oauthClientMetadata = injectedClientMetadata ?? createClientMetadataResolver()
    const lifecycle = createResourceLifecycleStore(database)
    const assistantSettingsService = assistant?.settings
    const composerAssistStore = composerAssistStoreOption ?? createAssistantComposerStore(database)
    const assistantUsageStore = assistantUsageStoreOption ?? createAssistantUsageStore(database)
    const composerChannelStore = createManualStore(database, manualStoreOptions ?? {})
    const composerDueStore = createAssistantDueStore(database, manualStoreOptions?.now)
    const resolvedLabsSettings =
        labsSettings ??
        createInstallationLabsSettingsStore(database, { now: manualStoreOptions?.now })
    // Web search (SPEC-019) is a Labs feature: the switch gates both tools and their settings.
    const webSearchEnabled = () =>
        isLabsFeatureEnabled(resolvedLabsSettings, 'assistant-web-search')
    const browserReadiness = createBrowserReadiness(browserService)
    const browserLabsEnabled = () => isLabsFeatureEnabled(resolvedLabsSettings, 'assistant-browser')
    // A loan lives in the memory of one server, so several servers cannot share it, and the public
    // demo lets nobody lend a browser.
    const lentTabs = createLentTabs({
        enabled: async () =>
            demo === undefined &&
            assistant !== undefined &&
            assistant.cluster === undefined &&
            (await isLabsFeatureEnabled(resolvedLabsSettings, 'assistant-lent-tab')),
    })
    const webUsage = createWebUsage()
    const webSearchAdministration =
        assistant?.webSearch === undefined
            ? undefined
            : {
                  settings: assistant.webSearch.settings,
                  searcher: assistant.webSearch.searcher,
                  enabled: webSearchEnabled,
              }
    const assistantSecuritySettings =
        securitySettings ??
        createInstallationSecuritySettingsStore(database, { now: manualStoreOptions?.now })
    const assistantAccess = access ?? createAccessStore(database)
    // Who may open a project browser (SPEC-022 PR 5): one installation setting
    // narrows editors and owners to owners only. The queue is installation-wide,
    // so it lives beside the gate rather than inside one route family.
    const resolvedBrowserAccessSettings =
        browserAccessSettings ?? createProjectBrowserAccessStore(database)
    const browserAccessGate =
        providedBrowserAccess ??
        createProjectBrowserAccessGate({
            access: assistantAccess,
            settings: resolvedBrowserAccessSettings,
            botOwner: async id => (await createDotStore(database).read(id))?.userId ?? null,
        })
    const browserQueue = providedBrowserQueue ?? createBrowserSessionQueue()
    const memoryStore = createAssistantMemoryStore(database)
    const assistantPermissions = createAssistantPermissionStore(database, manualStoreOptions?.now)
    const guidelines = createProjectGuidelineService({
        store: createProjectGuidelineStore(database),
        access: assistantAccess,
        context: memoryStore,
        active: async projectId => (await lifecycle.projectState(projectId)) === 'active',
        onChange: event => console.info(`[postdot-project-guidelines] ${JSON.stringify(event)}`),
    })
    const voice = createVoiceService({
        database,
        manual: createManualStore(database, manualStoreOptions),
        compiler: manualStoreOptions?.profileCompiler ?? createProfileCompiler(),
        guidelines,
        access: assistantAccess,
        ...(assistant?.dots?.now === undefined ? {} : { now: assistant.dots.now }),
        onAnswer: (set, how) => dots?.life.chose(set, how),
    })
    const methods = createMethodService({
        database,
        manual: createManualStore(database, manualStoreOptions),
        guidelines,
        voice,
        writer: createWriter({
            settings: assistantSettingsService,
            usage: assistantUsageStore,
            now: assistant?.dots?.now ?? Date.now,
        }),
        reader: createAccountReader(
            accountHttp ??
                createSourceHttpClient({
                    ownOrigins: sourceOwnOrigins ?? accountOrigins ?? [],
                    ...(sourceResolveHostname === undefined
                        ? {}
                        : { network: { resolveHostname: sourceResolveHostname } }),
                }),
            providerPublicAccounts
        ),
        ...(assistant?.dots?.now === undefined ? {} : { now: assistant.dots.now }),
        onAnswer: method => dots?.life.methodAnswered(method.dotId),
    })
    const channelSets = createProjectChannelSetService({
        store: createProjectChannelSetStore(database),
        access: assistantAccess,
        context: memoryStore,
        active: async projectId => (await lifecycle.projectState(projectId)) === 'active',
    })
    const imageDesigns = createImageDesignService({
        store: createImageDesignStore(database),
        ...(media === undefined
            ? {}
            : { media, drawing: async () => (await media.readMediaSettings()).drawDesigns }),
        ...(designRenderer === undefined ? {} : { renderer: designRenderer }),
        access: assistantAccess,
        context: memoryStore,
        active: async projectId => (await lifecycle.projectState(projectId)) === 'active',
    })
    const linksPageParts = {
        store: createLinksPageStore(database),
        identityImages: identityImages ?? createIdentityImageStore(database),
        ...(manualStoreOptions?.now === undefined ? {} : { now: manualStoreOptions.now }),
    }
    const renderLinksPage = createLinksPageRenderer({
        ...linksPageParts,
        ...(mediaPublicDelivery === undefined ? {} : { mediaDelivery: mediaPublicDelivery }),
        ...(accountOrigins?.[0] === undefined ? {} : { origin: accountOrigins[0] }),
    })
    const linksPageRoutes = createLinksPageRoutes({ ...linksPageParts, render: renderLinksPage })
    const linksPage = createLinksPageService({
        ...linksPageParts,
        render: renderLinksPage,
        access: assistantAccess,
        context: memoryStore,
        active: async projectId => (await lifecycle.projectState(projectId)) === 'active',
    })
    const pastPosts = createPastPostsService({
        store: createPastPostsStore(database),
        access: assistantAccess,
        publisher,
        active: async projectId => (await lifecycle.projectState(projectId)) === 'active',
        ...(manualStoreOptions?.now === undefined ? {} : { now: manualStoreOptions.now }),
        ...pastPostsOptions,
    })
    const signatures = createProjectSignatureService({
        store: createProjectSignatureStore(database),
        access: assistantAccess,
        context: memoryStore,
        active: async projectId => (await lifecycle.projectState(projectId)) === 'active',
    })
    const assistantSearch = createAssistantSearchStore(database)
    const dotMemory = createDotMemory({
        store: createDotStore(database),
        access: assistantAccess,
        projectActive: async projectId => (await lifecycle.projectState(projectId)) === 'active',
        ...(assistant?.dots?.now === undefined ? {} : { now: assistant.dots.now }),
        ...(assistantSettingsService === undefined
            ? {}
            : {
                  allowed: () => {
                      const { enabled, chosen } = assistantSettingsService.memory()
                      return enabled || !chosen
                  },
              }),
    })
    const assistantMemory = createAssistantMemoryService({
        eraseConversationSearch: assistantSearch.erase,
        eraseDotMemory: dotMemory.eraseFor,
        store: memoryStore,
        access: assistantAccess,
        projectActive: async projectId => (await lifecycle.projectState(projectId)) === 'active',
        ...(assistantSettingsService === undefined
            ? {}
            : {
                  installation: {
                      read: () => assistantSettingsService.memory(),
                      save: config =>
                          assistantSettingsService.saveMemory({
                              enabled: config.enabled,
                              chosen: config.chosen,
                              ...config.limits,
                          }),
                  },
              }),
        // The audit trail of ISSUE-240 will take these; until then the server log keeps them.
        onEvent: event => console.info(`[postdot-assistant-memory] ${JSON.stringify(event)}`),
    })

    const assistantCredentials =
        assistant &&
        createAssistantCredentials({
            auth,
            people: assistant.people,
            capabilities: async () => assistantKeyCapabilities,
        })

    function startAssistant(
        settings: NonNullable<PostdotAppOptions['assistant']>
    ): AssistantRuntime {
        const canPublishDue = createAssistantDueAuthorization({
            auth,
            database,
            access: assistantAccess,
            manualStore: manualStoreOptions,
        })
        const stopShared = startSharedAssistantWorker({
            database,
            auth,
            origin: settings.origin,
            dispatch: (request): Promise<Response> => app.handle(request),
            settings: settings.settings,
            usage: assistantUsageStore,
            labs: resolvedLabsSettings,
            onError: error => settings.onError?.(error),
            // On a cluster this host is the elected leader: turns admitted
            // on other nodes cannot wake it in-process, so it polls sooner.
            clustered: settings.cluster !== undefined,
        })
        wakeSharedAssistant = stopShared.wake
        return createAssistantRuntime({
            stopShared,
            usage: assistantUsageStore,
            conversations: createAssistantConversationStore(database),
            expireSharedConversations:
                createSharedAssistantConversationStore(database).expireBefore,
            search: assistantSearch,
            settings: settings.settings,
            credentials: assistantCredentials!,
            ...(dots === undefined ? {} : { companions: dots.life.companions }),
            due: createAssistantDueStore(database, manualStoreOptions?.now),
            canPublishDue,
            alertChannels: async userId => {
                const store =
                    personalNotifications?.store ??
                    createPersonalNotificationStore(database, {
                        channelIds: ['email', 'ntfy', 'telegram'],
                        emailChannelId: 'email',
                        ...(manualStoreOptions?.createId === undefined
                            ? {}
                            : { createId: manualStoreOptions.createId }),
                    })
                const personal = await store.getSettings(userId)
                return personal.channels
                    .filter(item => item.configured)
                    .map(item => item.channel)
                    .filter(
                        channel =>
                            channel === 'mobile' ||
                            personal.preferences.some(
                                pref => pref.channel === channel && pref.enabled
                            )
                    )
            },
            ...(settings.instanceId === undefined ? {} : { instanceId: settings.instanceId }),
            directory: settings.directory,
            sharedDirectory: settings.cluster !== undefined,
            origin: settings.origin,
            memory: assistantMemory,
            browser: settings.browser,
            browserEnabled: browserLabsEnabled,
            browserReadiness,
            browserPrivateDestinations,
            browserOwnOrigins: sourceOwnOrigins ?? accountOrigins,
            ...(sourceResolveHostname === undefined
                ? {}
                : { browserResolveHostname: sourceResolveHostname }),
            lentTabs,
            guidelines,
            voice,
            methods,
            personLanguage: settings.dots?.language,
            sources: {
                store: createProjectSourceStore(database),
                canAccessProject: (userId, projectId) =>
                    assistantAccess.canAccessProject(projectId, userId, 'viewer'),
                canManageProject: (userId, projectId) =>
                    assistantAccess.canAccessProject(projectId, userId, 'editor'),
                shellEnabled: async () =>
                    sourceShellCommand() !== null &&
                    (await isLabsFeatureEnabled(resolvedLabsSettings, 'assistant-source-shell')),
            },
            permissions: assistantPermissions,
            ...(media === undefined
                ? {}
                : {
                      images: createAssistantImageAccess({
                          enabled: () =>
                              isLabsFeatureEnabled(
                                  resolvedLabsSettings,
                                  'assistant-media-generation'
                              ),
                          settings: settings.settings,
                          access: assistantAccess,
                          jobs: createMediaGenerationStore(database),
                          media,
                      }),
                      // Video queues a runner job instead of spending inline; demo
                      // instances never run that runner, so the tool stays off there.
                      videos: createAssistantVideoAccess({
                          enabled: async () =>
                              demo === undefined &&
                              (await isLabsFeatureEnabled(
                                  resolvedLabsSettings,
                                  'assistant-media-generation'
                              )),
                          settings: settings.settings,
                          access: assistantAccess,
                          jobs: createMediaGenerationStore(database),
                      }),
                  }),
            ...(settings.webSearch === undefined
                ? {}
                : {
                      web: createAssistantWebAccess({
                          enabled: webSearchEnabled,
                          settings: settings.webSearch.settings,
                          searcher: settings.webSearch.searcher,
                          pages: settings.webSearch.pages,
                          usage: webUsage,
                      }),
                  }),
            dispatch: (request): Promise<Response> => app.handle(request),
            postActionTransaction: createPostActionTransaction(database.sql),
            onError(error) {
                leadership?.recordError()
                localAssistantHadError = true
                settings.onError?.(error)
            },
        })
    }

    /** Signs a bot out of everything it was signed in to, or those whose bot is gone. */
    function forgetBotBrowsers(sessions: ProjectBrowserSessionsStore) {
        const bots = createDotStore(database)
        return async (dot?: { readonly id: string; readonly userId: string }) => {
            const held = await sessions.ofBots()
            for (const { projectId, name } of held) {
                const id = dotOfBrowserSession(name)
                if (
                    id === null ||
                    (dot === undefined ? (await bots.read(id)) !== null : id !== dot.id)
                )
                    continue
                await sessions.deleteAndEnqueuePurge(
                    projectId,
                    name,
                    'sign_out',
                    dot?.userId ?? null
                )
            }
            if (held.length > 0) await browserPurger?.purgePending()
        }
    }
    const dots = assistant && startDots(assistant)
    function startDots(host: NonNullable<PostdotAppOptions['assistant']>) {
        const { now, language, reach, rings, complete } = host.dots ?? {}
        const work = createDotWork({
            guidelines,
            store: createDotStore(database),
            memory: dotMemory,
            settings: host.settings,
            usage: assistantUsageStore,
            ...(now === undefined ? {} : { now }),
            ...(complete === undefined ? {} : { complete }),
        })
        const life = createDotLife({
            database,
            memory: dotMemory,
            work,
            usage: assistantUsageStore,
            settings: host.settings,
            runtime: () => leadership?.current() ?? localAssistant,
            guidelines,
            voice,
            methods,
            ...(now === undefined ? {} : { now }),
            ...(language === undefined ? {} : { language }),
            ...(reach === undefined ? {} : { reach }),
            ...(rings === undefined ? {} : { rings }),
            ...(browserSessions === undefined
                ? {}
                : { forgetBrowser: forgetBotBrowsers(browserSessions) }),
            onError: error => host.onError?.(error),
        })
        host.dots?.onReady?.({ life, work, memory: dotMemory })
        return { life, work }
    }

    const configured = () => assistant?.settings.current() !== undefined
    const cluster = assistant?.cluster
    let localAssistant: AssistantRuntime | undefined
    let localAssistantHadError = false
    const leadership =
        assistant && cluster
            ? createAssistantLeadership({
                  directory: assistant.directory,
                  configured,
                  isLeader: cluster.isLeader,
                  publishAddress: cluster.publishAddress,
                  createRuntime: () => startAssistant(assistant),
              })
            : undefined
    const authenticateToken = createAgentTokenAuthenticator({
        auth,
        oauth: resolvedOAuth,
        access: assistantAccess,
        usage: apiKeyUsage ?? createApiKeyUsageStore(database),
        now: manualStoreOptions?.now,
        onFirstUse: onApiKeyFirstUse,
    })
    const relay =
        cluster && leadership
            ? createAssistantRelay({
                  auth,
                  configured,
                  authSecret: cluster.authSecret,
                  authenticateToken,
                  dispatchSecret: oauthSecurity.cookieSecret,
                  isLeader: cluster.isLeader,
                  state: leadership.state,
                  findAddress: cluster.findAddress,
              })
            : undefined
    const assistantState = async (): Promise<AssistantDiagnosticsState> => {
        if (!configured()) return { configured: false, ready: false, host: 'none' }
        if (relay) return { ...(await relay.diagnostics()), configured: true }
        const ready = localAssistant?.healthy() ?? false
        return {
            configured: true,
            ready,
            ...(!ready ? { reason: 'runtime_unavailable' as const } : {}),
            host: localAssistant === undefined ? 'none' : 'local',
            lastError:
                localAssistant !== undefined && !ready
                    ? 'close'
                    : localAssistantHadError
                      ? 'runtime'
                      : undefined,
        }
    }
    // Set by startAssistant while the shared worker runs; routes wake through it.
    let wakeSharedAssistant: (() => void) | undefined
    // Agentic automations (issue 573 step 2): the runner executes through
    // the live Assistant runtime (leadership or the local one), so manual
    // runs and the scheduler in the server entrypoint share one behaviour.
    const automationStore = automations?.store ?? createAgenticAutomationStore(database)
    const automationRunner = createAutomationRunner({
        store: automationStore,
        usage: assistantUsageStore,
        access: assistantAccess,
        executor: createRuntimeAutomationExecutor({
            runtime: () => leadership?.current() ?? localAssistant,
        }),
        ...(assistant?.onError === undefined ? {} : { onError: assistant.onError }),
        isActive: () => (leadership?.current() ?? localAssistant)?.enabled() === true,
    })
    const app = createDomainApp({
        onAnalyticsCollection,
        onConnectionHealth,
        sharedAssistantWake: () => wakeSharedAssistant?.(),
        automations: {
            store: automationStore,
            runNow: automations?.runNow ?? (input => automationRunner.runNow(input)),
            triggerEvent:
                automations?.triggerEvent ??
                (input => automationRunner.triggerEventAutomations(input)),
        },
        composerAssistStore,
        browserAccess: browserAccessGate,
        browserQueue,
        // Always the resolved store: omitting it would make a Labs save
        // answer editors while the gate kept reading the default.
        browserAccessSettings: resolvedBrowserAccessSettings,
        // Toolbar actions and session starts run through the same browser
        // command as the Assistant, so one access gate covers both.
        ...(assistant?.browser === undefined
            ? {}
            : {
                  browserCommand: async (command: {
                      readonly projectId: string
                      readonly sessionName: string
                      readonly actorUserId: string
                      readonly action: 'navigate' | 'back' | 'forward' | 'reload'
                      readonly url?: string
                  }) =>
                      assistant.browser!(
                          command.projectId,
                          command.sessionName,
                          'studio',
                          command.action,
                          command.url === undefined ? {} : { url: command.url },
                          { actorUserId: command.actorUserId }
                      ),
                  // A start means the page exists, so a still frame makes the
                  // sidecar create or attach the session for real.
                  browserStartSession: async (start: {
                      readonly projectId: string
                      readonly sessionName: string
                      readonly actorUserId: string
                  }) => {
                      await assistant.browser!(
                          start.projectId,
                          start.sessionName,
                          'studio',
                          'screenshot',
                          {},
                          { actorUserId: start.actorUserId }
                      )
                  },
              }),
        ...(browserSessions === undefined ? {} : { browserSessions }),
        ...(browserPurger === undefined ? {} : { browserPurger }),
        ...(browserTabs === undefined ? {} : { browserTabs }),
        ...(browserTabActivated === undefined ? {} : { browserTabActivated }),
        trustedProxies,
        auth,
        database,
        publisher,
        media,
        avatars,
        identityImages,
        identityImageResolver,
        accountOrigins,
        mediaUrlImporter,
        mediaDriveImporter,
        demo,
        mediaPublicDelivery,
        manualStore: manualStoreOptions,
        logging,
        telemetry,
        metrics,
        onWorkScheduled,
        bootstrap,
        allowAdditionalSignups,
        runtime,
        access,
        securitySettings,
        trashSettings,
        errorReporting,
        labsSettings: resolvedLabsSettings,
        ...(gifSettings === undefined ? {} : { gifSettings }),
        ...(channelGifSettings === undefined ? {} : { channelGifSettings }),
        ...(gifClient === undefined ? {} : { gifClient }),
        ...(inboxAssistComplete === undefined ? {} : { inboxAssistComplete }),
        updateSettings,
        ...(updateStatus === undefined ? {} : { updateStatus }),
        ...(usageTelemetry === undefined ? {} : { usageTelemetry }),
        updateNotice,
        browserReadiness,
        lentTabs,
        installationProblems,
        mediaStore,
        mediaDriver,
        diskPaths,
        diagnosticsChecks,
        diagnosticsReport,
        assistantRelay: relay,
        assistantState,
        assistantMemory,
        dotMemory,
        ...(dots === undefined || assistant === undefined
            ? {}
            : {
                  dotRoutes: {
                      auth,
                      ...dots,
                      memory: dotMemory,
                      runtime: () => leadership?.current() ?? localAssistant,
                      settings: assistant.settings,
                      ...(assistant.dots?.language === undefined
                          ? {}
                          : { language: assistant.dots.language }),
                      requiresTwoFactorSetup: userId =>
                          assistantSecuritySettings.requiresTwoFactorSetup(userId),
                  },
              }),
        ...(assistant === undefined ? {} : { assistantSearch }),
        guidelines,
        voice,
        methods,
        personLanguage: assistant?.dots?.language,
        dispatch: (request): Promise<Response> => app.handle(request),
        channelSets,
        imageDesigns,
        linksPage,
        pastPosts,
        linksPageRoutes,
        signatures,
        notifications,
        emailAlerts,
        personalNotifications,
        emailSettings,
        oidcSettings,
        ...(assistant === undefined ? {} : { assistantSettings: assistant.settings }),
        assistantUsageStore,
        ...(assistant?.transcription === undefined
            ? {}
            : { transcriptionSettings: assistant.transcription }),
        ...(webSearchAdministration === undefined ? {} : { webSearch: webSearchAdministration }),
        recovery,
        ...(backups === undefined ? {} : { backups }),
        analytics,
        providerAnalytics,
        taxonomy,
        clientGroups,
        webhooks,
        webhookPrivateDestinations,
        webhookResolveHostname,
        feedResolveHostname,
        sourceResolveHostname,
        sourceOwnOrigins,
        github,
        drive,
        slack,
        notion,
        onSourceChanged,
        ...(dots === undefined
            ? {}
            : {
                  onConnectionLinkConnected: () => {
                      void dots.life.connectedChannels().catch(error => assistant?.onError?.(error))
                  },
              }),
        webhookSender,
        webhookStudioOrigin,
        publicationReplies,
        publicationFirstComments,
        publicationRemoteEdit,
        publicationRemotePin,
        publicationRemoteRemoval,
        blueskyCommentsReader,
        mastodonCommentsReader,
        facebookCommentsReader,
        instagramCommentsReader,
        dailydevCommentsReader,
        devtoCommentsReader,
        mastodonAnalyticsReader,
        facebookAnalyticsReader,
        facebookAnalyticsFetcher,
        instagramAnalyticsReader,
        instagramAnalyticsFetcher,
        blueskyAnalyticsFetcher,
        blueskyAnalyticsTimeoutMs,
        blueskyAnalyticsNow,
        projectChanges,
        userChanges,
        apiKeyUsage,
        agentOnboarding,
        oauth: resolvedOAuth,
        oauthIssuer: oauthSecurity.issuer,
        oauthCookieSecret: oauthSecurity.cookieSecret,
        oauthClientMetadata,
        projectOverviews,
        onboardingChecklist,
        onApiKeyFirstUse,
        onMentionsDelivered,
        discordFetcher,
        telegramFetcher,
        dailydevFetcher,
        devtoFetcher,
        tiktokFetcher,
        ghostFetcher,
        hashnodeFetcher,
        misskeyFetcher,
        composerFetcher,
        redditFetcher,
        mediumFetcher,
        slackFetcher,
        matrixFetcher,
        discourseFetcher,
        pixelfedFetcher,
        lemmyFetcher,
        nostrPublisherOptions,
        threadsFetcher,
        pinterestFetcher,

        micropubFetcher,
        wordpressFetcher,
    }).use(createAuthRoutes(auth))
    // Always mount demo routes so Elysia AOT compiles them into the sealed
    // container binary; when demo mode is off they return 404.
    app.use(createDemoRoutes({ service: demo?.service, auth }))
    if (leadership !== undefined) cluster?.onLeadership(leadership)
    else if (assistant !== undefined && assistant.conversations !== false) {
        localAssistant = startAssistant(assistant)
        assistant.onRuntime?.(localAssistant)
    }
    return app
        .use(
            createOAuthRoutes({
                store: resolvedOAuth,
                now: manualStoreOptions?.now,
                ...(oauthSecurity.issuer === undefined ? {} : { issuer: oauthSecurity.issuer }),
                cookieSecret: oauthSecurity.cookieSecret,
                ...(accountOrigins?.[0] === undefined ? {} : { webOrigin: accountOrigins[0] }),
                clientMetadata: oauthClientMetadata,
            })
        )
        .use(
            createMcpRoutes({
                auth,
                enabled: mcp?.enabled ?? true,
                dispatch: request => app.handle(request),
                labsEnabled: featureId => isLabsFeatureEnabled(resolvedLabsSettings, featureId),
                allowedOrigins: accountOrigins ?? [],
                usage: apiKeyUsage ?? createApiKeyUsageStore(database),
                onFirstUse: onApiKeyFirstUse,
                ...(oauthSecurity.issuer === undefined ? {} : { issuer: oauthSecurity.issuer }),
                dispatchSecret: oauthSecurity.cookieSecret,
                authenticateToken,
            })
        )
        .use(
            createAssistantRoutes({
                auth,
                runtime: () => leadership?.current() ?? localAssistant,
                configured,
                requiresTwoFactorSetup: userId =>
                    assistantSecuritySettings.requiresTwoFactorSetup(userId),
                ...(dots === undefined
                    ? {}
                    : { dots: listener => dots.life.listen(userId => listener(userId)) }),
                browserEnabled: async () =>
                    assistant?.browser !== undefined &&
                    (await browserLabsEnabled()) &&
                    (await browserReadiness()).state === 'connected',
                ...(assistant?.transcription === undefined
                    ? {}
                    : { transcription: assistant.transcription }),
            })
        )
        .use(
            createAssistantPermissionRoutes({
                auth,
                access: assistantAccess,
                permissions: assistantPermissions,
                requiresTwoFactorSetup: userId =>
                    assistantSecuritySettings.requiresTwoFactorSetup(userId),
                inExtension: async (userId, projectId) =>
                    (await lentTabs?.autonomy(userId, projectId)) != null,
            })
        )
        .use(
            createComposerAssistRoutes({
                auth,
                requiresTwoFactorSetup: userId =>
                    assistantSecuritySettings.requiresTwoFactorSetup(userId),
                ...(assistantSettingsService === undefined
                    ? {}
                    : {
                          service: createComposerAssistService({
                              settings: assistantSettingsService,
                              store: composerAssistStore,
                              usage: assistantUsageStore,
                              access: assistantAccess,
                              guidelines: {
                                  effective: (userId, projectId) =>
                                      guidelines.effective(userId, projectId),
                                  channels: projectId => guidelines.channels(projectId),
                              },
                              channelInstruction: async (projectId, channelId) =>
                                  (await composerDueStore.read(projectId, channelId))?.instruction,
                              // Vision alt-text reads the image preview with the person's
                              // own delegated access, like the panel's message images; when
                              // it cannot, the service falls back to filename and context.
                              ...(assistantCredentials && assistant
                                  ? {
                                        loadAltTextImage: async (
                                            userId: string,
                                            projectId: string,
                                            assetId: string
                                        ) => {
                                            const token =
                                                (await assistantCredentials.stored(userId)) ??
                                                (await assistantCredentials.ensure(userId))
                                            const load = await loadAssistantMediaImage(
                                                {
                                                    kind: 'media',
                                                    projectId,
                                                    id: assetId,
                                                    title: '',
                                                },
                                                assistant.origin,
                                                token,
                                                request => app.handle(request)
                                            )
                                            return 'image' in load ? load.image : undefined
                                        },
                                    }
                                  : {}),
                              channels: async (projectId, userId) => {
                                  const listed = await composerChannelStore.listChannels(
                                      projectId,
                                      userId,
                                      { includeActiveProfile: true }
                                  )
                                  return (
                                      listed?.map(channel => ({
                                          id: channel.id,
                                          name: channel.name,
                                          ...(channel.activeProfile === undefined
                                              ? {}
                                              : { profile: channel.activeProfile }),
                                      })) ?? null
                                  )
                              },
                          }),
                      }),
            })
        )
        .use(
            createAssistantBrowserRoutes({
                auth,
                // A person opening the browser themselves needs no model
                // configured (SPEC-022): the configured browser service
                // decides, and the Labs check above gates visibility.
                enabled: () => assistant?.browser !== undefined,
                labsSettings: resolvedLabsSettings,
                ...(gifSettings === undefined ? {} : { gifSettings }),
                ...(gifClient === undefined ? {} : { gifClient }),
                browserAccess: browserAccessGate,
                queue: browserQueue,
                origins: accountOrigins ?? [],
                requiresTwoFactorSetup: userId =>
                    assistantSecuritySettings.requiresTwoFactorSetup(userId),
                initializeAccess: async userId => {
                    await assistantCredentials?.ensure(userId)
                },
                onStudioSubmit: async (userId, projectId, profile, pageUrl) => {
                    const runtime = leadership?.current() ?? localAssistant
                    await runtime?.recordStudioSubmit(userId, projectId, profile, pageUrl)
                },
                ...(assistant?.browser === undefined ? {} : { browser: assistant.browser }),
            })
        )
}
