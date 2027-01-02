import { randomUUID } from 'node:crypto'

import { createAuth, loopbackTwin } from '@postdot/auth'
import { parseErrorReportingDsn } from '@postdot/browser-errors/dsn'
import {
    createCustomHttpTransport,
    createNetworkControlledBinaryFetcher,
    createNetworkControlledFetcher,
} from '@postdot/custom-http'
import {
    createOAuthStore,
    createProjectArchiveStore,
    createProjectSourceStore,
    createMediaDriveImportStore,
    createProjectServiceStore,
    createResourceLifecycleStore,
} from '@postdot/db'
import {
    createFeedStore,
    createNotificationEmailStore,
    createPersonalNotificationStore,
    createPushDeviceStore,
    createWeeklyDigestStore,
    createInstallationBackupBucketStore,
    createInstallationBackupStore,
    createInstallationEmailSettingsStore,
    createBrowserTabStore,
    createPastPostsStore,
    createProjectBrowserAccessStore,
    createProjectBrowserSessionsStore,
    createAgenticAutomationStore,
    createAssistantConnectionsStore,
    createAssistantDueStore,
    createAssistantUsageStore,
    createDotLifeStore,
    createDotStore,
    createMediaGenerationStore,
    createAssistantMemoryStore,
    createAssistantPeopleStore,
    createInstallationAssistantSettingsStore,
    createInstallationTranscriptionSettingsStore,
    createInstallationWebSearchSettingsStore,
    createChannelGifSettingsStore,
    createInstallationGifSettingsStore,
    createPublicationGifStore,
    createInstallationOidcSettingsStore,
    createInstallationProblemsStore,
    createInstallationErrorReportingStore,
    createInstallationLabsSettingsStore,
    createInstallationTrashSettingsStore,
    createInstallationUpdateSettingsStore,
    createInstallationUsageTelemetryStore,
    createUpdateNoticeDismissalsStore,
    createUsageCountsStore,
    createManualStore,
    createSecretCipher,
    initializeStoredSecretKey,
    readPendingRestore,
    resumePendingRestore,
    undoPendingRestore,
} from '@postdot/db'
import {
    createLocalCoordination,
    createPostgresCoordination,
    type InstanceCoordination,
    type PostgresCoordination,
    acquirePostgresInstanceLock,
    closeDatabase,
    closePostgresDatabase,
    createDatabase,
    createPostgresDatabase,
    createAccessStore,
    createAgentOnboardingStore,
    createApiKeyUsageStore,
    createIdentityImageStore,
    createMediaAssetStore,
    createUserAvatarStore,
    createNotificationStore,
    acquireRuntimeQuiescenceLock,
    setDatabaseCommitObserver,
    runMigrations,
    analyzeAppliedMigrationNames,
    type DatabaseHandle,
} from '@postdot/db'
import { createDesignRenderer } from '@postdot/design-renderer'
import { DISCOURSE_MAX_RESPONSE_BYTES } from '@postdot/discourse'
import { LEMMY_MAX_RESPONSE_BYTES } from '@postdot/lemmy'
import { createMastodonThreadReader, createMastodonAnalyticsReader } from '@postdot/mastodon'
import { MEDIUM_MAX_RESPONSE_BYTES } from '@postdot/medium'
import { MICROPUB_MAX_RESPONSE_BYTES } from '@postdot/micropub'
import { MISSKEY_MAX_RESPONSE_BYTES } from '@postdot/misskey'
import { PINTEREST_MAX_RESPONSE_BYTES } from '@postdot/pinterest'
import { PIXELFED_MAX_RESPONSE_BYTES } from '@postdot/pixelfed'
import { THREADS_MAX_RESPONSE_BYTES } from '@postdot/threads'

import { createApp } from './app'
import { initializeInstanceBootstrapGuard } from './bootstrap-token'
import {
    createPostdotConfig,
    createPostdotMaintenanceConfig,
    readMaintenanceSecurity,
    createPostdotTransferConfig,
    defaultMaxMediaObjectBytes,
    type PostdotConfig,
} from './config'
import { designRendererCommand } from './design-renderer'
import { printMaintenanceHelp, runMaintenanceCommand } from './maintenance'
import type { AnalyticsCollectionRuntime } from './modules/analytics/collection-runtime'
import { createAutomationScheduler } from './modules/assistant/automation-runtime'
import { createAssistantBrowser } from './modules/assistant/browser'
import { createBrowserArchivePurger } from './modules/assistant/browser-purge'
import { createAssistantDueRuntime } from './modules/assistant/due-runtime'
import type { AssistantLeadership } from './modules/assistant/leadership'
import { createMediaGenerationRuntime } from './modules/assistant/media-generation-runtime'
import { defaultAssistantInternalUrl } from './modules/assistant/relay'
import type { AssistantRuntime } from './modules/assistant/runtime'
import { createAssistantSettingsService } from './modules/assistant/settings'
import { createTranscriptionSettingsService } from './modules/assistant/transcription'
import { createGoogleVideoAdapter } from './modules/assistant/video-tools'
import { createWebPageFetcher } from './modules/assistant/web-fetch'
import { createWebSearcher, createWebSearchSettingsService } from './modules/assistant/web-search'
import {
    backupJobCommand,
    createChildBackupRunner,
    runBackupJobCommand,
} from './modules/backups/jobs'
import { createBackupService } from './modules/backups/service'
import { serveRestoreInProgress } from './modules/backups/waiting'
import { createDemoService } from './modules/demo/demo-service'
import { createSafeProblemRecorder } from './modules/diagnostics/problem-recorder'
import { createDotReach, type DotReach } from './modules/dots/reach'
import { createDotScheduler } from './modules/dots/work'
import { createPostdotAuthEmailDelivery } from './modules/email/delivery'
import { createEmailSettingsService } from './modules/email/settings'
import { createProjectExportRuntime } from './modules/exports/export-runtime'
import { createStudioFrames, studioPersonReader } from './modules/extension/studio-frame'
import { createFeedFetcher, createFeedRuntime } from './modules/feeds/feed-runtime'
import { createGifSettingsService } from './modules/gif'
import { createGifDownloader, gifDownloadLimits } from './modules/gif/download'
import type { InstanceTopology } from './modules/health/routes'
import { createIdentityImageResolver } from './modules/identity-images/resolver'
import { isLabsFeatureEnabled } from './modules/labs/gate'
import { createDriveMediaImporter } from './modules/media/drive-import'
import { createMediaPublicDelivery } from './modules/media/public-delivery'
import {
    createConfiguredMediaStore,
    createMediaReconciliationRuntime,
    probeConfiguredS3MediaStore,
} from './modules/media/runtime'
import { createMediaUrlImporter } from './modules/media/url-import'
import { createPostdotMetrics } from './modules/metrics/metrics'
import { createEmailChannelAdapter } from './modules/notifications/channels/email-adapter'
import { createMobileChannelAdapter } from './modules/notifications/channels/mobile-adapter'
import { createNtfyChannelAdapter } from './modules/notifications/channels/ntfy-adapter'
import { createNotificationEmailRuntime } from './modules/notifications/email-runtime'
import { createPersonalNotificationRuntime } from './modules/notifications/personal-runtime'
import { createPersonalNotificationSender } from './modules/notifications/personal-sender'
import { createNotificationProjectionRuntime } from './modules/notifications/runtime'
import { createPastPictureCopier } from './modules/past-posts/pictures'
import { createPastPostsRuntime } from './modules/past-posts/runtime'
import { createProjectBrowserAccessGate } from './modules/projects/browser-access'
import { createBrowserSessionQueue } from './modules/projects/browser-queue'
import { COMPOSER_MAX_RESPONSE_BYTES } from './modules/projects/channel-composer-routes'
import { createPublicationFirstCommentService } from './modules/projects/publication-first-comment-service'
import { createPublicationRepliesService } from './modules/projects/publication-replies-service'
import {
    createProjectRealtimeRuntime,
    type DraftChangeSignal,
} from './modules/projects/realtime-runtime'
import type { ConnectionHealthRuntime } from './modules/publishers/connection-health-runtime'
import { createPublisherRuntime } from './modules/publishers/runtime'
import { createOidcSettingsService } from './modules/sign-in/oidc-settings'
import { createGitHubService } from './modules/sources/github'
import { createDriveService } from './modules/sources/google-drive'
import { createNotionService } from './modules/sources/notion'
import { createSlackService } from './modules/sources/slack'
import { createSourceHttpClient } from './modules/sources/source-http'
import { createSourceRuntime } from './modules/sources/source-runtime'
import { createUsagePulseService } from './modules/usage-telemetry/pulse'
import { createUsagePulseRuntime } from './modules/usage-telemetry/runtime'
import { createWebhookDeliveryRuntime } from './modules/webhooks/runtime'
import {
    composeConfirmedReceiptReader,
    createPostPublishCheckSchedulers,
} from './modules/workflow/post-publish-checks'
import { createBuiltInProviderRegistry } from './modules/workflow/providers/registry'
import { createPublicationWorker } from './modules/workflow/worker'
import { createWebAssets } from './plugins/web-assets'
import { createNostrPublisherOptions } from './providers/nostr/options'
import {
    providerPostPublishCheckFactories,
    providerWorkerFactories,
    serverProviders,
} from './providers/registry'
import { createTelegramPersonalAlertAdapter } from './providers/telegram/personal-alert-adapter'
import { createRecoveryService } from './recovery'
import { printReleaseVersion, readReleaseInfo } from './release'
import { createRuntimeStartupSupervisor } from './runtime-startup'
import { registerServingHandle } from './serving'
import {
    createShutdownDependencies,
    createShutdownHandler,
    type MutableShutdownDependencies,
} from './shutdown'
import { waitForStartupDependency, waitForStartupReachability } from './startup-wait'
import { loadStoredSecretKeys, runStoredSecretCommand } from './stored-secret-maintenance'
import { initializeTelemetry } from './telemetry'
import { isTransferCommand, runTransferCommand } from './transfer'
import { createVideoPosterExtractor, createVideoPosterRuntime } from './video-posters'

export type { EmailSettingsResponse, EmailSettingsInput } from './modules/email/settings'
export type {
    AssistantBudgetsInput,
    AssistantBudgetsResponse,
    AssistantUsageResponse,
} from './modules/assistant/usage-routes'
export { createApp } from './app'
export type { PostdotApp } from './app'
export { createPublisherRuntime } from './modules/publishers/runtime'
export type { PublisherRuntimeOptions } from './modules/publishers/runtime'
export type {
    MediaAssetResponse,
    MediaAssetUsageResponse,
    MediaImportSourceResponse,
    MediaImportSourcesResponse,
    MediaDeletionResponse,
    MediaDeletionBatchResponse,
    MediaFinalizeResponse,
    MediaIntentResponse,
    MediaPendingResponse,
    MediaReferenceResponse,
    MediaRepresentationResponse,
    MediaReservationResponse,
    MediaUploadPolicyResponse,
    MediaUploadResponse,
    MediaUrlImportResponse,
} from './modules/media/routes'
export type {
    ChannelProfileShippedPresetSummary,
    ChannelProfileUpgradeStatus,
} from './modules/projects/channel-profile-presets'
export type {
    AuditEventResponse,
    PostCommentResponse,
    ProjectActivityEntryResponse,
    ChannelResponse,
    ChannelListItemResponse,
    ChannelProfileActivationResponse,
    ChannelProfileAssessmentResponse,
    ChannelProfilePresetResponse,
    ChannelProfilePresetsResponse,
    ChannelProfileShippedPresetResponse,
    ChannelProfileStateResponse,
    ChannelProfileUpgradeResponse,
    ChannelProfileVersionResponse,
    DuePublicationResponse,
    PublicationApprovalRequestResponse,
    PostResponse,
    PublicationEditorStateResponse,
    PublisherConnectionResponse,
    PublisherConnectionsResponse,
    ProjectResponse,
    ProjectListItemResponse,
    PublicationResponse,
    PublicationSummaryResponse,
    PublicationSummaryPageResponse,
    PublicationListQuery,
    ProjectCategoryResponse,
    ProjectTagResponse,
    WorkspaceClientResponse,
} from './modules/projects/models'
export type { BlueskyAnalyticsCollectionResponse } from './providers/bluesky/analytics'
export type { DailydevAnalyticsCollectionResponse } from './providers/dailydev/analytics'
export type { DevtoAnalyticsCollectionResponse } from './providers/devto/analytics'
export type { FacebookAnalyticsCollectionResponse } from './providers/facebook/analytics'
export type { InstagramAnalyticsCollectionResponse } from './providers/instagram/analytics'
export type { ProviderAnalyticsObservation } from '@postdot/core'
export type { ProviderAnalyticsObservationPage } from '@postdot/db'
export type {
    EmailAlertPreferenceResponse,
    NotificationContextResponse,
    NotificationInboxResponse,
    NotificationPreferenceResponse,
    NotificationResponse,
} from './modules/projects/notification-models'

async function startServer(config = createPostdotConfig(), options: ProductionMainOptions = {}) {
    // The process signals are handled before the runtime marker exists, so a
    // termination during startup runs the same drain as a running server
    // instead of the platform default disposition. The default disposition
    // would leave the marker behind and block the next start until an
    // operator removes it.
    let runtimeLock: ReturnType<typeof acquireRuntimeQuiescenceLock> | undefined
    let shutdownRequested = false
    const startupAbort = new AbortController()
    const dependencies = createShutdownDependencies(
        () => (runtimeLock === undefined ? true : runtimeLock.release()),
        exitCode => process.exit(exitCode)
    )
    const handleShutdown = createShutdownHandler(dependencies)
    const requestShutdown = (signal: NodeJS.Signals) => {
        shutdownRequested = true
        startupAbort.abort()
        void handleShutdown(signal)
    }
    process.once('SIGINT', () => requestShutdown('SIGINT'))
    process.once('SIGTERM', () => requestShutdown('SIGTERM'))
    process.once('SIGHUP', () => requestShutdown('SIGHUP'))

    // A lost topology lock (connection gone) drains and exits non-zero, so a
    // supervisor restarts this server as a follower instead of letting it run
    // beside the instance that took over.
    const lose = (what: string) => {
        console.error(`[postdot-topology] ${what} lost; stopping this server`)
        shutdownRequested = true
        void handleShutdown('SIGTERM', 1)
    }
    // A restore asked in Studio ends this process; its supervisor starts the one that does it.
    const restart = (reason: string) => {
        console.warn(`[postdot-restore] stopping this server: ${reason}`)
        shutdownRequested = true
        // The next start can tell that this process is gone, so a drain that hangs is cut short.
        setTimeout(() => process.exit(1), restartDrainMs).unref()
        void handleShutdown('SIGTERM', 1)
    }
    const media = config.media.driver
    const waitForS3 = async () => {
        if (media !== 's3') return true
        const reached = await waitForStartupReachability({
            name: 'S3 media storage',
            signal: startupAbort.signal,
            probe: () => probeConfiguredS3MediaStore(config.media),
        })
        return reached.status !== 'aborted'
    }
    if (config.database.engine === 'sqlite') {
        const { fileName } = config.database
        if (!(await waitForS3()) || shutdownRequested) return
        const resumed = await finishPendingRestore(config, fileName)
        const lock = resumed?.lock ?? acquireRuntimeQuiescenceLock(fileName, 'server')
        runtimeLock = lock
        try {
            await startServerWithRuntimeLock(
                config,
                dependencies,
                () => shutdownRequested,
                {
                    coordination: createLocalCoordination(),
                    topology: { engine: 'sqlite', media, instances: 'single' },
                    lose,
                    restart,
                },
                options
            )
        } catch (error) {
            // A restored database this server cannot start on leaves its place to the present one.
            if (readPendingRestore(fileName) !== null) {
                console.error('[postdot-restore] the restored database did not start', error)
                await dependencies.closeDatabase()
                await undoPendingRestore(fileName, error, logRestoreStep)
            }
            lock.release()
            throw error
        }
        return
    }
    const { url: databaseUrl } = config.database
    if (media === 'local') {
        // Local media keeps state on this server: one server per database.
        const locked = await waitForStartupDependency({
            name: 'PostgreSQL',
            signal: startupAbort.signal,
            attempt: () =>
                acquirePostgresInstanceLock(databaseUrl, {
                    onLost: () => lose('The single-server lock'),
                }),
        })
        if (locked.status === 'aborted') return
        const lock = locked.value
        let lockClosed = false
        const closeLock = async () => {
            if (lockClosed) return
            lockClosed = true
            await lock.close()
        }
        dependencies.closeDatabase = closeLock
        if (shutdownRequested) {
            await closeLock()
            return
        }
        try {
            await startServerWithRuntimeLock(
                config,
                dependencies,
                () => shutdownRequested,
                {
                    coordination: createLocalCoordination(),
                    topology: { engine: 'postgres', media, instances: 'single' },
                    lose,
                    closeTopology: closeLock,
                },
                options
            )
        } catch (error) {
            await closeLock()
            throw error
        }
        return
    }
    // PostgreSQL and S3: several servers; one elected leader runs the runtimes.
    const locked = await waitForStartupDependency({
        name: 'PostgreSQL',
        signal: startupAbort.signal,
        attempt: () =>
            acquirePostgresInstanceLock(databaseUrl, {
                shared: true,
                onLost: () => lose('The shared server lock'),
            }),
    })
    if (locked.status === 'aborted') return
    const lock = locked.value
    const coordination = createPostgresCoordination(databaseUrl)
    let topologyClosed = false
    const closeTopology = async () => {
        if (topologyClosed) return
        topologyClosed = true
        try {
            await coordination.close()
        } finally {
            await lock.close()
        }
    }
    dependencies.closeDatabase = closeTopology
    if (shutdownRequested) {
        await closeTopology()
        return
    }
    try {
        if (!(await waitForS3()) || shutdownRequested) {
            await closeTopology()
            return
        }
        await startServerWithRuntimeLock(
            config,
            dependencies,
            () => shutdownRequested,
            {
                coordination,
                assistantCoordination: coordination,
                topology: { engine: 'postgres', media, instances: 'multiple' },
                lose,
                closeTopology,
            },
            options
        )
    } catch (error) {
        await closeTopology()
        throw error
    }
}

interface ServerTopology {
    readonly coordination: InstanceCoordination
    readonly assistantCoordination?: PostgresCoordination
    readonly topology: Omit<InstanceTopology, 'role'>
    readonly lose: (what: string) => void
    /** Ends this process so that the next one finishes a restore (SQLite). */
    readonly restart?: (reason: string) => void
    /** Ends the topology lock or coordination after the database pool closes. */
    readonly closeTopology?: () => Promise<void>
}

const restartDrainMs = 30_000

function logRestoreStep(step: string) {
    console.info(`[postdot-restore] ${step}`)
}

/**
 * Does what the last process was asked to do before it stopped, and answers whoever knocks
 * meanwhile: copying media back can take minutes, and a silent port looks like a dead server.
 */
async function finishPendingRestore(config: PostdotConfig, databaseFilename: string) {
    if (readPendingRestore(databaseFilename) === null) return null
    const waiting = serveRestoreInProgress(config.server.port)
    try {
        return await resumePendingRestore({
            databaseFilename,
            mediaStore: createConfiguredMediaStore(config.media),
            onStep: logRestoreStep,
            onProgress: waiting.report,
        })
    } finally {
        await waiting.stop()
    }
}

async function openConfiguredDatabase(
    database: PostdotConfig['database'],
    closeTopology: (() => Promise<void>) | undefined
): Promise<{ readonly database: DatabaseHandle; readonly close: () => Promise<void> | void }> {
    if (database.engine === 'sqlite') {
        const opened = createDatabase(database.fileName)
        return { database: opened, close: () => closeDatabase(opened) }
    }
    const opened = createPostgresDatabase(database.url, { max: database.poolSize })
    return {
        database: opened,
        close: async () => {
            await closePostgresDatabase(opened)
            await closeTopology?.()
        },
    }
}

interface AssembleProductionAppOptions {
    readonly telemetry: Awaited<ReturnType<typeof initializeTelemetry>>
    readonly shutdownRequested: () => boolean
    readonly recovery: ReturnType<typeof createRecoveryService>
}

/**
 * Assembles the full production app and its background runtimes from an opened
 * database, exactly as the bundled-JS server does before it starts listening.
 * The compiled-binary entry (`aot-entry.ts`) captures this same assembly at
 * build time and serves it at runtime, so both entrypoints freeze and run
 * identical routes.
 */
/** Fifty articles in one answer, with their whole text. */
const maxHistoryResponseBytes = 16 * 1024 * 1024

export async function assembleProductionApp(
    config: PostdotConfig,
    database: DatabaseHandle,
    server: ServerTopology,
    dependencies: MutableShutdownDependencies,
    options: AssembleProductionAppOptions
) {
    const { telemetry, shutdownRequested, recovery } = options
    const { coordination } = server
    const secretKey = await initializeStoredSecretKey(
        database,
        loadStoredSecretKeys(config.security)
    )
    const errorReporting = createInstallationErrorReportingStore(database)
    const seedDsn = config.web.initialErrorReportingDsn
    const usableSeed = seedDsn !== undefined && parseErrorReportingDsn(seedDsn) !== null
    if (seedDsn !== undefined && !usableSeed)
        console.warn('[postdot-error-reporting] Invalid initial Studio DSN ignored')
    await errorReporting.seed(usableSeed ? seedDsn : null)
    const access = createAccessStore(database)
    const installationProblems = createInstallationProblemsStore(database)
    const problemRecorder = createSafeProblemRecorder(
        installationProblems,
        telemetry.otelLogger === null ? {} : { otelLogger: telemetry.otelLogger }
    )
    const notifications = createNotificationStore(database)
    const notificationProjection = createNotificationProjectionRuntime(notifications, {
        onError: error => {
            console.error('[postdot-notifications] projection failed', error)
            problemRecorder.record({
                source: 'worker',
                code: 'notification_projection_error',
                error,
            })
        },
    })
    dependencies.stopNotificationProjection = () => notificationProjection.stop()
    const emailStore = createNotificationEmailStore(database)
    let emailRuntime: ReturnType<typeof createNotificationEmailRuntime> | undefined
    let personalRuntime: ReturnType<typeof createPersonalNotificationRuntime> | undefined
    let personalSender: ReturnType<typeof createPersonalNotificationSender> | undefined
    const personalNotificationStore = createPersonalNotificationStore(database, {
        cipher: createSecretCipher({ domain: 'postdot.personal-notification', ...secretKey }),
        channelIds: ['email', 'ntfy', 'telegram', 'mobile'],
        emailChannelId: 'email',
    })
    const pushDeviceStore = createPushDeviceStore(database, {
        cipher: createSecretCipher({ domain: 'postdot.push', ...secretKey }),
    })
    const weeklyDigestStore = createWeeklyDigestStore(database, {
        channelIds: ['email', 'ntfy', 'telegram', 'mobile'],
        emailChannelId: 'email',
    })
    let webhookRuntime: ReturnType<typeof createWebhookDeliveryRuntime> | undefined
    let rebuildAuth = () => {}
    let assistantRuntime: AssistantRuntime | undefined
    const labsSettings = createInstallationLabsSettingsStore(database, {
        initialEnabledFeatures: config.labs.initialEnabledFeatures,
    })
    /** One identity per process: the scheduler and the runtime share it in due run leases. */
    const assistantInstanceId = randomUUID()
    const assistantDueRuntime = createAssistantDueRuntime({
        store: createAssistantDueStore(database),
        current: () => assistantLeadership?.current() ?? assistantRuntime,
        enabled: async () =>
            config.assistant.browser !== undefined &&
            (await isLabsFeatureEnabled(labsSettings, 'assistant-browser')),
        onError: () => console.error('[postdot-assistant] due publication runtime error'),
        instanceId: assistantInstanceId,
    })
    // Agentic automations (issue 573 step 2): the same leadership runtime
    // executes claimed occurrences; while the assistant is unconfigured a
    // pass claims nothing and due instants coalesce to the next one.
    const automationScheduler = createAutomationScheduler({
        store: createAgenticAutomationStore(database),
        usage: createAssistantUsageStore(database),
        access,
        current: () => assistantLeadership?.current() ?? assistantRuntime,
        enabled: () => assistantSettings.current() !== undefined,
        onError: () => console.error('[postdot-assistant] automation runtime error'),
    })
    // The dots (ADR-117, ADR-118): their memory is kept up to date between their conversations,
    // and somebody looks at what is due and what happened.
    const dotStore = createDotStore(database)
    const dotLife = createDotLifeStore(database)
    const onDotError = () => console.error('[postdot-dots] runtime error')
    let dotReach: DotReach | undefined
    let dotsLife: { readonly sourceReads: () => Promise<void> } | undefined
    let dotScheduler: ReturnType<typeof createDotScheduler> | undefined
    let assistantLeadership: AssistantLeadership | undefined
    const assistantCipher = createSecretCipher({
        domain: 'postdot.installation-assistant',
        ...secretKey,
    })
    const assistantMemoryStore = createAssistantMemoryStore(database)
    const assistantSettings = await createAssistantSettingsService({
        connectionsStore: createAssistantConnectionsStore(database, assistantCipher),
        memoryStore: assistantMemoryStore,
        legacyStore: createInstallationAssistantSettingsStore(database, assistantCipher),
        ...(config.assistant.initial === undefined ? {} : { initial: config.assistant.initial }),
        // Every server rereads the settings; open conversations switch to the new model.
        onChange: () => coordination.publish({ kind: 'assistant-settings' }),
    })
    const transcriptionSettings = await createTranscriptionSettingsService({
        store: createInstallationTranscriptionSettingsStore(
            database,
            createSecretCipher({
                domain: 'postdot.installation-transcription',
                ...secretKey,
            })
        ),
        ...(config.assistant.transcription === undefined
            ? {}
            : { initial: config.assistant.transcription }),
        // Same signal as the assistant settings: every instance rereads both.
        onChange: () => coordination.publish({ kind: 'assistant-settings' }),
    })
    const webSearchSettings = await createWebSearchSettingsService({
        store: createInstallationWebSearchSettingsStore(
            database,
            createSecretCipher({
                domain: 'postdot.installation-web-search',
                ...secretKey,
            })
        ),
        ...(config.assistant.webSearch === undefined
            ? {}
            : { initial: config.assistant.webSearch }),
        // Same signal as the assistant settings: every instance rereads them.
        onChange: () => coordination.publish({ kind: 'assistant-settings' }),
    })
    const webSearch = {
        settings: webSearchSettings,
        searcher: createWebSearcher(),
        // The Assistant never reads this installation's own addresses.
        pages: createWebPageFetcher({
            ownOrigins: [
                config.auth.baseURL,
                config.web.origin,
                ...(config.assistant.internalUrl === undefined
                    ? []
                    : [config.assistant.internalUrl]),
            ],
        }),
    }
    // The GIF picker holds the self-hoster's own provider key, encrypted like every other
    // stored secret, beside the provider it belongs to. Postdot ships no key, so the switch
    // starts off until one is entered.
    const channelGifSettings = createChannelGifSettingsStore(database)
    const gifSettings = await createGifSettingsService({
        store: createInstallationGifSettingsStore(
            database,
            createSecretCipher({
                domain: 'postdot.installation-gif',
                ...secretKey,
            })
        ),
        // Every instance rereads the setting, so a saved key applies without a restart.
        onChange: () => coordination.publish({ kind: 'assistant-settings' }),
    })
    const assistantPeople = createAssistantPeopleStore(
        database,
        createSecretCipher({
            domain: 'postdot.assistant-people',
            ...secretKey,
        })
    )
    const emailSettings = await createEmailSettingsService({
        store: createInstallationEmailSettingsStore(
            database,
            createSecretCipher({
                domain: 'postdot.installation-email',
                ...secretKey,
            })
        ),
        initial: config.email?.smtp,
        // Every instance rereads the settings; the leader replans delivery.
        onChange: () => coordination.publish({ kind: 'email-settings' }),
        deliveryAllowed: () => !recovery.held(),
    })
    const oidcSettings = await createOidcSettingsService({
        store: createInstallationOidcSettingsStore(
            database,
            createSecretCipher({
                domain: 'postdot.installation-oidc',
                ...secretKey,
            })
        ),
        authBaseURL: config.auth.baseURL,
        initial: config.oidc,
        onChange: () => {
            rebuildAuth()
            coordination.publish({ kind: 'sign-in-settings' })
        },
        onDiscoveryError: error => {
            console.error('[postdot-auth] single sign-on discovery failed', error)
            problemRecorder.recordOidcDiscoveryFailure(error)
        },
    })
    emailRuntime = createNotificationEmailRuntime({
        store: emailStore,
        getSmtp: () => (recovery.held() ? undefined : emailSettings.current()),
        transport: emailSettings,
        webOrigin: config.web.origin,
        onDeliveryError: (error, context) => {
            problemRecorder.recordEmailFailure({
                codePrefix: 'notification_email',
                error,
                projectId: context.projectId,
                subjectType: 'publication',
                subjectId: context.publicationId,
            })
        },
        onError: error => {
            problemRecorder.record({
                source: 'email',
                code: 'notification_email_runtime_error',
                error,
            })
        },
    })
    const personalChannelAdapters = new Map([
        [
            'email',
            createEmailChannelAdapter({
                id: 'email',
                getSmtp: () => (recovery.held() ? undefined : emailSettings.current()),
                transport: emailSettings,
            }),
        ],
        ['ntfy', createNtfyChannelAdapter()],
        ['telegram', createTelegramPersonalAlertAdapter()],
        [
            'mobile',
            createMobileChannelAdapter({
                relayUrl: config.push.relayUrl,
                getIdentity: () => pushDeviceStore.getOrCreateInstallationIdentity(),
                rotateInstallationIdentity: registrar =>
                    pushDeviceStore.rotateInstallationIdentity(registrar),
            }),
        ],
    ])
    personalSender = createPersonalNotificationSender({
        store: personalNotificationStore,
        digestStore: weeklyDigestStore,
        adapters: personalChannelAdapters,
        webOrigin: config.web.origin,
        privateDestinations: config.network.privateDestinations,
        pushDevices: pushDeviceStore,
    })
    dotReach = createDotReach({
        store: dotStore,
        life: dotLife,
        notifications: personalNotificationStore,
        sender: personalSender,
        onError: onDotError,
    })
    personalRuntime = createPersonalNotificationRuntime({
        store: personalNotificationStore,
        sender: personalSender,
        digest: { store: weeklyDigestStore },
        onError: error => {
            problemRecorder.record({
                source: 'email',
                code: 'personal_notification_runtime_error',
                error,
            })
        },
    })
    const realtime = createProjectRealtimeRuntime({
        // Projections and webhook delivery are independent wakeups and never reject.
        onProjectsChanged: projectIds => {
            // Projection, email, and webhook delivery are background runtimes: leader only.
            if (!coordination.isLeader()) return
            void notificationProjection.runProjects(projectIds)
            void emailRuntime?.runProjects(projectIds)
            void personalRuntime?.runProjects(projectIds)
            webhookRuntime?.enqueue(projectIds)
            void assistantDueRuntime.wake()
        },
        resolveUserIdsForProjects: projectIds => notifications.listUserIdsForProjects(projectIds),
        onError: error => {
            console.error('[postdot-realtime] post-commit wakeup failed', error)
            problemRecorder.record({
                source: 'worker',
                code: 'realtime_wakeup_error',
                error,
            })
        },
    })
    dependencies.stopRealtime = () => realtime.stop()
    const clearDatabaseCommitObserver = setDatabaseCommitObserver(
        database,
        // Every instance's streams reread the journal after this signal.
        projectIds => coordination.publish({ kind: 'projects', projectIds }),
        error => {
            console.error('[postdot-realtime] post-commit observer failed', error)
            problemRecorder.record({
                source: 'worker',
                code: 'commit_observer_error',
                error,
            })
        }
    )
    dependencies.clearCommitObserver = () => clearDatabaseCommitObserver()
    const resourceLifecycle = createResourceLifecycleStore(database, {
        // Writes in flight on another server are not visible here: wait out an upload.
        cleanupGraceMs:
            server.topology.instances === 'multiple' ? config.media.uploadIntentTtlMs : 0,
    })
    const objectStorage = resourceLifecycle.wrapMedia(createConfiguredMediaStore(config.media))
    const avatars = createUserAvatarStore(database, objectStorage)
    const identityImages = createIdentityImageStore(database)
    const identityImageResolver = createIdentityImageResolver({
        privateDestinations: config.network.privateDestinations,
    })
    const posterExtractor = createVideoPosterExtractor(objectStorage)
    const rendererCommand = designRendererCommand(config.designs.rendererDirectory)
    const designRenderer =
        rendererCommand === null ? undefined : createDesignRenderer({ command: rendererCommand })
    let analyticsCollectionRuntime: AnalyticsCollectionRuntime | undefined
    let projectExportRuntime: ReturnType<typeof createProjectExportRuntime> | undefined
    let pastPostsRuntime: ReturnType<typeof createPastPostsRuntime> | undefined
    let mediaGenerationRuntime: ReturnType<typeof createMediaGenerationRuntime> | undefined
    let connectionHealthRuntime: ConnectionHealthRuntime | undefined
    let feedPollingRuntime: ReturnType<typeof createFeedRuntime> | undefined
    let sourceRefreshRuntime: ReturnType<typeof createSourceRuntime> | undefined
    let posterRuntime: ReturnType<typeof createVideoPosterRuntime> | undefined
    const media = createMediaAssetStore(database, objectStorage, {
        videoPoster: key => posterExtractor.extract(key),
        onVideoReady: (projectId, assetId) => {
            if (!posterExtractor.available) return
            if (coordination.isLeader()) posterRuntime?.enqueue(projectId, assetId)
            else coordination.publish({ kind: 'media' })
        },
        onProcessingFailure: failure => {
            problemRecorder.record({
                source: failure.source,
                code: failure.code,
                message: failure.message,
                projectId: failure.projectId,
                subjectType: 'media',
                subjectId: failure.assetId,
            })
        },
        uploadIntentTtlMs: config.media.uploadIntentTtlMs,
        maxSourceBytes: config.media.maxSourceBytes,
        temporaryVideoRetentionMs: config.media.temporaryVideoRetentionMs,
        deletionGracePeriodMs: config.media.deletionGracePeriodMs,
    })
    posterRuntime = createVideoPosterRuntime({
        pending: async () =>
            await (posterExtractor.available ? await media.listPendingVideoPreviews() : []),
        generate: (projectId, assetId) => media.generateVideoPreviews(projectId, assetId),
        cancel: () => posterExtractor.cancel(),
        onError: (error, item) => {
            problemRecorder.record({
                source: 'media',
                code: 'video_poster_runtime_error',
                error,
                projectId: item.projectId,
                subjectType: 'media',
                subjectId: item.id,
            })
        },
    })
    const mediaPublicDelivery = createMediaPublicDelivery({
        baseURL: config.auth.baseURL,
        signingSecret: config.security.mediaPublicUrlSecret,
        lifetimeMs: config.media.publicUrlLifetimeMs,
    })
    const browserSessions = createProjectBrowserSessionsStore(
        database,
        createSecretCipher({ ...secretKey, domain: 'postdot.project-browser-session' })
    )
    const browserTabs = createBrowserTabStore(database)
    // Who may open a project browser (SPEC-022 PR 5). The environment only
    // seeds the first value; administrators change it at runtime.
    const initialBrowserAccess = config.browserAccess?.initial
    const browserAccessSettings = createProjectBrowserAccessStore(
        database,
        initialBrowserAccess === undefined ? {} : { initial: initialBrowserAccess }
    )
    const browserAccess = createProjectBrowserAccessGate({
        access,
        settings: browserAccessSettings,
        botOwner: async id => (await dotStore.read(id))?.userId ?? null,
    })
    // One queue for the whole process: the assistant tools, the panel socket
    // and the HTTP routes count the same starts.
    const browserQueue = createBrowserSessionQueue()
    // The browser presents in the project scheduling zone (SPEC-022); the
    // shared manual store reads it and the browser service caches the zone.
    const postTrash = createManualStore(database)
    // Demo mode (Track B) never deploys the project browser: a remotely
    // driven browser is the largest abuse surface on a public instance.
    const assistantBrowser =
        config.assistant.browser === undefined || config.demo.enabled
            ? undefined
            : createAssistantBrowser({
                  ...config.assistant.browser,
                  sessions: browserSessions,
                  tabs: browserTabs,
                  // The Assistant's own tools ask the same gate as the panel.
                  authorize: (projectId, actorUserId, session) =>
                      browserAccess.canUse(projectId, actorUserId, session),
                  queue: browserQueue,
                  projectTimeZone: async projectId =>
                      (await postTrash.getProject(projectId))?.timeZone ?? null,
              })
    const browserPurger =
        config.assistant.browser === undefined || config.demo.enabled
            ? undefined
            : createBrowserArchivePurger({
                  sessions: browserSessions,
                  origin: config.assistant.browser.origin,
                  token: config.assistant.browser.token,
                  onError: error => console.error('[postdot-browser] archive purge failed', error),
              })
    // Startup maintenance belongs to the runtime leader (at once when single).
    const reconcileAtStart = async () => {
        if (recovery.held()) return
        await media.reconcile()
        // Interrupted generation submissions park as submit_ambiguous here, on
        // the leader, so a crash never leaves a fenced job to be re-spent.
        await createMediaGenerationStore(database)
            .recoverInterruptedSubmissions({ at: Date.now() })
            .catch(error => {
                console.error('[postdot-media-generation] recovery sweep failed', error)
            })
        await identityImages.cleanupUnreferenced()
        await browserPurger?.purgePending().catch(error => {
            console.error('[postdot-browser] archive purge failed', error)
        })
        await resourceLifecycle.reconcile(objectStorage)
    }
    if (coordination.mode === 'single') await reconcileAtStart()
    const trashSettings = createInstallationTrashSettingsStore(database, {
        initialPostRetentionDays: config.trash.initialPostRetentionDays,
    })
    const updateSettings = createInstallationUpdateSettingsStore(database, {
        initialCheckForUpdates: config.updates.initialCheckForUpdates,
    })
    const updateNotice = createUpdateNoticeDismissalsStore(database)
    // Telemetry pulse (SPEC-024): sends nothing until a release sets an endpoint.
    const usageTelemetrySettings = createInstallationUsageTelemetryStore(database, {
        initialEnabled: config.usageTelemetry.initialEnabled,
    })
    // The release identity cannot change while the process runs; read it once
    // instead of on every pulse preview and send.
    const usagePulseReleaseInfo = readReleaseInfo()
    const usagePulseService = createUsagePulseService({
        settings: usageTelemetrySettings,
        // The composition root knows the shipped providers; the counts store
        // itself names none (ADR-091) and buckets any other contract as other.
        counts: createUsageCountsStore(
            database,
            new Set(serverProviders.map(provider => provider.id))
        ),
        labsSettings,
        doNotTrack: config.usageTelemetry.doNotTrack,
        ...(config.usageTelemetry.endpointOverride === undefined
            ? {}
            : { endpointOverride: config.usageTelemetry.endpointOverride }),
        context: () => ({
            version: usagePulseReleaseInfo.version,
            databaseKind: config.database.engine,
            features: {
                email: emailSettings.current() !== undefined,
                sso: oidcSettings.current() !== undefined,
                assistant: assistantSettings.current() !== undefined,
            },
        }),
    })
    if (usagePulseService.endpointProblem !== null) {
        console.warn(
            `[postdot-usage-pulse] The configured telemetry endpoint ${usagePulseService.endpointProblem}; ` +
                'nothing will be sent. Set POSTDOT_TELEMETRY_ENDPOINT to an https URL without credentials.'
        )
    }
    const usagePulseRuntime = createUsagePulseRuntime(usagePulseService, {
        onError: error => console.error('[postdot-usage-pulse] check failed', error),
    })
    const mediaMaintenance = createMediaReconciliationRuntime(
        {
            reconcile: async () => {
                // Posts past the trash retention are deleted forever first, so the media they
                // held is released in the same pass (ADR-107).
                try {
                    const { postRetentionDays } = await trashSettings.read()
                    await postTrash.purgeExpiredPosts({
                        deletedBefore: Date.now() - postRetentionDays * 24 * 60 * 60 * 1000,
                    })
                } catch (error) {
                    console.error('[postdot-trash] purge failed', error)
                    problemRecorder.record({
                        source: 'worker',
                        code: 'post_trash_purge_error',
                        error,
                    })
                }
                const result = await media.reconcile()
                await avatars.reconcile()
                await identityImages.cleanupUnreferenced()
                await browserPurger?.purgePending().catch(error => {
                    console.error('[postdot-browser] archive purge failed', error)
                })
                await resourceLifecycle.reconcile(objectStorage)
                return result
            },
        },
        {
            onError: error => {
                console.error('[postdot-media] reconciliation failed', error)
                problemRecorder.record({
                    source: 'media',
                    code: 'media_reconciliation_error',
                    error,
                })
            },
        }
    )
    dependencies.stopMediaMaintenance = async () => {
        await posterRuntime?.stop()
        await mediaMaintenance.stop()
        await usagePulseRuntime.stop()
    }
    const email = createPostdotAuthEmailDelivery({
        getSmtp: () => (recovery.held() ? undefined : emailSettings.current()),
        transport: emailSettings,
        webOrigin: config.web.origin,
        onDeliveryError: (kind, error) => {
            console.error(`[postdot-email] ${kind} delivery failed`)
            problemRecorder.recordEmailFailure({
                codePrefix: `auth_email_${kind}`,
                error,
            })
        },
    })
    const allowAdditionalSignups =
        config.environment === 'test' && Bun.env.POSTDOT_E2E_ALLOW_ADDITIONAL_SIGNUPS === 'true'
    const bootstrapGuard = await initializeInstanceBootstrapGuard({
        bootstrap: config.bootstrap,
        database: config.database,
        mediaDirectory: config.media.directory,
        instanceClaimable: (await access.getInstanceState()).state === 'claimable',
    })
    const authOptions = {
        baseURL: config.auth.baseURL,
        secret: config.auth.secret,
        trustedOrigins: studioOrigins(config.web.origin),
        requireEmailVerificationOnInvitation: config.auth.requireEmailVerificationOnInvitation,
        ...email,
        access,
        isOpenSignupAllowed: () => bootstrapGuard.mode === 'open',
        allowAdditionalSignups,
    }
    // Better Auth reads its identity provider once, when an instance is built. Saving the
    // sign-in settings builds a new one behind this stable reference, without a restart;
    // sign-ins in progress live in the database and survive the swap.
    let builtFor = JSON.stringify(oidcSettings.current() ?? null)
    let currentAuth = createAuth(database, { ...authOptions, oidc: oidcSettings.current() })
    if (oidcSettings.current() !== undefined) {
        void oidcSettings.verifyCurrent()
    }
    rebuildAuth = () => {
        const next = JSON.stringify(oidcSettings.current() ?? null)
        if (next === builtFor) return
        builtFor = next
        const activeOidc = oidcSettings.current()
        currentAuth = createAuth(database, { ...authOptions, oidc: activeOidc })
        if (activeOidc !== undefined) {
            void oidcSettings.verifyCurrent()
        }
    }
    const auth = new Proxy({} as typeof currentAuth, {
        get: (_target, key) => Reflect.get(currentAuth, key, currentAuth),
    })
    const mastodonFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
    })
    // Composer reads (custom emoji lists, mention search) run through the same
    // outbound policy; emoji lists can exceed the shared 64 KiB response cap.
    const composerFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
        maxResponseBytes: COMPOSER_MAX_RESPONSE_BYTES,
    })
    const misskeyFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
        // `/api/i` returns pinned notes too and exceeds the 64 KiB default.
        maxResponseBytes: MISSKEY_MAX_RESPONSE_BYTES,
    })
    const pixelfedFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
        // The verified account includes its fields and exceeds the 64 KiB default.
        maxResponseBytes: PIXELFED_MAX_RESPONSE_BYTES,
    })
    const slackFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
    })
    const redditFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
    })
    const mediumFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
        maxResponseBytes: MEDIUM_MAX_RESPONSE_BYTES,
    })
    const matrixFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
    })
    const discourseFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
        // `POST /posts.json` echoes raw and cooked post bodies past the 64 KiB default.
        maxResponseBytes: DISCOURSE_MAX_RESPONSE_BYTES,
    })
    const lemmyFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
        // `GET /api/v3/site` returns the authenticated user's full view past
        // the 64 KiB default.
        maxResponseBytes: LEMMY_MAX_RESPONSE_BYTES,
    })
    const nostrPublisherOptions = createNostrPublisherOptions(config.network.privateDestinations)
    const threadsFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
        maxResponseBytes: THREADS_MAX_RESPONSE_BYTES,
    })
    const pinterestFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
        maxResponseBytes: PINTEREST_MAX_RESPONSE_BYTES,
    })
    const micropubFetcher = createNetworkControlledFetcher({
        privateDestinations: config.network.privateDestinations,
        // A Micropub configuration response can list many syndication targets
        // past the 64 KiB default.
        maxResponseBytes: MICROPUB_MAX_RESPONSE_BYTES,
    })
    const mediaUrlFetcher = createNetworkControlledBinaryFetcher({
        privateDestinations: config.network.privateDestinations,
        // URL imports buffer the upstream response. Larger media uses the streaming PUT.
        maxResponseBytes: Math.min(config.media.maxObjectBytes, defaultMaxMediaObjectBytes) + 1,
    })
    // The GIF download shares the media importer's egress policy: a provider link cannot become
    // a request to a private address.
    const gifMediaFetcher = createNetworkControlledBinaryFetcher({
        privateDestinations: config.network.privateDestinations,
        maxResponseBytes: gifDownloadLimits.maxBytes + 1,
    })
    const mediaUrlImporter = createMediaUrlImporter({
        media,
        fetcher: mediaUrlFetcher,
    })
    const publisher = createPublisherRuntime(database, {
        apiOrigin: config.auth.baseURL,
        webOrigin: config.web.origin,
        publisherEncryptionKey: secretKey.key,
        publisherEncryptionKeyId: secretKey.keyId,
        ...(secretKey.readKeys === undefined
            ? {}
            : { publisherEncryptionReadKeys: secretKey.readKeys }),
        linkedin: config.publishers.linkedin,
        bluesky: config.publishers.bluesky,
        mastodon: { fetcher: mastodonFetcher },
        instagram: { ...config.publishers.instagram, fetcher: mastodonFetcher },
        x: config.publishers.x,
    })
    const carriedOver = await publisher.carryOverLinkedInCommunityManagement()
    if (carriedOver !== undefined && carriedOver > 0) {
        console.info(
            `[postdot-upgrade] LINKEDIN_COMMUNITY_MANAGEMENT turned Community Management on for ${carriedOver} stored LinkedIn application(s)`
        )
    }
    const customHttpTransport = createCustomHttpTransport({
        privateDestinations: config.network.privateDestinations,
    })
    webhookRuntime = createWebhookDeliveryRuntime({
        database,
        cipher: publisher.webhookSecretCipher,
        privateDestinations: config.network.privateDestinations,
        studioOrigin: config.web.origin,
        problems: installationProblems,
        onError: error => {
            console.error('[postdot-webhooks]', error)
            problemRecorder.record({
                source: 'webhook',
                code: 'webhook_runtime_error',
                error,
            })
        },
    })
    const builtInProviderRegistry = createBuiltInProviderRegistry(
        providerWorkerFactories.flatMap(createAdapters =>
            createAdapters({
                publisher,
                fetcher: mastodonFetcher,
                discourseFetcher,
                lemmyFetcher,
                threadsFetcher,
                pinterestFetcher,

                micropubFetcher,
                pixelfedFetcher,
                mediumFetcher,
                nostrPublisherOptions,
            })
        )
    )
    const metricsConfiguration = config.metrics
    const metrics = metricsConfiguration === undefined ? undefined : createPostdotMetrics()
    // Demo mode (Track B): ephemeral isolated workspaces. The in-process
    // handle is bound after `createApp` below; seeding only runs while
    // serving demo sessions, by then the app exists.
    const demoAppHandle: { current?: (request: Request) => Promise<Response> } = {}
    const demoService = config.demo.enabled
        ? createDemoService({
              database,
              access,
              auth,
              handle: request => {
                  if (demoAppHandle.current === undefined) {
                      throw new Error('Demo app is not ready yet')
                  }
                  return demoAppHandle.current(request)
              },
              ttlMs: config.demo.ttlHours * 3_600_000,
              maxWorkspaceMediaBytes: config.demo.maxWorkspaceMediaBytes,
              mediaStore: objectStorage,
              publisherEncryption: { keyId: secretKey.keyId, key: secretKey.key },
              onError: error => console.error('[postdot-demo] cleanup failed', error),
          })
        : undefined
    const isDemoProject = demoService
        ? (projectId: string) => demoService.isDemoProject(projectId)
        : undefined
    const publicationReplies = createPublicationRepliesService({
        database,
        publisher,
        ...(isDemoProject === undefined ? {} : { isDemoProject }),
    })
    const publicationFirstComments = createPublicationFirstCommentService({
        database,
        publisher,
        ...(isDemoProject === undefined ? {} : { isDemoProject }),
    })
    const postPublishChecks = providerPostPublishCheckFactories.flatMap(createChecks =>
        createChecks({ publisher, fetcher: mastodonFetcher })
    )
    const postPublishSchedulers = createPostPublishCheckSchedulers(postPublishChecks)
    const worker = createPublicationWorker({
        publicationGifStore: createPublicationGifStore(database),
        gifDownloader: createGifDownloader({ fetcher: gifMediaFetcher }),
        replies: publicationReplies,
        firstComments: publicationFirstComments,
        readConfirmedReceipt: composeConfirmedReceiptReader(postPublishChecks),
        database,
        publisherStore: publisher.publisherStore,
        publisherCredentialStore: publisher.credentialStore,
        builtInProviderRegistry,
        media,
        customHttpTransport,
        resolveCustomHttpMediaUrl: (mediaReference, context) =>
            mediaPublicDelivery.createUrl({
                projectId: context.projectId,
                assetId: mediaReference.assetId,
                representationId: mediaReference.representationId,
            }),
        resolveBuiltInMediaUrl: (mediaReference, context) =>
            mediaPublicDelivery.createUrl({
                projectId: context.projectId,
                assetId: mediaReference.assetId,
                representationId: mediaReference.representationId,
            }),
        onError: error => {
            console.error('[postdot-workflow] publication worker failed', error)
            problemRecorder.record({
                source: 'worker',
                code: 'publication_worker_error',
                error,
            })
        },
        onRunCompleted: metrics?.observeWorkerRun,
        // Demo publications settle locally with a simulated receipt; no
        // external network is ever contacted for a demo workspace.
        ...(demoService === undefined
            ? {}
            : {
                  simulatePublication: async (input: {
                      readonly projectId: string
                      readonly publicationId: string
                  }) =>
                      (await demoService.isDemoProject(input.projectId))
                          ? {
                                externalId: `demo-${input.publicationId}`,
                                externalUrl: `demo://postdot.demo/publications/${input.publicationId}`,
                            }
                          : null,
              }),
        // Event automations (issue 573 lot 2): a settled failure wakes the
        // project's publication_failed automations. Fire-and-forget so the
        // worker never waits for an agent run.
        onPublicationFailed: event => {
            void automationScheduler.runner
                .triggerEventAutomations({
                    projectId: event.projectId,
                    eventKind: 'publication_failed',
                    eventId: `${event.publicationId}:${event.jobId}`,
                    summary: `Publication ${event.publicationId} failed to publish.`,
                    payload: {
                        publicationId: event.publicationId,
                        error: event.errorMessage ?? '',
                    },
                })
                .catch(() => undefined)
        },
    })
    metrics?.bindScheduler(worker.scheduler)
    // Backups made from Studio (SPEC-029). PostgreSQL has its own tools, and Studio says so.
    const backups = createBackupService({
        databaseFilename: config.database.engine === 'sqlite' ? config.database.fileName : null,
        mediaInBucket: config.media.driver === 's3',
        store: createInstallationBackupStore(database),
        bucketStore: createInstallationBackupBucketStore(
            database,
            createSecretCipher({ domain: 'postdot.installation-backup-bucket', ...secretKey })
        ),
        ...(config.media.driver === 's3' && config.media.s3 !== undefined
            ? { mediaBucket: config.media.s3 }
            : {}),
        runJob: createChildBackupRunner(),
        ...(server.restart === undefined ? {} : { stopServer: server.restart }),
        automaticAllowed: () => !recovery.held() && !config.demo.enabled,
        inUse: async () => (await access.listInstanceMemberships()).length > 0,
        onNotified: userIds => realtime.publishUsers(userIds),
        onError: error => {
            console.error('[postdot-backup] backup failed', error)
            problemRecorder.record({ source: 'storage', code: 'backup_failed', error })
        },
    })
    dependencies.stopWorker = async () => {
        await backups.stop()
        await demoService?.stopReaper().catch(() => {})
        await assistantBrowser?.flushTabs?.().catch(() => {})
        await assistantDueRuntime.stop()
        await automationScheduler.stop()
        await dotScheduler?.stop()
        await assistantLeadership?.stop()
        await assistantRuntime?.close()
        await Promise.all([worker.stop(), ...postPublishSchedulers.map(check => check.stop())])
        await analyticsCollectionRuntime?.stop()
        await mediaGenerationRuntime?.stop()
        await projectExportRuntime?.stop()
        await pastPostsRuntime?.stop()
        await connectionHealthRuntime?.stop()
        await feedPollingRuntime?.stop()
        await sourceRefreshRuntime?.stop()
        await emailRuntime?.stop()
        await personalRuntime?.stop()
        await webhookRuntime?.stop()
    }
    const assistantCoordination = server.assistantCoordination
    const assistantInternalUrl = () =>
        config.assistant.internalUrl ?? defaultAssistantInternalUrl(config.server.port)
    // Archive requests are written by the leader, straight into the media store.
    projectExportRuntime = createProjectExportRuntime({
        database,
        store: createProjectArchiveStore(database),
        media: objectStorage,
        onError: (error, context) => {
            console.error('[postdot-export] archive build failed', context.exportId ?? '', error)
            problemRecorder.record({
                source: 'worker',
                code: 'project_export_error',
                error,
            })
        },
    })
    // Past posts are read by the leader, one page at a time (SPEC-030).
    const pastPictures = createPastPictureCopier({ media, fetcher: mediaUrlFetcher })
    pastPostsRuntime = createPastPostsRuntime({
        store: createPastPostsStore(database),
        access,
        publisher,
        pictures: pastPictures,
        fetcher: createNetworkControlledFetcher({
            privateDestinations: config.network.privateDestinations,
            maxResponseBytes: maxHistoryResponseBytes,
        }),
        onError: (error, context) => {
            console.error('[postdot-past-posts] import interrupted', error)
            problemRecorder.record({
                source: 'worker',
                code: 'past_posts_error',
                error,
                ...(context.projectId === undefined ? {} : { projectId: context.projectId }),
            })
        },
    })
    // AI video generation (Track A3): the leader claims queued jobs, polls the
    // provider, and ingests clips. Started only outside demo mode (below).
    mediaGenerationRuntime = createMediaGenerationRuntime({
        jobs: createMediaGenerationStore(database),
        media,
        adapter: createGoogleVideoAdapter({}),
        enabled: () => isLabsFeatureEnabled(labsSettings, 'assistant-media-generation'),
        resolveApiKey: connectionId => {
            const active = assistantSettings.current()
            if (active === undefined) return undefined
            const connection =
                connectionId === null
                    ? (active.connections.find(candidate => candidate.provider === 'google') ??
                      undefined)
                    : active.connections.find(candidate => candidate.id === connectionId)
            return connection?.provider === 'google' ? connection.apiKey : undefined
        },
        onError: (error, context) => {
            console.error('[postdot-media-generation] job failed', context.jobId ?? '', error)
            problemRecorder.record({
                source: 'worker',
                code: 'media_generation_error',
                error,
            })
        },
    })
    // Feeds are polled by the leader like every other runtime, through the same
    // egress policy as assistant web reads. The store answers the switches, so an
    // installation or a project that turned feeds off costs one query per tick.
    feedPollingRuntime = createFeedRuntime({
        store: createFeedStore(database),
        fetcher: createFeedFetcher(),
        // Event automations (issue 573 lot 2): a newly ingested item wakes
        // the project's feed_item automations. Fire-and-forget so polling
        // never waits for an agent run.
        onItemIngested: event => {
            void automationScheduler.runner
                .triggerEventAutomations({
                    projectId: event.projectId,
                    eventKind: 'feed_item',
                    eventId: event.itemId,
                    summary: `New item in a project feed: ${event.title}`,
                    payload: {
                        feedId: event.feedId,
                        title: event.title,
                        link: event.link,
                        summary: event.summary ?? '',
                    },
                })
                .catch(() => undefined)
        },
        onError: (error, context) => {
            console.error('[postdot-feeds] feed poll failed', context.feedId ?? '', error)
            problemRecorder.record({
                source: 'worker',
                code: 'feed_poll_error',
                error,
            })
        },
    })
    const sourceOwnOrigins = [
        config.auth.baseURL,
        config.web.origin,
        ...(config.assistant.internalUrl === undefined ? [] : [config.assistant.internalUrl]),
    ]
    const services = createProjectServiceStore(
        database,
        createSecretCipher({ domain: 'postdot.project-service', ...secretKey })
    )
    const github = createGitHubService(services, { ownOrigins: sourceOwnOrigins })
    const drive = createDriveService(services, {
        ownOrigins: sourceOwnOrigins,
        apiOrigin: config.auth.baseURL,
        webOrigin: config.web.origin,
    })
    const slack = createSlackService(services, { ownOrigins: sourceOwnOrigins })
    const notion = createNotionService(services, {
        ownOrigins: sourceOwnOrigins,
        apiOrigin: config.auth.baseURL,
        webOrigin: config.web.origin,
    })
    sourceRefreshRuntime = createSourceRuntime({
        github,
        drive,
        slack,
        notion,
        store: createProjectSourceStore(database),
        http: createSourceHttpClient({ ownOrigins: sourceOwnOrigins }),
        mediaAssets: media,
        mediaStore: objectStorage,
        onSourceFinished: () => {
            void dotsLife?.sourceReads().catch(onDotError)
        },
        onError: (error, context) => {
            console.error('[postdot-sources] source refresh failed', context.sourceId ?? '', error)
            problemRecorder.record({
                source: 'worker',
                code: 'source_refresh_error',
                error,
            })
        },
    })
    const mediaDriveImporter = createDriveMediaImporter({
        media,
        drive,
        store: createMediaDriveImportStore(database),
        ...(demoService === undefined
            ? {}
            : {
                  quota: {
                      exceedsWorkspaceQuota: demoService.exceedsWorkspaceMediaQuota,
                      withWorkspaceQuota: demoService.withWorkspaceQuota,
                  },
              }),
    })
    const baseApp = createApp({
        github,
        drive,
        mediaDriveImporter,
        slack,
        notion,
        onSourceChanged: () => sourceRefreshRuntime?.nudge(),
        sourceOwnOrigins,
        onAnalyticsCollection: runtime => {
            analyticsCollectionRuntime = runtime
        },
        onConnectionHealth: runtime => {
            connectionHealthRuntime = runtime
        },
        browserAccessSettings,
        browserQueue,
        trustedProxies: config.network.trustedProxies,
        webhookPrivateDestinations: config.network.privateDestinations,
        browserPrivateDestinations: config.network.privateDestinations,
        publicationReplies,
        publicationFirstComments,
        pastPosts: {
            pictures: pastPictures,
            wake: () => pastPostsRuntime?.wake(),
            enabled: !config.demo.enabled,
        },
        ghostFetcher: mastodonFetcher,
        hashnodeFetcher: mastodonFetcher,
        wordpressFetcher: mastodonFetcher,
        misskeyFetcher,
        composerFetcher,
        pixelfedFetcher,
        redditFetcher,
        mediumFetcher,
        slackFetcher,
        matrixFetcher,
        discourseFetcher,
        lemmyFetcher,
        threadsFetcher,
        pinterestFetcher,
        nostrPublisherOptions,

        micropubFetcher,
        mastodonCommentsReader: createMastodonThreadReader({ fetcher: mastodonFetcher }),
        mastodonAnalyticsReader: createMastodonAnalyticsReader({ fetcher: mastodonFetcher }),
        recovery,
        backups: { service: backups, address: new URL(config.web.origin).host },
        auth,
        database,
        publisher,
        media,
        avatars,
        identityImages,
        identityImageResolver,
        accountOrigins: [config.web.origin, config.auth.baseURL],
        oauthIssuer: new URL(config.auth.baseURL).origin,
        oauthCookieSecret: config.auth.secret,
        mcp: { enabled: config.mcp.enabled },
        trashSettings,
        errorReporting,
        labsSettings,
        gifSettings,
        channelGifSettings,
        updateSettings,
        usageTelemetry: {
            settings: usageTelemetrySettings,
            service: usagePulseService,
            doNotTrack: config.usageTelemetry.doNotTrack,
        },
        updateNotice,
        browserService: config.demo.enabled ? undefined : config.assistant.browser,
        ...(demoService === undefined ? {} : { demo: { service: demoService } }),
        browserSessions,
        browserTabs,
        ...(assistantBrowser === undefined
            ? {}
            : {
                  // Activating a tab record switches the live page to the
                  // tab URL in the set's named session. When a popup for
                  // that URL is still live the sidecar switches to it
                  // without navigating, so its state and opener link
                  // survive; otherwise it navigates the current page. The
                  // assistant actor needs no Studio lease, so this never
                  // fails NOT_TAKEN; under an active human lease the
                  // sidecar refuses with BROWSER_TAKEN, which the route
                  // reports as a failed materialization instead of
                  // swallowing it here.
                  browserTabActivated: (projectId, sessionName, tab, actorUserId) =>
                      assistantBrowser(
                          projectId,
                          sessionName,
                          'assistant',
                          'activatePage',
                          { url: tab.url },
                          { actorUserId }
                      ).then(() => undefined),
              }),
        ...(browserPurger === undefined ? {} : { browserPurger }),
        assistant: {
            settings: assistantSettings,
            transcription: transcriptionSettings,
            webSearch,
            people: assistantPeople,
            directory: config.assistant.directory,
            instanceId: assistantInstanceId,
            ...(assistantBrowser === undefined ? {} : { browser: assistantBrowser }),
            origin: config.auth.baseURL,
            ...(assistantCoordination === undefined
                ? {}
                : {
                      cluster: {
                          authSecret: config.auth.secret,
                          isLeader: assistantCoordination.isLeader,
                          publishAddress: () =>
                              assistantCoordination.publishAssistantAddress(assistantInternalUrl()),
                          findAddress: assistantCoordination.readAssistantAddress,
                          onLeadership: (leadership: AssistantLeadership) => {
                              assistantLeadership = leadership
                          },
                      },
                  }),
            onRuntime: runtime => {
                assistantRuntime = runtime
            },
            dots: {
                reach: async (dot, lineId, at) => dotReach?.reach(dot, lineId, at),
                rings: async dot => (await dotReach?.rings(dot)) ?? [],
                language: userId => personalNotificationStore.resolveUserLanguage(userId),
                onReady: ({ life, work, memory }) => {
                    dotsLife = life
                    dotScheduler = createDotScheduler({
                        memory,
                        work,
                        promises: () => life.reminders(),
                        look: async () => {
                            await life.pass()
                            await dotReach?.pass()
                        },
                        onError: onDotError,
                    })
                },
            },
            onError: () => console.error('[postdot-assistant] conversation runtime error'),
        },
        mediaUrlImporter,
        mediaPublicDelivery,
        logging: config.logging,
        telemetry: {
            tracing: telemetry.tracerProvider !== null,
            status: telemetry.status,
            ...(telemetry.otelLogger === null ? {} : { logger: telemetry.otelLogger }),
        },
        ...(metrics === undefined || metricsConfiguration === undefined
            ? {}
            : {
                  metrics: {
                      registry: metrics.registry,
                      bearerToken: metricsConfiguration.bearerToken,
                  },
              }),
        onWorkScheduled: () => coordination.publish({ kind: 'work' }),
        bootstrap: bootstrapGuard,
        access,
        installationProblems,
        mediaStore: objectStorage,
        ...(designRenderer === undefined ? {} : { designRenderer }),
        mediaDriver: config.media.driver,
        diskPaths: {
            ...(config.database.engine === 'sqlite'
                ? { sqliteFileName: config.database.fileName }
                : {}),
            ...(config.media.driver === 'local'
                ? { localMediaDirectory: config.media.directory }
                : {}),
        },
        allowAdditionalSignups,
        notifications,
        emailSettings,
        oidcSettings,
        emailAlerts: { store: emailStore, available: () => emailSettings.current() !== undefined },
        personalNotifications: {
            store: personalNotificationStore,
            digest: weeklyDigestStore,
            refreshDigestSchedule: () => void personalRuntime?.replan(),
            sender: personalSender,
            adapters: personalChannelAdapters,
            emailChannelId: 'email',
            emailAvailable: () => emailSettings.current() !== undefined,
            pushDevices: pushDeviceStore,
            isInstanceAdmin: userId => access.isInstanceAdmin(userId),
        },
        projectChanges: {
            ...realtime.hub,
            // Draft viewers may be connected to another instance.
            publishDraftChange: change =>
                coordination.publish({
                    kind: 'draft',
                    change: change as unknown as Readonly<Record<string, unknown>>,
                }),
        },
        userChanges: realtime.userHub,
        onMentionsDelivered: userIds => realtime.userHub.publishMentionsChanged?.(userIds),
        apiKeyUsage: createApiKeyUsageStore(database),
        agentOnboarding: createAgentOnboardingStore(database),
        // A key's first call confirms a quick-start connection in Studio at once.
        // The signal is process-local like draft changes; the durable usage row
        // behind it stays readable from every instance through the API.
        onApiKeyFirstUse: use =>
            realtime.userHub.publishApiKeyUsed?.({
                userId: use.ownerUserId,
                keyId: use.keyId,
                clientName: use.clientName,
                firstUsedAt: use.firstUsedAt,
                lastUsedAt: use.lastUsedAt,
            }),
        runtime: {
            recovery,
            topology: () => ({
                ...server.topology,
                role: coordination.isLeader() ? ('leader' as const) : ('follower' as const),
            }),
            scheduler: worker.scheduler,
            mediaMaintenance,
            notifications: notificationProjection,
        },
    })
    if (demoService !== undefined) {
        demoAppHandle.current = request => baseApp.handle(request)
    }
    const app =
        config.environment === 'production' && config.web.enabled
            ? baseApp.use(
                  await createWebAssets(
                      config.web.assetsDirectory,
                      errorReporting,
                      createStudioFrames({
                          store: createOAuthStore(database),
                          secret: config.auth.secret,
                          personOf: studioPersonReader(auth),
                      })
                  )
              )
            : baseApp
    dependencies.stopServer = () => app.stop()

    const reloadAssistantSettings = async (notifyStatus = false) => {
        await Promise.all([
            assistantSettings.reload(),
            transcriptionSettings.reload(),
            webSearchSettings.reload(),
        ])
        if (shutdownRequested()) return
        assistantLeadership?.acquired()
        await (assistantLeadership?.current() ?? assistantRuntime)?.reconfigure(notifyStatus)
    }
    return {
        app,
        reconcileAtStart,
        reloadAssistantSettings,
        notificationProjection,
        worker,
        postPublishSchedulers,
        posterRuntime,
        emailRuntime,
        personalRuntime,
        webhookRuntime,
        projectExportRuntime,
        pastPostsRuntime,
        mediaGenerationRuntime,
        feedPollingRuntime,
        sourceRefreshRuntime,
        assistantDueRuntime,
        automationScheduler,
        dotScheduler,
        usagePulseRuntime,
        mediaMaintenance,
        demoService,
        problemRecorder,
        realtime,
        oidcSettings,
        emailSettings,
        rebuildAuth: () => rebuildAuth(),
        backups,
        getAnalyticsCollectionRuntime: () => analyticsCollectionRuntime,
        getConnectionHealthRuntime: () => connectionHealthRuntime,
        getAssistantLeadership: () => assistantLeadership,
    }
}

export type AssembledProductionApp = Awaited<ReturnType<typeof assembleProductionApp>>

async function startServerWithRuntimeLock(
    config: ReturnType<typeof createPostdotConfig>,
    dependencies: MutableShutdownDependencies,
    shutdownRequested: () => boolean,
    server: ServerTopology,
    runOptions: ProductionMainOptions
) {
    // A signal that lands during synchronous startup cannot run its handler
    // until the event loop turns: delivery waits for a macrotask turn, so
    // microtask awaits in between still read a stale flag. Yield to the
    // macrotask queue before every startup decision gated on the flag, so a
    // stop sent any time after the runtime lock was acquired keeps the next
    // step — opening the database, starting runtimes, or serving — from
    // running at all.
    const letPendingTerminationRun = async () => {
        await new Promise(resolve => setTimeout(resolve, 0))
    }
    const telemetryReady = initializeTelemetry()
    dependencies.flushTelemetry = async () => (await telemetryReady).shutdown()
    const telemetry = await telemetryReady
    await letPendingTerminationRun()
    if (shutdownRequested()) return
    const { coordination } = server
    const resumeRuntimes: { current?: () => Promise<void> } = {}
    // Recovery holds are written by the SQLite restore command; PostgreSQL is
    // restored with its own tooling and never starts in a recovery hold.
    const recovery = createRecoveryService(
        config.database.engine === 'sqlite' ? config.database.fileName : null,
        () => {
            const resume = resumeRuntimes.current
            if (resume !== undefined) {
                void resume().catch(error =>
                    console.error('[postdot-recovery] runtime resume failed', error)
                )
            }
        }
    )
    const opened = await openConfiguredDatabase(config.database, server.closeTopology)
    const database = opened.database
    dependencies.closeDatabase = opened.close
    const migrations = await runMigrations(database, config.database.migrationsDirectory)
    if (migrations.newer.length > 0) {
        // Expand/contract: an older server keeps running on an expanded schema.
        console.warn(
            `[postdot-migrations] the database has migrations from a newer release: ${migrations.newer.join(', ')}`
        )
    }
    const assembled = await assembleProductionApp(config, database, server, dependencies, {
        telemetry,
        shutdownRequested,
        recovery,
    })
    // Everything was read from the database: a restore that led here is over.
    await assembled.backups.concludeRestore()
    runOptions.onAssembled?.(assembled.app)
    const { app } = assembled
    // Start runtimes together, then recheck shutdown after their async setup.
    resumeRuntimes.current = async () => {
        // Demo mode (Track B): outbound background runtimes never start on a
        // public demo instance — no feed polling, analytics collection,
        // post-publish checks, connection-health polling, webhook delivery
        // or telemetry pulses leave the demo server.
        const outboundEnabled = !config.demo.enabled
        if (outboundEnabled) assembled.webhookRuntime.start()
        if (outboundEnabled) assembled.getAnalyticsCollectionRuntime()?.start()
        void assembled.projectExportRuntime
            ?.start()
            .catch(error => console.error('[postdot-export] runtime start failed', error))
        if (outboundEnabled)
            void assembled.pastPostsRuntime
                ?.start()
                .catch(error => console.error('[postdot-past-posts] start failed', error))
        if (outboundEnabled)
            void assembled.mediaGenerationRuntime
                ?.start()
                .catch(error =>
                    console.error('[postdot-media-generation] runtime start failed', error)
                )
        if (outboundEnabled) assembled.getConnectionHealthRuntime()?.start()
        if (outboundEnabled) assembled.feedPollingRuntime.start()
        if (outboundEnabled)
            void assembled.sourceRefreshRuntime
                .start()
                .catch(error => console.error('[postdot-sources] start failed', error))
        if (outboundEnabled) assembled.usagePulseRuntime.start()
        void assembled.demoService
            ?.startReaper()
            .catch(error => console.error('[postdot-demo] reaper start failed', error))
        assembled.assistantDueRuntime.start()
        assembled.automationScheduler.start()
        assembled.dotScheduler?.start()
        void assembled.backups
            .start()
            .catch(error => console.error('[postdot-backup] schedule start failed', error))
        await Promise.all([
            assembled.worker.start(),
            // A startup retry must not restart a scheduler that already started.
            ...(outboundEnabled
                ? assembled.postPublishSchedulers.map(check =>
                      check.state === 'idle' ? check.start() : Promise.resolve()
                  )
                : []),
            assembled.mediaMaintenance.start(),
            assembled.posterRuntime.start(),
            assembled.emailRuntime.start(),
            assembled.personalRuntime.start(),
        ])
    }
    // A transient startup failure (for example S3 refusing a connection during
    // a rollout) must not leave a leader idle forever: retry with backoff
    // while this process leads, and cancel cleanly on shutdown or loss. The
    // attempt is safe to rerun after a partial failure because every runtime
    // start is guarded against double-starting.
    const runtimeStartup = createRuntimeStartupSupervisor({
        isActive: () => !shutdownRequested() && coordination.isLeader(),
        start: async () => {
            await letPendingTerminationRun()
            if (shutdownRequested()) return
            // Several servers reconcile at startup on the leader; a single
            // server already reconciled during assembly.
            if (coordination.mode === 'multiple') await assembled.reconcileAtStart()
            if (!(coordination.mode === 'single' && recovery.held())) {
                await resumeRuntimes.current?.()
            }
            await letPendingTerminationRun()
            if (shutdownRequested()) return
            assembled.notificationProjection.start()
        },
        onFailure: (error, attempt, delayMs) => {
            if (delayMs === null) {
                console.error(`[postdot-runtime] start failed after ${attempt} attempt(s)`, error)
            } else {
                console.error(
                    `[postdot-runtime] start failed (attempt ${attempt}); retrying in ${delayMs}ms`,
                    error
                )
            }
        },
    })
    dependencies.cancelRuntimeStartup = () => runtimeStartup.stop()
    await coordination.subscribe({
        signal: signal => {
            const leader = coordination.isLeader()
            switch (signal.kind) {
                case 'projects':
                    void assembled.realtime.publish(signal.projectIds)
                    break
                case 'work':
                    if (leader) void assembled.worker.replan()
                    break
                case 'media':
                    if (leader) void assembled.posterRuntime.rescan()
                    break
                case 'email-settings':
                    void assembled.emailSettings
                        .reload()
                        .then(() =>
                            coordination.isLeader()
                                ? Promise.all([
                                      assembled.emailRuntime.replan(),
                                      assembled.personalRuntime.replan(),
                                  ])
                                : undefined
                        )
                        .catch(error => {
                            console.error('[postdot-email] settings reload failed', error)
                            assembled.problemRecorder.record({
                                source: 'email',
                                code: 'email_settings_reload_failed',
                                error,
                            })
                        })
                    break
                case 'assistant-settings':
                    void assembled.reloadAssistantSettings(true).catch(() => {
                        assembled.getAssistantLeadership()?.recordError()
                        console.error('[postdot-assistant] settings reload failed')
                    })
                    break
                case 'sign-in-settings':
                    void assembled.oidcSettings
                        .reload()
                        .then(assembled.rebuildAuth)
                        .catch(error => {
                            console.error('[postdot-auth] sign-in settings reload failed', error)
                            assembled.problemRecorder.record({
                                source: 'sign_in',
                                code: 'oidc_settings_reload_failed',
                                error,
                            })
                        })
                    break
                case 'draft':
                    assembled.realtime.hub.publishDraftChange?.(
                        signal.change as unknown as DraftChangeSignal
                    )
                    break
            }
        },
        // Reconnects and the periodic safety pass recover missed notifications.
        resync: async () => {
            if (shutdownRequested()) return
            assembled.realtime.wakeAll()
            const work: Promise<unknown>[] = [
                assembled.oidcSettings.reload().then(assembled.rebuildAuth),
                assembled.reloadAssistantSettings(),
                assembled.emailSettings.reload().then(() => {
                    if (coordination.isLeader() && !shutdownRequested())
                        return Promise.all([
                            assembled.emailRuntime.replan(),
                            assembled.personalRuntime.replan(),
                        ])
                }),
            ]
            if (coordination.isLeader()) {
                work.push(
                    assembled.notificationProjection.runNow(),
                    assembled.personalRuntime.runNow(),
                    assembled.worker.replan()
                )
                work.push(assembled.webhookRuntime.dispatchAll())
                work.push(assembled.posterRuntime.rescan())
            }
            const results = await Promise.allSettled(work)
            const failures = results.flatMap(result =>
                result.status === 'rejected' ? [result.reason] : []
            )
            if (failures.length) throw new AggregateError(failures, 'Coordination recovery failed')
        },
    })
    const topologyLabel =
        server.topology.instances === 'single'
            ? 'single server process'
            : 'several server processes (leader-elected runtimes)'
    console.info(
        `[postdot-topology] ${server.topology.engine} database, ${server.topology.media} media, ` +
            `${topologyLabel}`
    )
    if (coordination.mode === 'single') {
        // One server: it leads at once. Runtimes start under supervision in
        // the background, so serving is never blocked on a transient
        // dependency; /ready reports the truth until they have started.
        coordination.lead({ acquired: () => {}, lost: () => server.lose('Runtime leadership') })
        // A termination received during startup must not start a runtime that is
        // already draining, and must not start serving.
        await letPendingTerminationRun()
        if (shutdownRequested()) return
        if (recovery.held())
            console.warn('[postdot-recovery] inspection only; resume from installation settings')
        void runtimeStartup.start()
    } else {
        // Several servers: every one serves; the elected leader runs the runtimes.
        coordination.lead({
            acquired: () => {
                console.info('[postdot-topology] this server now leads the background runtimes')
                assembled.getAssistantLeadership()?.acquired()
                void runtimeStartup.start()
            },
            lost: () => {
                runtimeStartup.stop()
                server.lose('Runtime leadership')
            },
        })
        if (shutdownRequested()) return
    }
    // Yield so a termination that queued behind synchronous startup runs
    // its handler before the server starts serving.
    await letPendingTerminationRun()
    if (shutdownRequested()) return
    app.listen({
        port: config.server.port,
        // The API body guard and dedicated binary routes still enforce smaller limits.
        maxRequestBodySize: Math.max(128 * 1024 * 1024, config.media.maxObjectBytes),
    })
    registerServingHandle(app.server)
    // Planner statistics for tables the startup migrations touched refresh
    // in the background after listening: never a startup blocker, never a
    // full-database ANALYZE. Skipped tables (role is not the owner) are
    // named in warnings so an operator can run ANALYZE as the owner.
    if (
        config.database.engine === 'postgres' &&
        config.database.analyzeAfterMigrations &&
        migrations.applied.length > 0
    ) {
        const analyzeStartedAt = Date.now()
        void analyzeAppliedMigrationNames(
            database,
            migrations.applied,
            config.database.migrationsDirectory
        )
            .then(result => {
                console.info(
                    `[postdot-migrations] refreshed planner statistics for ${result.analyzed.length} tables in ${Date.now() - analyzeStartedAt} ms`
                )
                for (const skipped of result.skipped) {
                    console.warn(
                        `[postdot-migrations] did not analyze ${skipped}: the connecting role is not the table owner; run ANALYZE as the owner`
                    )
                }
            })
            .catch(error => {
                console.warn(
                    `[postdot-migrations] background planner statistics refresh failed after ${Date.now() - analyzeStartedAt} ms`,
                    error
                )
            })
    }
}
export interface ProductionMainOptions {
    /**
     * Receives the assembled app before the server starts listening. The
     * compiled-binary entry uses it to publish the runtime app as its
     * exported `app`, which the AOT capture manifest binds frozen routes to.
     */
    readonly onAssembled?: (app: AssembledProductionApp['app']) => void
}

export async function runProductionMain(
    args: readonly string[],
    options: ProductionMainOptions = {}
): Promise<void> {
    if (printReleaseVersion(args) || printMaintenanceHelp(args)) {
        // Help must not load configuration, open storage or start the server.
        return
    }
    if (args[0] === 'secret-keys') {
        try {
            await runStoredSecretCommand(args.slice(1), createPostdotConfig())
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Secret key maintenance failed'
            console.error(`[postdot-maintenance] ${message}`)
            process.exitCode = 1
        }
    } else if (args[0] === 'account') {
        try {
            await runMaintenanceCommand(args)
        } catch (error) {
            const message = error instanceof Error ? error.message : 'Account recovery failed'
            console.error(`[postdot-maintenance] ${message}`)
            process.exitCode = 1
        }
    } else if (isTransferCommand(args)) {
        try {
            await runTransferCommand(args, createPostdotTransferConfig())
        } catch (error) {
            const message = error instanceof Error ? error.message : 'The transfer failed'
            console.error(`[postdot-transfer] ${message}`)
            process.exitCode = 1
        }
    } else if (
        args[0] === 'backup' ||
        args[0] === 'restore' ||
        args[0] === 'recovery' ||
        args[0] === 'media-previews' ||
        args[0] === backupJobCommand
    ) {
        const config = createPostdotMaintenanceConfig()
        const secretKeys = () => {
            const security = readMaintenanceSecurity()
            return security === undefined ? undefined : loadStoredSecretKeys(security)
        }
        if (args[0] === backupJobCommand) {
            await runBackupJobCommand({
                databaseFilename: config.databaseFileName,
                mediaStore: createConfiguredMediaStore(config.media),
                mediaInBucket: config.media.driver === 's3',
                migrationsDirectory: config.migrationsDirectory,
                secretKeys,
                postdotVersion: readReleaseInfo().version,
            })
            return
        }
        await runMaintenanceCommand(args, {
            databaseFileName: config.databaseFileName,
            ...(args[0] === 'recovery'
                ? {}
                : { mediaStore: createConfiguredMediaStore(config.media) }),
            mediaInBucket: config.media.driver === 's3',
            migrationsDirectory: config.migrationsDirectory,
            secretKeys,
        })
    } else {
        await startServer(undefined, options)
    }
}

if (import.meta.main) {
    await runProductionMain(Bun.argv.slice(2))
}

export type { SearchResponse } from './modules/projects/search-routes'

export type { PublicationCommentsResponse } from './modules/projects/publication-comments-models'

export type { ProjectInboxResponse } from './modules/projects/inbox-routes'

export type { PublicationRepliesResponse } from './modules/projects/publication-replies-routes'

export type { MastodonAnalyticsCollectionResponse } from './providers/mastodon/analytics'

export type {
    PublicationFirstCommentResponse,
    PublicationFirstCommentItem,
} from './modules/projects/publication-first-comment-models'

export type {
    WebhookSubscriptionResponse,
    CreatedWebhookSubscriptionResponse,
    RotatedWebhookSecretResponse,
    WebhookDeliveryResponse,
} from './modules/projects/webhook-models'

/**
 * Studio's origin, plus its `localhost` twin when Studio runs on a loopback address: passkeys
 * need a host name, and both names reach the same local server.
 */
function studioOrigins(origin: string): string[] {
    const twin = loopbackTwin(new URL(origin))
    return twin === null ? [origin] : [origin, twin]
}
