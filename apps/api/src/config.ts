import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { parseProjectBrowserAccessLevel, type ProjectBrowserAccessLevel } from '@postdot/core'
import { parsePrivateDestinationRules, type PrivateDestinationRule } from '@postdot/custom-http'
import type { LevelWithSilent } from 'pino'

import { normalizeBootstrapTokenHash } from './bootstrap-token'
import { parseTrustedProxies } from './client-ip'
import {
    createEnvironment,
    env,
    type EnvironmentSource,
    type InferEnvironment,
} from './environment'
import { mediaPublicDeliveryLimits } from './modules/media/public-delivery'

export const defaultDatabaseFileName = fileURLToPath(
    new URL('../../../postdot.sqlite', import.meta.url)
)
const defaultMigrationsDirectory = fileURLToPath(
    new URL('../../../packages/db/migrations', import.meta.url)
)
const defaultWebAssetsDirectory = fileURLToPath(new URL('../../../apps/web/dist', import.meta.url))
export const defaultMediaDirectory = fileURLToPath(new URL('../../../data/media', import.meta.url))
export const defaultMaxMediaObjectBytes = 100_000_000
const exampleBetterAuthSecret = 'replace-with-a-random-secret-of-at-least-32-characters'
const exampleMediaPublicUrlSecret = 'replace-with-a-random-secret-of-at-least-32-characters'
const examplePublisherEncryptionKey = 'replace-with-64-hex-characters'

const mediaEnvironmentDefinitions = {
    DB_FILE_NAME: env.string({ defaultValue: defaultDatabaseFileName }),
    POSTDOT_MEDIA_STORE: env.enum(['local', 's3'], { defaultValue: 'local' }),
    POSTDOT_MEDIA_DIRECTORY: env.string({ defaultValue: defaultMediaDirectory, minLength: 1 }),
    POSTDOT_MEDIA_STORE_ID: env.string({ defaultValue: 'local-default', minLength: 1 }),
    POSTDOT_MEDIA_MAX_OBJECT_BYTES: env.integer({
        defaultValue: defaultMaxMediaObjectBytes,
        minimum: 1,
    }),
    POSTDOT_MEDIA_MAX_SOURCE_BYTES: env.optionalInteger({ minimum: 1 }),
    POSTDOT_TEMPORARY_VIDEO_RETENTION_DAYS: env.integer({
        defaultValue: 7,
        minimum: 1,
        maximum: 3650,
    }),
    POSTDOT_MEDIA_UPLOAD_TTL_MS: env.integer({
        defaultValue: 15 * 60 * 1_000,
        minimum: 1,
    }),
    POSTDOT_MEDIA_DELETION_GRACE_MS: env.integer({
        defaultValue: 24 * 60 * 60 * 1_000,
        minimum: 0,
    }),
    POSTDOT_MEDIA_PUBLIC_URL_TTL_MS: env.integer({
        defaultValue: mediaPublicDeliveryLimits.defaultLifetimeMs,
        minimum: 60 * 1_000,
        maximum: mediaPublicDeliveryLimits.maximumLifetimeMs,
    }),
    POSTDOT_MEDIA_S3_BUCKET: env.optionalString({ minLength: 1 }),
    POSTDOT_MEDIA_S3_REGION: env.optionalString({ minLength: 1 }),
    POSTDOT_MEDIA_S3_ENDPOINT: env.optionalString({ minLength: 1 }),
    POSTDOT_MEDIA_S3_ACCESS_KEY_ID: env.optionalString({ minLength: 1 }),
    POSTDOT_MEDIA_S3_SECRET_ACCESS_KEY: env.optionalString({ minLength: 1 }),
    POSTDOT_MEDIA_S3_SESSION_TOKEN: env.optionalString({ minLength: 1 }),
    POSTDOT_MEDIA_S3_PREFIX: env.optionalString({ minLength: 1 }),
} as const

const environmentDefinitions = {
    NODE_ENV: env.enum(['development', 'test', 'production'], {
        defaultValue: 'development',
    }),
    PORT: env.integer({ defaultValue: 3000, minimum: 1, maximum: 65_535 }),
    POSTDOT_MIGRATIONS_DIR: env.string({ defaultValue: defaultMigrationsDirectory }),
    POSTDOT_DATABASE_URL: env.optionalString({ minLength: 1 }),
    POSTDOT_DATABASE_POOL_SIZE: env.integer({ defaultValue: 10, minimum: 1, maximum: 100 }),
    POSTDOT_ANALYZE_AFTER_MIGRATIONS: env.boolean({ defaultValue: true }),
    POSTDOT_WEB_ASSETS_DIR: env.string({ defaultValue: defaultWebAssetsDirectory }),
    POSTDOT_WEB_ENABLED: env.boolean({ defaultValue: true }),
    POSTDOT_STUDIO_ERROR_REPORTING_DSN: env.optionalString(),
    ...mediaEnvironmentDefinitions,
    BETTER_AUTH_URL: env.url({
        defaultValue: values => {
            const port = values.PORT
            if (typeof port !== 'number') {
                throw new Error('cannot derive the default URL because PORT is invalid')
            }

            return `http://localhost:${port}`
        },
    }),
    BETTER_AUTH_SECRET: env.secret({ example: exampleBetterAuthSecret }),
    POSTDOT_REQUIRE_EMAIL_VERIFICATION_ON_INVITATION: env.boolean({
        defaultValue: false,
    }),
    POSTDOT_EMAIL_SMTP_HOST: env.optionalString({ minLength: 1 }),
    POSTDOT_EMAIL_SMTP_PORT: env.optionalInteger({ minimum: 1, maximum: 65_535 }),
    POSTDOT_EMAIL_SMTP_SECURE: env.boolean({ defaultValue: false }),
    POSTDOT_EMAIL_SMTP_USERNAME: env.optionalString({ minLength: 1 }),
    POSTDOT_EMAIL_SMTP_PASSWORD: env.optionalString({ minLength: 1 }),
    POSTDOT_EMAIL_FROM: env.optionalString({ minLength: 1 }),
    POSTDOT_OIDC_ISSUER: env.optionalString({ minLength: 1 }),
    POSTDOT_OIDC_CLIENT_ID: env.optionalString({ minLength: 1 }),
    POSTDOT_OIDC_CLIENT_SECRET: env.optionalString({ minLength: 1 }),
    POSTDOT_OIDC_LABEL: env.optionalString({ minLength: 1 }),
    POSTDOT_OIDC_AUTO_CREATE: env.boolean({ defaultValue: false }),
    POSTDOT_MEDIA_PUBLIC_URL_SECRET: env.secret({ example: exampleMediaPublicUrlSecret }),
    POSTDOT_PUBLISHER_ENCRYPTION_KEY: env.hexSecret({ example: examplePublisherEncryptionKey }),
    POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID: env.string({ defaultValue: 'v1', minLength: 1 }),
    POSTDOT_SECRET_KEYRING_FILE: env.optionalString({ minLength: 1 }),
    LINKEDIN_COMMUNITY_MANAGEMENT: env.boolean({ defaultValue: false }),
    LINKEDIN_CLIENT_ID: env.optionalString({ minLength: 1 }),
    LINKEDIN_CLIENT_SECRET: env.optionalString({ minLength: 1 }),
    BLUESKY_CLIENT_METADATA_URL: env.optionalString({ minLength: 1 }),
    BLUESKY_HANDLE_RESOLVER: env.url({ defaultValue: 'https://bsky.social' }),
    POSTDOT_INSTAGRAM_CONFIG_ID: env.optionalString({ minLength: 1 }),
    X_CLIENT_ID: env.optionalString({ minLength: 1 }),
    X_CLIENT_SECRET: env.optionalString({ minLength: 1 }),
    POSTDOT_WEB_ORIGIN: env.url({ defaultValue: 'http://localhost:5173' }),
    // Mobile push relay base URL (ADR-115). Installations send signed
    // ciphertext here; anyone building their own app can run their own relay.
    POSTDOT_PUSH_RELAY_URL: env.url({ defaultValue: 'https://push.postdot.app' }),
    POSTDOT_OUTBOUND_PRIVATE_DESTINATIONS: env.optionalString(),
    POSTDOT_TRUSTED_PROXIES: env.optionalString(),
    POSTDOT_METRICS_ENABLED: env.boolean({ defaultValue: false }),
    POSTDOT_MCP_ENABLED: env.boolean({ defaultValue: true }),
    POSTDOT_DESIGN_RENDERER_DIR: env.optionalString(),
    // Official single-instance demo (Track B): when true, anonymous visitors
    // receive an isolated ephemeral workspace. Defaults to false so a normal
    // self-hosted installation is completely unaffected.
    POSTDOT_DEMO_MODE: env.boolean({ defaultValue: false }),
    POSTDOT_DEMO_TTL_HOURS: env.integer({ defaultValue: 4, minimum: 1, maximum: 72 }),
    POSTDOT_DEMO_MAX_WORKSPACE_MEDIA_BYTES: env.integer({
        defaultValue: 26_214_400,
        minimum: 1,
    }),
    // Initial update notice; Studio, the API, MCP and the CLI replace it once saved.
    POSTDOT_UPDATE_CHECKS: env.boolean({ defaultValue: true }),
    // Initial telemetry switch (SPEC-024); Studio, the API, MCP and the CLI replace
    // it once saved. DO_NOT_TRACK=1 overrides the saved switch at send time. Both values are
    // parsed case-insensitively in createPostdotConfig, with a warning for unrecognized ones.
    POSTDOT_TELEMETRY: env.optionalString(),
    DO_NOT_TRACK: env.optionalString(),
    // Optional ingest endpoint override for testing; requires the built-in constant otherwise.
    POSTDOT_TELEMETRY_ENDPOINT: env.optionalString(),
    // Initial trash retention for deleted posts; Studio, the API, MCP and the CLI replace it once saved.
    POSTDOT_POST_TRASH_RETENTION_DAYS: env.optionalInteger({ minimum: 1, maximum: 3650 }),
    // Optional comma-separated Labs feature ids to seed on first start; saved runtime toggles always win.
    POSTDOT_LABS_ENABLED: env.optionalString(),
    // Initial value of the Project browser access Labs setting; a saved value wins.
    // `editors` (default) admits editors and owners, `owners` narrows it to owners.
    POSTDOT_BROWSER_ACCESS: env.optionalString(),
    // Initial assistant provider; Studio, the API, MCP and the CLI replace it once saved.
    POSTDOT_ASSISTANT_PROVIDER: env.optionalEnum([
        'openai-compatible',
        'openai',
        'anthropic',
        'google',
        'openrouter',
        'opencode',
        'opencode-go',
        'mistral',
        'meta',
        'deepseek',
        'groq',
        'minimax',
        'moonshotai',
        'vercel-ai-gateway',
        'xai',
        'zai',
    ]),
    POSTDOT_ASSISTANT_BASE_URL: env.optionalString({ minLength: 1 }),
    POSTDOT_ASSISTANT_MODEL: env.optionalString({ minLength: 1 }),
    POSTDOT_ASSISTANT_API_KEY: env.optionalString({ minLength: 1 }),
    POSTDOT_ASSISTANT_CONTEXT_WINDOW: env.optionalInteger({ minimum: 4_000 }),
    // Initial dictation model; Studio, the API, MCP and the CLI replace it once saved.
    POSTDOT_ASSISTANT_TRANSCRIPTION_PROVIDER: env.optionalEnum([
        'openai-compatible',
        'openai',
        'groq',
        'mistral',
    ]),
    POSTDOT_ASSISTANT_TRANSCRIPTION_BASE_URL: env.optionalString({ minLength: 1 }),
    POSTDOT_ASSISTANT_TRANSCRIPTION_MODEL: env.optionalString({ minLength: 1 }),
    POSTDOT_ASSISTANT_TRANSCRIPTION_API_KEY: env.optionalString({ minLength: 1 }),
    // Initial web search service; Studio, the API, MCP and the CLI replace it once saved. The
    // feature itself is the Labs switch assistant-web-search (POSTDOT_LABS_ENABLED seeds it).
    POSTDOT_ASSISTANT_WEB_SEARCH_PROVIDER: env.optionalEnum(['tinyfish', 'searxng']),
    POSTDOT_ASSISTANT_WEB_SEARCH_API_KEY: env.optionalString({ minLength: 1 }),
    POSTDOT_ASSISTANT_WEB_SEARCH_SEARXNG_URL: env.optionalString({ minLength: 1 }),
    // Where each person's conversation file lives; next to the SQLite database by default.
    POSTDOT_BROWSER_URL: env.optionalString({ minLength: 1 }),
    POSTDOT_BROWSER_TOKEN: env.optionalString({ minLength: 32 }),
    POSTDOT_ASSISTANT_DIRECTORY: env.optionalString({ minLength: 1 }),
    POSTDOT_ASSISTANT_INTERNAL_URL: env.optionalString({ minLength: 1 }),
    POSTDOT_METRICS_TOKEN: env.optionalString(),
    POSTDOT_BOOTSTRAP_MODE: env.optionalEnum(['open', 'token_required']),
    POSTDOT_BOOTSTRAP_TOKEN: env.optionalString({ minLength: 16 }),
    POSTDOT_BOOTSTRAP_TOKEN_FILE: env.optionalString({ minLength: 1 }),
    POSTDOT_BOOTSTRAP_TOKEN_HASH: env.optionalString({ minLength: 64 }),
    LOG_LEVEL: env.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'], {
        defaultValue: values => (values.NODE_ENV === 'production' ? 'error' : 'info'),
    }),
    LOG_PRETTY: env.boolean({
        defaultValue: values => values.NODE_ENV !== 'production',
    }),
} as const

type PostdotEnvironment = InferEnvironment<typeof environmentDefinitions>

export interface PostdotLoggingConfig {
    readonly enabled: boolean
    readonly level: LevelWithSilent
    readonly pretty: boolean
}

/**
 * The persistence profile chosen at startup (ADR-097): SQLite in one file, or
 * PostgreSQL when `POSTDOT_DATABASE_URL` is set. One image serves both.
 */
export type PostdotDatabaseConfig =
    | {
          readonly engine: 'sqlite'
          readonly fileName: string
          readonly migrationsDirectory: string
      }
    | {
          readonly engine: 'postgres'
          readonly url: string
          readonly poolSize: number
          readonly migrationsDirectory: string
          /** Refresh planner statistics in the background after startup migrations. */
          readonly analyzeAfterMigrations: boolean
      }

/**
 * `POSTDOT_DATABASE_URL` selects PostgreSQL and takes precedence: the image
 * always sets `DB_FILE_NAME` for its SQLite default, so that file is then
 * unused. The startup log names the engine in use.
 */
export function createDatabaseConfig(values: {
    readonly DB_FILE_NAME: string
    readonly POSTDOT_DATABASE_URL: string | undefined
    readonly POSTDOT_DATABASE_POOL_SIZE: number
    readonly POSTDOT_MIGRATIONS_DIR: string
    readonly POSTDOT_ANALYZE_AFTER_MIGRATIONS?: boolean
}): PostdotDatabaseConfig {
    const url = values.POSTDOT_DATABASE_URL
    if (url === undefined) {
        return {
            engine: 'sqlite',
            fileName: values.DB_FILE_NAME,
            migrationsDirectory: values.POSTDOT_MIGRATIONS_DIR,
        }
    }
    if (!/^postgres(?:ql)?:\/\//.test(url)) {
        throw new Error('POSTDOT_DATABASE_URL must be a postgres:// or postgresql:// URL')
    }
    return {
        engine: 'postgres',
        url,
        poolSize: values.POSTDOT_DATABASE_POOL_SIZE,
        migrationsDirectory: values.POSTDOT_MIGRATIONS_DIR,
        analyzeAfterMigrations: values.POSTDOT_ANALYZE_AFTER_MIGRATIONS ?? true,
    }
}

export interface PostdotConfig {
    readonly environment: PostdotEnvironment['NODE_ENV']
    readonly server: {
        readonly port: number
    }
    readonly database: PostdotDatabaseConfig
    readonly media: {
        readonly driver: 'local' | 's3'
        readonly directory: string
        readonly storeId: string
        readonly maxObjectBytes: number
        readonly maxSourceBytes?: number
        readonly temporaryVideoRetentionMs: number
        readonly uploadIntentTtlMs: number
        readonly deletionGracePeriodMs: number
        readonly publicUrlLifetimeMs: number
        readonly s3?: {
            readonly bucket: string
            readonly region?: string
            readonly endpoint?: string
            readonly accessKeyId: string
            readonly secretAccessKey: string
            readonly sessionToken?: string
            readonly prefix?: string
        }
    }
    readonly auth: {
        readonly baseURL: string
        readonly secret: string
        readonly requireEmailVerificationOnInvitation: boolean
    }
    /** Initial single sign-on settings; Studio replaces them once saved. */
    readonly oidc?: {
        readonly issuerUrl: string
        readonly clientId: string
        readonly clientSecret?: string
        readonly buttonLabel: string
        readonly allowAutoCreate: boolean
    }
    readonly email?: {
        readonly smtp: {
            readonly host: string
            readonly port: number
            readonly secure: boolean
            readonly from: string
            readonly username?: string
            readonly password?: string
        }
    }
    readonly security: {
        readonly mediaPublicUrlSecret: string
        readonly publisherEncryptionKey: string
        readonly publisherEncryptionKeyId: string
        readonly secretKeyringFile?: string
    }
    readonly publishers: {
        readonly instagram?: { readonly configId: string }
        readonly linkedin?: {
            readonly communityManagement?: boolean
            readonly clientId: string
            readonly clientSecret: string
        }
        readonly bluesky?: {
            readonly clientMetadataUrl: string
            readonly handleResolver: string
        }
        readonly x?: {
            readonly clientId: string
            readonly clientSecret: string
        }
    }
    readonly network: {
        readonly privateDestinations: readonly PrivateDestinationRule[]
        readonly trustedProxies: readonly string[]
    }
    readonly metrics?: {
        readonly bearerToken: string
    }
    readonly designs: {
        /** The folder of the built renderer, or `off`. From the sources, it is found alone. */
        readonly rendererDirectory: string | undefined
    }
    readonly mcp: {
        readonly enabled: boolean
    }
    /**
     * Official demo mode (Track B). When enabled, the instance serves
     * anonymous visitors ephemeral isolated workspaces: outbound mail and the
     * project browser stay off, private egress destinations stay closed, and
     * publishing is simulated locally.
     */
    readonly demo: {
        readonly enabled: boolean
        readonly ttlHours: number
        readonly maxWorkspaceMediaBytes: number
    }
    /** Initial values only: administrators change the retention at runtime (ADR-107). */
    readonly trash: {
        readonly initialPostRetentionDays?: number
    }
    /** Initial values only: administrators toggle Labs features at runtime. */
    readonly labs: {
        readonly initialEnabledFeatures: readonly string[]
    }
    /**
     * Initial value only: administrators change who may open a project browser
     * at runtime (SPEC-022 PR 5), from Studio, the API, MCP or the CLI.
     */
    readonly browserAccess?: {
        readonly initial?: ProjectBrowserAccessLevel
    }
    /** Initial value only: an administrator turns the notice off at runtime. */
    readonly updates: {
        readonly initialCheckForUpdates?: boolean
    }
    /** Telemetry (SPEC-024): seed, hard opt-out and endpoint override. */
    readonly usageTelemetry: {
        readonly initialEnabled: boolean
        readonly doNotTrack: boolean
        readonly endpointOverride?: string
    }
    readonly assistant: {
        /** Each person's conversation file lives here. */
        readonly directory: string
        readonly browser?: { readonly origin: string; readonly token: string }
        /** Origin peers can use to reach this server directly. */
        readonly internalUrl?: string
        /** Initial provider from the environment; saved settings replace it. */
        readonly initial?: {
            readonly provider:
                | 'openai-compatible'
                | 'openai'
                | 'anthropic'
                | 'google'
                | 'openrouter'
                | 'opencode'
                | 'opencode-go'
                | 'mistral'
                | 'meta'
                | 'deepseek'
                | 'groq'
                | 'minimax'
                | 'moonshotai'
                | 'vercel-ai-gateway'
                | 'xai'
                | 'zai'
            readonly baseUrl?: string
            readonly model: string
            readonly apiKey?: string
            readonly contextWindow?: number
        }
        /** Initial dictation model from the environment; saved settings replace it. */
        readonly transcription?: {
            readonly provider: 'openai-compatible' | 'openai' | 'groq' | 'mistral'
            readonly baseUrl?: string
            readonly model: string
            readonly apiKey?: string
        }
        /** Initial web search service from the environment; saved settings replace it. */
        readonly webSearch?: {
            readonly provider: 'tinyfish' | 'searxng'
            readonly searxngUrl?: string
            readonly apiKey?: string
        }
    }
    readonly web: {
        readonly enabled: boolean
        readonly origin: string
        readonly assetsDirectory: string
        readonly initialErrorReportingDsn?: string
    }
    readonly push: {
        /** Base URL of the push relay this installation sends through. */
        readonly relayUrl: string
    }
    readonly logging: PostdotLoggingConfig
    readonly bootstrap: PostdotBootstrapConfig
}

export interface PostdotBootstrapConfig {
    readonly mode: 'open' | 'token_required'
    readonly token?: string
    readonly tokenFile?: string
    readonly tokenHash?: string
}

export interface PostdotMaintenanceConfig {
    readonly databaseFileName: string
    readonly media: PostdotConfig['media']
    readonly migrationsDirectory: string
}

type PostdotMediaEnvironment = Omit<
    InferEnvironment<typeof mediaEnvironmentDefinitions>,
    'DB_FILE_NAME'
>

/** Configuration of the offline transfer commands (ADR-097 §8). */
export interface PostdotTransferConfig {
    /** The configured database: the source of an export, the target of an import. */
    readonly database: PostdotDatabaseConfig
    /** The configured media store: the destination of a media transfer. */
    readonly media: PostdotConfig['media']
    /** The store media are copied from, described by `SOURCE_`-prefixed variables. */
    readonly sourceMedia: PostdotConfig['media'] | undefined
}

/** Prefix naming the source store of a media transfer: `SOURCE_POSTDOT_MEDIA_STORE`, ... */
export const transferSourcePrefix = 'SOURCE_'

export function createPostdotTransferConfig(
    source: EnvironmentSource = Bun.env
): PostdotTransferConfig {
    const environment = createEnvironment(
        {
            ...mediaEnvironmentDefinitions,
            POSTDOT_MIGRATIONS_DIR: environmentDefinitions.POSTDOT_MIGRATIONS_DIR,
            POSTDOT_DATABASE_URL: environmentDefinitions.POSTDOT_DATABASE_URL,
            POSTDOT_DATABASE_POOL_SIZE: environmentDefinitions.POSTDOT_DATABASE_POOL_SIZE,
            POSTDOT_ANALYZE_AFTER_MIGRATIONS:
                environmentDefinitions.POSTDOT_ANALYZE_AFTER_MIGRATIONS,
        },
        source
    )
    const sourceValues: Record<string, string | undefined> = {}
    for (const [name, value] of Object.entries(source)) {
        if (name.startsWith(`${transferSourcePrefix}POSTDOT_MEDIA_`)) {
            sourceValues[name.slice(transferSourcePrefix.length)] = value
        }
    }
    let sourceMedia: PostdotConfig['media'] | undefined
    if (Object.keys(sourceValues).length > 0) {
        // No defaults for the identity of the source: it must be named explicitly.
        if (
            sourceValues.POSTDOT_MEDIA_STORE === undefined ||
            sourceValues.POSTDOT_MEDIA_STORE_ID === undefined ||
            (sourceValues.POSTDOT_MEDIA_STORE === 'local' &&
                sourceValues.POSTDOT_MEDIA_DIRECTORY === undefined)
        ) {
            throw new Error(
                'The media transfer source needs SOURCE_POSTDOT_MEDIA_STORE, SOURCE_POSTDOT_MEDIA_STORE_ID ' +
                    'and, for a local store, SOURCE_POSTDOT_MEDIA_DIRECTORY'
            )
        }
        sourceMedia = createMediaConfig(
            createEnvironment(mediaEnvironmentDefinitions, {
                POSTDOT_MEDIA_MAX_OBJECT_BYTES: source.POSTDOT_MEDIA_MAX_OBJECT_BYTES,
                ...sourceValues,
            })
        )
    }
    return {
        database: createDatabaseConfig(environment),
        media: createMediaConfig(environment),
        sourceMedia,
    }
}

export function createPostdotBootstrapConfig(source: EnvironmentSource = Bun.env) {
    return createEnvironment(
        {
            POSTDOT_MIGRATIONS_DIR: environmentDefinitions.POSTDOT_MIGRATIONS_DIR,
            POSTDOT_DATABASE_URL: environmentDefinitions.POSTDOT_DATABASE_URL,
            POSTDOT_DATABASE_POOL_SIZE: environmentDefinitions.POSTDOT_DATABASE_POOL_SIZE,
            POSTDOT_ANALYZE_AFTER_MIGRATIONS:
                environmentDefinitions.POSTDOT_ANALYZE_AFTER_MIGRATIONS,
        },
        source
    )
}

export function createPostdotMaintenanceConfig(
    source: EnvironmentSource = Bun.env
): PostdotMaintenanceConfig {
    if (source.POSTDOT_DATABASE_URL !== undefined) {
        throw new Error(
            'This maintenance command works on the SQLite profile. With PostgreSQL ' +
                '(POSTDOT_DATABASE_URL), back up and restore the database with pg_dump/pg_restore ' +
                '(run ANALYZE on the restored database before starting the server) ' +
                'and the media with the storage tooling.'
        )
    }
    const environment = createEnvironment(
        {
            ...mediaEnvironmentDefinitions,
            POSTDOT_MIGRATIONS_DIR: environmentDefinitions.POSTDOT_MIGRATIONS_DIR,
        },
        source
    )
    return {
        databaseFileName: environment.DB_FILE_NAME,
        media: createMediaConfig(environment),
        migrationsDirectory: environment.POSTDOT_MIGRATIONS_DIR,
    }
}

/** The keys of the server, for the one command that needs them; undefined when it has none. */
export function readMaintenanceSecurity(source: EnvironmentSource = Bun.env) {
    if (source.POSTDOT_PUBLISHER_ENCRYPTION_KEY === undefined) return undefined
    const environment = createEnvironment(
        {
            POSTDOT_PUBLISHER_ENCRYPTION_KEY:
                environmentDefinitions.POSTDOT_PUBLISHER_ENCRYPTION_KEY,
            POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID:
                environmentDefinitions.POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID,
            POSTDOT_SECRET_KEYRING_FILE: environmentDefinitions.POSTDOT_SECRET_KEYRING_FILE,
        },
        source
    )
    return {
        publisherEncryptionKey: environment.POSTDOT_PUBLISHER_ENCRYPTION_KEY,
        publisherEncryptionKeyId: environment.POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID,
        ...(environment.POSTDOT_SECRET_KEYRING_FILE === undefined
            ? {}
            : { secretKeyringFile: environment.POSTDOT_SECRET_KEYRING_FILE }),
    }
}

function createAssistantConfig(environment: PostdotEnvironment): PostdotConfig['assistant'] {
    const directory =
        environment.POSTDOT_ASSISTANT_DIRECTORY ??
        join(dirname(environment.DB_FILE_NAME), 'assistant')
    const seeded = {
        ...createTranscriptionConfig(environment),
        ...createWebSearchConfig(environment),
    }
    const rawInternalUrl = environment.POSTDOT_ASSISTANT_INTERNAL_URL
    const internalUrl = rawInternalUrl === undefined ? undefined : URL.parse(rawInternalUrl)
    if (
        internalUrl === null ||
        (internalUrl !== undefined &&
            (!['http:', 'https:'].includes(internalUrl.protocol) ||
                internalUrl.username ||
                internalUrl.password ||
                internalUrl.pathname !== '/' ||
                internalUrl.search ||
                internalUrl.hash))
    )
        throw new Error('POSTDOT_ASSISTANT_INTERNAL_URL must be an HTTP or HTTPS origin')
    const browserUrl = environment.POSTDOT_BROWSER_URL
    const browserToken = environment.POSTDOT_BROWSER_TOKEN
    const browserOrigin = browserUrl === undefined ? undefined : URL.parse(browserUrl)
    if (
        browserOrigin === null ||
        (browserOrigin !== undefined &&
            (!browserToken ||
                !['http:', 'https:'].includes(browserOrigin.protocol) ||
                browserOrigin.href !== `${browserOrigin.origin}/`))
    ) {
        throw new Error('POSTDOT_BROWSER_URL requires an HTTP origin and POSTDOT_BROWSER_TOKEN')
    }
    const deployment = {
        directory,
        ...(browserOrigin && browserToken
            ? { browser: { origin: browserOrigin.origin, token: browserToken } }
            : {}),
        ...(internalUrl === undefined ? {} : { internalUrl: internalUrl.origin }),
    }
    const model = environment.POSTDOT_ASSISTANT_MODEL
    if (model === undefined) return { ...deployment, ...seeded }
    const provider =
        environment.POSTDOT_ASSISTANT_PROVIDER ??
        (environment.POSTDOT_ASSISTANT_BASE_URL === undefined ? undefined : 'openai-compatible')
    if (provider === undefined)
        throw new Error(
            'POSTDOT_ASSISTANT_MODEL needs POSTDOT_ASSISTANT_PROVIDER, or POSTDOT_ASSISTANT_BASE_URL for an OpenAI-compatible server'
        )
    return {
        ...deployment,
        ...seeded,
        initial: {
            provider,
            model,
            ...(environment.POSTDOT_ASSISTANT_BASE_URL === undefined
                ? {}
                : { baseUrl: environment.POSTDOT_ASSISTANT_BASE_URL }),
            ...(environment.POSTDOT_ASSISTANT_API_KEY === undefined
                ? {}
                : { apiKey: environment.POSTDOT_ASSISTANT_API_KEY }),
            ...(environment.POSTDOT_ASSISTANT_CONTEXT_WINDOW === undefined
                ? {}
                : { contextWindow: environment.POSTDOT_ASSISTANT_CONTEXT_WINDOW }),
        },
    }
}

function createTranscriptionConfig(
    environment: PostdotEnvironment
): Pick<PostdotConfig['assistant'], 'transcription'> {
    const model = environment.POSTDOT_ASSISTANT_TRANSCRIPTION_MODEL
    if (model === undefined) return {}
    const baseUrl = environment.POSTDOT_ASSISTANT_TRANSCRIPTION_BASE_URL
    const provider =
        environment.POSTDOT_ASSISTANT_TRANSCRIPTION_PROVIDER ??
        (baseUrl === undefined ? undefined : 'openai-compatible')
    if (provider === undefined)
        throw new Error(
            'POSTDOT_ASSISTANT_TRANSCRIPTION_MODEL needs POSTDOT_ASSISTANT_TRANSCRIPTION_PROVIDER, or POSTDOT_ASSISTANT_TRANSCRIPTION_BASE_URL for an OpenAI-compatible server'
        )
    const apiKey = environment.POSTDOT_ASSISTANT_TRANSCRIPTION_API_KEY
    return {
        transcription: {
            provider,
            model,
            ...(baseUrl === undefined ? {} : { baseUrl }),
            ...(apiKey === undefined ? {} : { apiKey }),
        },
    }
}

function createWebSearchConfig(
    environment: PostdotEnvironment
): Pick<PostdotConfig['assistant'], 'webSearch'> {
    const searxngUrl = environment.POSTDOT_ASSISTANT_WEB_SEARCH_SEARXNG_URL
    const apiKey = environment.POSTDOT_ASSISTANT_WEB_SEARCH_API_KEY
    const provider =
        environment.POSTDOT_ASSISTANT_WEB_SEARCH_PROVIDER ??
        (searxngUrl !== undefined ? 'searxng' : apiKey !== undefined ? 'tinyfish' : undefined)
    if (provider === undefined) return {}
    return {
        webSearch: {
            provider,
            ...(searxngUrl === undefined ? {} : { searxngUrl }),
            ...(apiKey === undefined ? {} : { apiKey }),
        },
    }
}

function createBootstrapConfig(environment: PostdotEnvironment): PostdotBootstrapConfig {
    const token = environment.POSTDOT_BOOTSTRAP_TOKEN
    const tokenFile = environment.POSTDOT_BOOTSTRAP_TOKEN_FILE
    const rawTokenHash = environment.POSTDOT_BOOTSTRAP_TOKEN_HASH

    const configuredSources = [token, tokenFile, rawTokenHash].filter(value => value !== undefined)
    if (configuredSources.length > 1) {
        throw new Error(
            'Specify at most one of POSTDOT_BOOTSTRAP_TOKEN, POSTDOT_BOOTSTRAP_TOKEN_FILE, or POSTDOT_BOOTSTRAP_TOKEN_HASH'
        )
    }

    const tokenHash =
        rawTokenHash === undefined ? undefined : normalizeBootstrapTokenHash(rawTokenHash)
    const hasTokenSource = configuredSources.length > 0

    if (environment.POSTDOT_BOOTSTRAP_MODE === 'open' && hasTokenSource) {
        throw new Error(
            'POSTDOT_BOOTSTRAP_MODE=open cannot be combined with POSTDOT_BOOTSTRAP_TOKEN, POSTDOT_BOOTSTRAP_TOKEN_FILE, or POSTDOT_BOOTSTRAP_TOKEN_HASH'
        )
    }

    const mode =
        environment.POSTDOT_BOOTSTRAP_MODE ??
        (hasTokenSource || environment.NODE_ENV === 'production' ? 'token_required' : 'open')

    return {
        mode,
        ...(token === undefined ? {} : { token }),
        ...(tokenFile === undefined ? {} : { tokenFile }),
        ...(tokenHash === undefined ? {} : { tokenHash }),
    }
}

export function createPostdotConfig(source: EnvironmentSource = Bun.env): PostdotConfig {
    const environment = createEnvironment(environmentDefinitions, source)
    const instagramConfigId = environment.POSTDOT_INSTAGRAM_CONFIG_ID
    if (instagramConfigId !== undefined && !/^[1-9]\d*$/.test(instagramConfigId))
        throw new Error('POSTDOT_INSTAGRAM_CONFIG_ID must be a positive numeric identifier')
    if (environment.POSTDOT_METRICS_ENABLED && environment.POSTDOT_METRICS_TOKEN === undefined) {
        throw new Error('POSTDOT_METRICS_TOKEN is required when POSTDOT_METRICS_ENABLED=true')
    }
    if (environment.POSTDOT_METRICS_ENABLED && environment.POSTDOT_METRICS_TOKEN!.length < 32) {
        throw new Error('POSTDOT_METRICS_TOKEN must contain at least 32 characters')
    }
    const hasLinkedInClientId = environment.LINKEDIN_CLIENT_ID !== undefined
    const hasLinkedInClientSecret = environment.LINKEDIN_CLIENT_SECRET !== undefined

    if (hasLinkedInClientId !== hasLinkedInClientSecret) {
        throw new Error(
            'LINKEDIN_CLIENT_ID and LINKEDIN_CLIENT_SECRET must be set together to enable LinkedIn'
        )
    }

    const hasXClientId = environment.X_CLIENT_ID !== undefined
    const hasXClientSecret = environment.X_CLIENT_SECRET !== undefined

    if (hasXClientId !== hasXClientSecret) {
        throw new Error('X_CLIENT_ID and X_CLIENT_SECRET must be set together to enable X')
    }

    const linkedin =
        hasLinkedInClientId && hasLinkedInClientSecret
            ? {
                  ...(environment.LINKEDIN_COMMUNITY_MANAGEMENT
                      ? { communityManagement: true }
                      : {}),
                  clientId: environment.LINKEDIN_CLIENT_ID,
                  clientSecret: environment.LINKEDIN_CLIENT_SECRET,
              }
            : undefined
    const x =
        hasXClientId && hasXClientSecret
            ? {
                  clientId: environment.X_CLIENT_ID,
                  clientSecret: environment.X_CLIENT_SECRET,
              }
            : undefined
    const bluesky =
        environment.BLUESKY_CLIENT_METADATA_URL === undefined
            ? undefined
            : (() => {
                  validateHttpsUrl(
                      environment.BLUESKY_CLIENT_METADATA_URL!,
                      'BLUESKY_CLIENT_METADATA_URL'
                  )
                  const authUrl = new URL(environment.BETTER_AUTH_URL)
                  if (authUrl.protocol === 'http:' && authUrl.hostname === 'localhost') {
                      throw new Error(
                          'BETTER_AUTH_URL must use 127.0.0.1 or HTTPS when Bluesky OAuth is enabled'
                      )
                  }
                  return {
                      clientMetadataUrl: environment.BLUESKY_CLIENT_METADATA_URL!,
                      handleResolver: environment.BLUESKY_HANDLE_RESOLVER,
                  }
              })()
    const demoMode = environment.POSTDOT_DEMO_MODE
    // Demo mode keeps the egress policy fully enforced but never widens it:
    // configured private destinations are ignored, so SSRF protection stays
    // at its strictest on a public demo instance.
    const outboundPrivateDestinations = demoMode
        ? []
        : parsePrivateDestinationRules(
              environment.POSTDOT_OUTBOUND_PRIVATE_DESTINATIONS,
              'POSTDOT_OUTBOUND_PRIVATE_DESTINATIONS'
          )
    // Demo mode never sends outbound mail: SMTP configuration is ignored so
    // invitations and password resets cannot leave the demo instance.
    const email = demoMode ? undefined : createEmailConfig(environment)
    const oidc = createOidcConfig(environment)
    if (
        !demoMode &&
        environment.POSTDOT_REQUIRE_EMAIL_VERIFICATION_ON_INVITATION &&
        email === undefined
    ) {
        throw new Error(
            'POSTDOT_REQUIRE_EMAIL_VERIFICATION_ON_INVITATION requires a configured email transport'
        )
    }

    return {
        ...(oidc === undefined ? {} : { oidc }),
        environment: environment.NODE_ENV,
        server: {
            port: environment.PORT,
        },
        database: createDatabaseConfig(environment),
        media: createMediaConfig(environment),
        auth: {
            baseURL: environment.BETTER_AUTH_URL,
            secret: environment.BETTER_AUTH_SECRET,
            requireEmailVerificationOnInvitation:
                environment.POSTDOT_REQUIRE_EMAIL_VERIFICATION_ON_INVITATION,
        },
        ...(email === undefined ? {} : { email }),
        security: {
            mediaPublicUrlSecret: environment.POSTDOT_MEDIA_PUBLIC_URL_SECRET,
            publisherEncryptionKey: environment.POSTDOT_PUBLISHER_ENCRYPTION_KEY,
            publisherEncryptionKeyId: environment.POSTDOT_PUBLISHER_ENCRYPTION_KEY_ID,
            ...(environment.POSTDOT_SECRET_KEYRING_FILE === undefined
                ? {}
                : { secretKeyringFile: environment.POSTDOT_SECRET_KEYRING_FILE }),
        },
        publishers: {
            ...(instagramConfigId === undefined
                ? {}
                : { instagram: { configId: instagramConfigId } }),
            ...(linkedin === undefined ? {} : { linkedin }),
            ...(bluesky === undefined ? {} : { bluesky }),
            ...(x === undefined ? {} : { x }),
        },
        network: {
            privateDestinations: outboundPrivateDestinations,
            trustedProxies: parseTrustedProxies(environment.POSTDOT_TRUSTED_PROXIES),
        },
        web: {
            enabled: environment.POSTDOT_WEB_ENABLED,
            origin: environment.POSTDOT_WEB_ORIGIN,
            assetsDirectory: environment.POSTDOT_WEB_ASSETS_DIR,
            initialErrorReportingDsn: environment.POSTDOT_STUDIO_ERROR_REPORTING_DSN,
        },
        push: {
            relayUrl: environment.POSTDOT_PUSH_RELAY_URL,
        },
        logging: {
            enabled: environment.LOG_LEVEL !== 'silent',
            level: environment.LOG_LEVEL,
            pretty: environment.LOG_PRETTY,
        },
        ...(environment.POSTDOT_METRICS_ENABLED
            ? { metrics: { bearerToken: environment.POSTDOT_METRICS_TOKEN! } }
            : {}),
        designs: { rendererDirectory: environment.POSTDOT_DESIGN_RENDERER_DIR },
        mcp: { enabled: environment.POSTDOT_MCP_ENABLED },
        demo: {
            enabled: demoMode,
            ttlHours: environment.POSTDOT_DEMO_TTL_HOURS,
            maxWorkspaceMediaBytes: environment.POSTDOT_DEMO_MAX_WORKSPACE_MEDIA_BYTES,
        },
        trash:
            environment.POSTDOT_POST_TRASH_RETENTION_DAYS === undefined
                ? {}
                : { initialPostRetentionDays: environment.POSTDOT_POST_TRASH_RETENTION_DAYS },
        labs: {
            initialEnabledFeatures: parseLabsEnabledList(environment.POSTDOT_LABS_ENABLED),
        },
        ...(parseProjectBrowserAccessLevel(environment.POSTDOT_BROWSER_ACCESS) === undefined
            ? {}
            : {
                  browserAccess: {
                      initial: parseProjectBrowserAccessLevel(environment.POSTDOT_BROWSER_ACCESS),
                  },
              }),
        updates: { initialCheckForUpdates: environment.POSTDOT_UPDATE_CHECKS },
        usageTelemetry: {
            initialEnabled: parseTelemetrySeed(environment.POSTDOT_TELEMETRY),
            doNotTrack: parseDoNotTrack(environment.DO_NOT_TRACK),
            ...(source.POSTDOT_TELEMETRY_ENDPOINT === undefined
                ? {}
                : { endpointOverride: source.POSTDOT_TELEMETRY_ENDPOINT }),
        },
        assistant: createAssistantConfig(environment),
        bootstrap: createBootstrapConfig(environment),
    }
}

function createMediaConfig(environment: PostdotMediaEnvironment): PostdotConfig['media'] {
    const mediaS3Values = {
        bucket: environment.POSTDOT_MEDIA_S3_BUCKET,
        region: environment.POSTDOT_MEDIA_S3_REGION,
        endpoint: environment.POSTDOT_MEDIA_S3_ENDPOINT,
        accessKeyId: environment.POSTDOT_MEDIA_S3_ACCESS_KEY_ID,
        secretAccessKey: environment.POSTDOT_MEDIA_S3_SECRET_ACCESS_KEY,
        sessionToken: environment.POSTDOT_MEDIA_S3_SESSION_TOKEN,
        prefix: environment.POSTDOT_MEDIA_S3_PREFIX,
    }

    if (environment.POSTDOT_MEDIA_STORE === 's3') {
        if (
            mediaS3Values.bucket === undefined ||
            mediaS3Values.accessKeyId === undefined ||
            mediaS3Values.secretAccessKey === undefined
        ) {
            throw new Error(
                'POSTDOT_MEDIA_S3_BUCKET, POSTDOT_MEDIA_S3_ACCESS_KEY_ID, and POSTDOT_MEDIA_S3_SECRET_ACCESS_KEY are required when POSTDOT_MEDIA_STORE=s3'
            )
        }
        if (mediaS3Values.region === undefined && mediaS3Values.endpoint === undefined) {
            throw new Error(
                'POSTDOT_MEDIA_S3_REGION or POSTDOT_MEDIA_S3_ENDPOINT is required when POSTDOT_MEDIA_STORE=s3'
            )
        }
    }

    return {
        driver: environment.POSTDOT_MEDIA_STORE,
        directory: environment.POSTDOT_MEDIA_DIRECTORY,
        storeId: environment.POSTDOT_MEDIA_STORE_ID,
        maxObjectBytes: environment.POSTDOT_MEDIA_MAX_OBJECT_BYTES,
        maxSourceBytes: environment.POSTDOT_MEDIA_MAX_SOURCE_BYTES,
        temporaryVideoRetentionMs: environment.POSTDOT_TEMPORARY_VIDEO_RETENTION_DAYS * 86_400_000,
        uploadIntentTtlMs: environment.POSTDOT_MEDIA_UPLOAD_TTL_MS,
        deletionGracePeriodMs: environment.POSTDOT_MEDIA_DELETION_GRACE_MS,
        publicUrlLifetimeMs: environment.POSTDOT_MEDIA_PUBLIC_URL_TTL_MS,
        ...(environment.POSTDOT_MEDIA_STORE === 's3' && mediaS3Values.bucket !== undefined
            ? {
                  s3: {
                      bucket: mediaS3Values.bucket,
                      ...(mediaS3Values.region === undefined
                          ? {}
                          : { region: mediaS3Values.region }),
                      ...(mediaS3Values.endpoint === undefined
                          ? {}
                          : { endpoint: mediaS3Values.endpoint }),
                      accessKeyId: mediaS3Values.accessKeyId!,
                      secretAccessKey: mediaS3Values.secretAccessKey!,
                      ...(mediaS3Values.sessionToken === undefined
                          ? {}
                          : { sessionToken: mediaS3Values.sessionToken }),
                      ...(mediaS3Values.prefix === undefined
                          ? {}
                          : { prefix: mediaS3Values.prefix }),
                  },
              }
            : {}),
    }
}

function createOidcConfig(environment: PostdotEnvironment): PostdotConfig['oidc'] | undefined {
    const issuer = environment.POSTDOT_OIDC_ISSUER
    const clientId = environment.POSTDOT_OIDC_CLIENT_ID
    if (issuer === undefined && clientId === undefined) {
        if (
            environment.POSTDOT_OIDC_CLIENT_SECRET !== undefined ||
            environment.POSTDOT_OIDC_LABEL !== undefined
        ) {
            throw new Error(
                'POSTDOT_OIDC_ISSUER and POSTDOT_OIDC_CLIENT_ID are required for single sign-on'
            )
        }
        return undefined
    }
    if (issuer === undefined || clientId === undefined) {
        throw new Error('POSTDOT_OIDC_ISSUER and POSTDOT_OIDC_CLIENT_ID must be set together')
    }
    validateHttpUrl(issuer, 'POSTDOT_OIDC_ISSUER')
    return {
        issuerUrl: issuer,
        clientId,
        ...(environment.POSTDOT_OIDC_CLIENT_SECRET === undefined
            ? {}
            : { clientSecret: environment.POSTDOT_OIDC_CLIENT_SECRET }),
        buttonLabel: environment.POSTDOT_OIDC_LABEL ?? new URL(issuer).hostname,
        allowAutoCreate: environment.POSTDOT_OIDC_AUTO_CREATE,
    }
}

function createEmailConfig(environment: PostdotEnvironment): PostdotConfig['email'] | undefined {
    const hasEmailConfiguration =
        environment.POSTDOT_EMAIL_SMTP_HOST !== undefined ||
        environment.POSTDOT_EMAIL_SMTP_PORT !== undefined ||
        environment.POSTDOT_EMAIL_SMTP_SECURE ||
        environment.POSTDOT_EMAIL_SMTP_USERNAME !== undefined ||
        environment.POSTDOT_EMAIL_SMTP_PASSWORD !== undefined ||
        environment.POSTDOT_EMAIL_FROM !== undefined

    if (!hasEmailConfiguration) return undefined

    if (environment.POSTDOT_EMAIL_SMTP_HOST === undefined) {
        throw new Error(
            'POSTDOT_EMAIL_SMTP_HOST is required when email transport configuration is present'
        )
    }
    if (environment.POSTDOT_EMAIL_FROM === undefined) {
        throw new Error('POSTDOT_EMAIL_FROM is required when SMTP email delivery is enabled')
    }

    const hasUsername = environment.POSTDOT_EMAIL_SMTP_USERNAME !== undefined
    const hasPassword = environment.POSTDOT_EMAIL_SMTP_PASSWORD !== undefined
    if (hasUsername !== hasPassword) {
        throw new Error(
            'POSTDOT_EMAIL_SMTP_USERNAME and POSTDOT_EMAIL_SMTP_PASSWORD must be set together'
        )
    }

    return {
        smtp: {
            host: environment.POSTDOT_EMAIL_SMTP_HOST,
            port: environment.POSTDOT_EMAIL_SMTP_PORT ?? 587,
            secure: environment.POSTDOT_EMAIL_SMTP_SECURE,
            from: environment.POSTDOT_EMAIL_FROM,
            ...(hasUsername
                ? {
                      username: environment.POSTDOT_EMAIL_SMTP_USERNAME!,
                      password: environment.POSTDOT_EMAIL_SMTP_PASSWORD!,
                  }
                : {}),
        },
    }
}

function validateHttpUrl(value: string, variableName: string): void {
    let parsed: URL
    try {
        parsed = new URL(value)
    } catch {
        throw new Error(`${variableName} must be an absolute URL`)
    }
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
        throw new Error(`${variableName} must use http or https`)
    }
}

function validateHttpsUrl(value: string, variableName: string): void {
    validateHttpUrl(value, variableName)
    if (new URL(value).protocol !== 'https:') {
        throw new Error(`${variableName} must use https`)
    }
}

/**
 * Telemetry seed (SPEC-024): `true`/`1` and `false`/`0` in any case.
 * Unrecognized values warn and keep the default (on); an empty value is unset.
 */
function parseTelemetrySeed(value: string | undefined): boolean {
    if (value === undefined || value.trim() === '') return true
    const normalized = value.trim().toLowerCase()
    if (normalized === 'true' || normalized === '1') return true
    if (normalized === 'false' || normalized === '0') return false
    console.warn(
        `[postdot-config] POSTDOT_TELEMETRY="${value}" is not recognized; using true. ` +
            'Use true or false.'
    )
    return true
}

/**
 * Hard opt-out (SPEC-024): `1`/`true` in any case. Unrecognized non-empty
 * values warn and fail closed (treated as set), so a typo cannot enable sends.
 */
function parseDoNotTrack(value: string | undefined): boolean {
    if (value === undefined || value.trim() === '') return false
    const normalized = value.trim().toLowerCase()
    if (normalized === '1' || normalized === 'true') return true
    if (normalized === '0' || normalized === 'false') return false
    console.warn(
        `[postdot-config] DO_NOT_TRACK="${value}" is not recognized; treating it as set. ` +
            'Use 1 to opt out or 0 to allow.'
    )
    return true
}

function parseLabsEnabledList(value: string | undefined): readonly string[] {
    if (value === undefined) return []
    const unique = new Set<string>()
    for (const part of value.split(',')) {
        const trimmed = part.trim()
        if (trimmed.length > 0) unique.add(trimmed)
    }
    return [...unique]
}

export function decodeHexKey(value: string): Uint8Array {
    if (!/^[0-9a-fA-F]{64}$/.test(value)) {
        throw new Error('Publisher encryption key must be 64 hexadecimal characters')
    }

    const key = new Uint8Array(32)
    for (let index = 0; index < key.length; index += 1) {
        key[index] = Number.parseInt(value.slice(index * 2, index * 2 + 2), 16)
    }
    return key
}
