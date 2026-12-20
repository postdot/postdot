// Capture and boot entry for the Bun 1.5 compiled-binary build (`build:aot`).
//
// `elysia/plugin/aot/bun` imports this module in-process at build time (with
// `ELYSIA_AOT_BUILD=1`), finds the exported `app`, and freezes its routes,
// TypeBox validators, and exact-mirror cleaners into a build-time manifest.
// The same module is the compiled binary's entrypoint: at runtime it opens
// the configured database, runs migrations, assembles the same app, starts
// the runtimes it wires, and listens. Capture and runtime share one assembly
// factory (`assembleEntryApp`) so the frozen routes are the served routes.
//
// Capture is the only branch that differs: it must not touch a real database
// or require deployment secrets, so it builds the identical configuration
// shape from a synthetic environment (`:memory:` database, fixture secrets,
// a temporary media directory). The plugin sets `ELYSIA_AOT_BUILD` itself;
// nothing else may rely on it.
//
// Scope (Step 2, issue #572): SQLite only, API surfaces only. The production
// server in `index.ts` keeps the runtime lock and topology handling, web
// assets (Studio UI files are not embedded), telemetry export, the assistant
// and browser runtimes, and provider network fetchers. The Docker image
// still ships bundled JS from `index.ts`; this entry backs the standalone
// compiled binary until those surfaces are wired or embedded.
//
// Runtime environment (via `createPostdotConfig`, same as `index.ts`):
// `DB_FILE_NAME`, `POSTDOT_MIGRATIONS_DIR` (the compiled binary cannot read
// migrations relative to `import.meta.url`, so point it at a migrations
// directory shipped or mounted alongside the binary), `BETTER_AUTH_SECRET`,
// `POSTDOT_MEDIA_PUBLIC_URL_SECRET`, `POSTDOT_PUBLISHER_ENCRYPTION_KEY`,
// `PORT`, and the `POSTDOT_MEDIA_*` settings.

import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { createAuth, loopbackTwin } from '@postdot/auth'
import {
    createAccessStore,
    createDatabase,
    createIdentityImageStore,
    createInstallationTrashSettingsStore,
    createManualStore,
    createMediaAssetStore,
    createNotificationStore,
    createPublicationGifStore,
    createUserAvatarStore,
    initializeStoredSecretKey,
    runMigrations,
    type DatabaseHandle,
} from '@postdot/db'

import { createApp } from './app'
import { createPostdotConfig, type PostdotConfig } from './config'
import type { EnvironmentSource } from './environment'
import { createIdentityImageResolver } from './modules/identity-images/resolver'
import { createMediaPublicDelivery } from './modules/media/public-delivery'
import {
    createConfiguredMediaStore,
    createMediaReconciliationRuntime,
} from './modules/media/runtime'
import { createNotificationProjectionRuntime } from './modules/notifications/runtime'
import { createPublicationFirstCommentService } from './modules/projects/publication-first-comment-service'
import { createPublicationRepliesService } from './modules/projects/publication-replies-service'
import { createPublisherRuntime } from './modules/publishers/runtime'
import { createBuiltInProviderRegistry } from './modules/workflow/providers/registry'
import { createPublicationWorker } from './modules/workflow/worker'
import { createRecoveryService } from './recovery'
import { registerServingHandle } from './serving'
import { loadStoredSecretKeys } from './stored-secret-maintenance'

const capturing = process.env.ELYSIA_AOT_BUILD === '1'

/**
 * Studio's origin, plus its `localhost` twin when Studio runs on a loopback
 * address: passkeys need a host name, and both names reach the same local
 * server. Mirrors `studioOrigins` in `index.ts`.
 */
function studioOrigins(origin: string): string[] {
    const twin = loopbackTwin(new URL(origin))
    return twin === null ? [origin] : [origin, twin]
}

/**
 * Fixture environment for build-time capture only. Every value is discarded
 * with the capture process; the compiled binary never sees these secrets.
 */
function captureEnvironment(): EnvironmentSource {
    return {
        POSTDOT_MIGRATIONS_DIR:
            process.env.POSTDOT_MIGRATIONS_DIR ??
            fileURLToPath(new URL('../../../packages/db/migrations', import.meta.url)),
        DB_FILE_NAME: ':memory:',
        POSTDOT_MEDIA_DIRECTORY: mkdtempSync(join(tmpdir(), 'postdot-aot-capture-media-')),
        BETTER_AUTH_SECRET: 'postdot-aot-capture-secret-at-least-32-characters',
        POSTDOT_MEDIA_PUBLIC_URL_SECRET: 'postdot-aot-capture-media-secret-32-characters',
        POSTDOT_PUBLISHER_ENCRYPTION_KEY: '09'.repeat(32),
        POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: 'aot-capture-v1',
    }
}

const config = capturing ? createPostdotConfig(captureEnvironment()) : createPostdotConfig()

if (config.database.engine !== 'sqlite') {
    throw new Error(
        '[postdot-aot-entry] the compiled entry supports SQLite only; ' +
            'run the index.ts server for PostgreSQL'
    )
}

async function assembleEntryApp(
    entryConfig: PostdotConfig,
    database: DatabaseHandle,
    allowAdditionalSignups: boolean
) {
    if (entryConfig.database.engine !== 'sqlite') {
        throw new Error(
            '[postdot-aot-entry] the compiled entry supports SQLite only; ' +
                'run the index.ts server for PostgreSQL'
        )
    }
    const databaseConfig = entryConfig.database
    const secretKey = await initializeStoredSecretKey(
        database,
        loadStoredSecretKeys(entryConfig.security)
    )
    const publisher = createPublisherRuntime(database, {
        apiOrigin: entryConfig.auth.baseURL,
        webOrigin: entryConfig.web.origin,
        publisherEncryptionKey: secretKey.key,
        publisherEncryptionKeyId: secretKey.keyId,
        ...(secretKey.readKeys === undefined
            ? {}
            : { publisherEncryptionReadKeys: secretKey.readKeys }),
        ...(entryConfig.publishers.bluesky === undefined
            ? {}
            : { bluesky: entryConfig.publishers.bluesky }),
    })
    const access = createAccessStore(database)
    const auth = createAuth(database, {
        baseURL: entryConfig.auth.baseURL,
        secret: entryConfig.auth.secret,
        trustedOrigins: studioOrigins(entryConfig.web.origin),
        access,
        allowAdditionalSignups,
    })
    const notifications = createNotificationStore(database)
    const notificationProjection = createNotificationProjectionRuntime(notifications, {
        onError: error =>
            console.error('[postdot-aot-entry] notification projection failed', error),
    })
    const objectStorage = createConfiguredMediaStore(entryConfig.media)
    const mediaAssets = createMediaAssetStore(database, objectStorage, {
        uploadIntentTtlMs: entryConfig.media.uploadIntentTtlMs,
        maxSourceBytes: entryConfig.media.maxSourceBytes,
        temporaryVideoRetentionMs: entryConfig.media.temporaryVideoRetentionMs,
        deletionGracePeriodMs: entryConfig.media.deletionGracePeriodMs,
    })
    const avatars = createUserAvatarStore(database, objectStorage)
    const identityImages = createIdentityImageStore(database)
    const identityImageResolver = createIdentityImageResolver({
        privateDestinations: entryConfig.network.privateDestinations,
    })
    const mediaPublicDelivery = createMediaPublicDelivery({
        baseURL: entryConfig.auth.baseURL,
        signingSecret: entryConfig.security.mediaPublicUrlSecret,
        lifetimeMs: entryConfig.media.publicUrlLifetimeMs,
    })
    const manualStore = createManualStore(database)
    const trashSettings = createInstallationTrashSettingsStore(database, {
        initialPostRetentionDays: entryConfig.trash.initialPostRetentionDays,
    })
    const mediaMaintenance = createMediaReconciliationRuntime(
        {
            reconcile: async () => {
                try {
                    const { postRetentionDays } = await trashSettings.read()
                    await manualStore.purgeExpiredPosts({
                        deletedBefore: Date.now() - postRetentionDays * 24 * 60 * 60 * 1000,
                    })
                } catch (error) {
                    console.error('[postdot-aot-entry] trash purge failed', error)
                }
                const result = await mediaAssets.reconcile()
                await avatars.reconcile()
                await identityImages.cleanupUnreferenced()
                return result
            },
        },
        {
            onError: error =>
                console.error('[postdot-aot-entry] media reconciliation failed', error),
        }
    )
    const publicationReplies = createPublicationRepliesService({ database, publisher })
    const publicationFirstComments = createPublicationFirstCommentService({ database, publisher })
    const worker = createPublicationWorker({
        publicationGifStore: createPublicationGifStore(database),
        replies: publicationReplies,
        firstComments: publicationFirstComments,
        database,
        publisherStore: publisher.publisherStore,
        publisherCredentialStore: publisher.credentialStore,
        // No provider adapters are wired in the compiled entry (Step 2 scope
        // above); the registry is real but empty, and scheduled work for
        // built-in providers cannot run here.
        builtInProviderRegistry: createBuiltInProviderRegistry([]),
        media: mediaAssets,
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
        onError: error => console.error('[postdot-aot-entry] publication worker failed', error),
    })
    const startRuntimes = async () => {
        await Promise.all([worker.start(), mediaMaintenance.start()])
    }
    const recovery = createRecoveryService(databaseConfig.fileName, () => {
        void startRuntimes().catch(error =>
            console.error('[postdot-aot-entry] runtime resume failed', error)
        )
    })
    const app = createApp({
        auth,
        access,
        database,
        publisher,
        media: mediaAssets,
        mediaStore: objectStorage,
        mediaDriver: entryConfig.media.driver,
        avatars,
        identityImages,
        identityImageResolver,
        manualStore: { media: mediaAssets, publicMediaUrlAvailable: true },
        publicationReplies,
        publicationFirstComments,
        trustedProxies: entryConfig.network.trustedProxies,
        webhookPrivateDestinations: entryConfig.network.privateDestinations,
        accountOrigins: [entryConfig.web.origin, entryConfig.auth.baseURL],
        oauthIssuer: new URL(entryConfig.auth.baseURL).origin,
        oauthCookieSecret: entryConfig.auth.secret,
        mcp: { enabled: entryConfig.mcp.enabled },
        trashSettings,
        allowAdditionalSignups,
        notifications,
        recovery,
        logging: entryConfig.logging,
        mediaPublicDelivery,
        diskPaths: {
            sqliteFileName: databaseConfig.fileName,
            ...(entryConfig.media.driver === 'local'
                ? { localMediaDirectory: entryConfig.media.directory }
                : {}),
        },
        runtime: {
            recovery,
            topology: () => ({
                engine: 'sqlite' as const,
                media: entryConfig.media.driver,
                instances: 'single' as const,
                role: 'leader' as const,
            }),
            scheduler: worker.scheduler,
            mediaMaintenance,
            notifications: notificationProjection,
        },
    })
    return {
        app,
        recovery,
        startRuntimes,
        startNotificationProjection: () => notificationProjection.start(),
        stopRuntimes: async () => {
            await notificationProjection.stop()
            await Promise.all([worker.stop(), mediaMaintenance.stop()])
        },
    }
}

const database = createDatabase(config.database.fileName)
await runMigrations(database, config.database.migrationsDirectory)
const assembled = await assembleEntryApp(
    config,
    database,
    capturing ||
        (config.environment === 'test' && Bun.env.POSTDOT_E2E_ALLOW_ADDITIONAL_SIGNUPS === 'true')
)

export const app = assembled.app

if (import.meta.main && !capturing) {
    if (!assembled.recovery.held()) {
        await assembled.startRuntimes().catch(error => {
            console.error('[postdot-aot-entry] runtime start failed', error)
        })
    }
    assembled.startNotificationProjection()
    if (assembled.recovery.held()) {
        console.warn('[postdot-aot-entry] recovery hold: runtimes stay stopped')
    }
    app.listen({
        port: config.server.port,
        // The API body guard and dedicated binary routes still enforce smaller limits.
        maxRequestBodySize: Math.max(128 * 1024 * 1024, config.media.maxObjectBytes),
    })
    registerServingHandle(app.server)
    console.info(`[postdot-aot-entry] listening on port ${config.server.port}`)
    let stopping = false
    const shutdown = async () => {
        if (stopping) return
        stopping = true
        await assembled.stopRuntimes().catch(() => {})
        const stop = app.stop
        if (stop !== undefined) {
            try {
                await stop()
            } catch (error) {
                console.error('[postdot-aot-entry] server stop failed', error)
            }
        }
        process.exit(0)
    }
    process.once('SIGINT', () => void shutdown())
    process.once('SIGTERM', () => void shutdown())
}
