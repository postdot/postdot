import {
    createRelayHandler,
    DEFAULT_BACKOFF_MS,
    DEFAULT_MAX_ATTEMPTS,
    DEFAULT_RELAY_EVENTS,
    DEFAULT_REPLAY_WINDOW_SECONDS,
    DEFAULT_TIMEOUT_MS,
    SqliteEventStore,
    type RelayConfig,
} from './relay'

function readRequiredEnv(env: Record<string, string | undefined>, name: string): string {
    const value = env[name]?.trim() ?? ''
    if (value.length === 0) {
        throw new Error(`Missing required environment variable: ${name}`)
    }
    return value
}

function readOptionalInt(
    env: Record<string, string | undefined>,
    name: string,
    fallback: number
): number {
    const raw = env[name]?.trim()
    if (raw === undefined || raw.length === 0) return fallback
    const parsed = Number(raw)
    if (!Number.isInteger(parsed) || parsed < 0) {
        throw new Error(`Environment variable ${name} must be a non-negative integer`)
    }
    return parsed
}

export function loadConfigFromEnv(env: Record<string, string | undefined>): {
    readonly host: string
    readonly port: number
    readonly dbPath: string
    readonly relay: RelayConfig
} {
    const webhookSecret = readRequiredEnv(env, 'POSTDOT_WEBHOOK_SECRET')
    const previousWebhookSecret = env.POSTDOT_WEBHOOK_PREVIOUS_SECRET?.trim() || undefined
    const routineUrl = readRequiredEnv(env, 'GROK_BOT_ROUTINE_URL')
    const routineToken = readRequiredEnv(env, 'GROK_BOT_ROUTINE_TOKEN')

    let parsedRoutineUrl: URL
    try {
        parsedRoutineUrl = new URL(routineUrl)
    } catch {
        throw new Error('GROK_BOT_ROUTINE_URL must be a valid URL')
    }
    const allowInsecureHttp = env.POSTDOT_RELAY_ALLOW_INSECURE_HTTP === 'true'
    if (
        parsedRoutineUrl.protocol !== 'https:' &&
        !(allowInsecureHttp && parsedRoutineUrl.protocol === 'http:')
    ) {
        throw new Error('GROK_BOT_ROUTINE_URL must use https://')
    }

    const rawEvents = env.POSTDOT_RELAY_EVENTS?.trim()
    const allowedEvents =
        rawEvents && rawEvents.length > 0
            ? rawEvents
                  .split(',')
                  .map(item => item.trim())
                  .filter(item => item.length > 0)
            : [...DEFAULT_RELAY_EVENTS]

    const port = readOptionalInt(env, 'PORT', 8787)
    const host = env.HOST?.trim() || '0.0.0.0'
    const dbPath = env.POSTDOT_RELAY_DB_PATH?.trim() || './relay.sqlite'
    const webhookPath = env.POSTDOT_RELAY_PATH?.trim() || '/webhook'
    const instanceKey = env.POSTDOT_INSTANCE_ID?.trim() || 'default'

    return {
        host,
        port,
        dbPath,
        relay: {
            webhookSecret,
            previousWebhookSecret,
            routineUrl: parsedRoutineUrl.toString(),
            routineToken,
            allowedEvents,
            instanceKey,
            webhookPath,
            replayWindowSeconds: readOptionalInt(
                env,
                'POSTDOT_RELAY_REPLAY_WINDOW_SECONDS',
                DEFAULT_REPLAY_WINDOW_SECONDS
            ),
            maxAttempts: readOptionalInt(env, 'GROK_BOT_MAX_ATTEMPTS', DEFAULT_MAX_ATTEMPTS),
            backoffMs: readOptionalInt(env, 'GROK_BOT_BACKOFF_MS', DEFAULT_BACKOFF_MS),
            timeoutMs: readOptionalInt(env, 'GROK_BOT_TIMEOUT_MS', DEFAULT_TIMEOUT_MS),
        },
    }
}

if (import.meta.main) {
    const config = loadConfigFromEnv(process.env)
    const store = new SqliteEventStore(config.dbPath)
    const handler = createRelayHandler(config.relay, { store })

    const server = Bun.serve({
        hostname: config.host,
        port: config.port,
        fetch: handler,
    })

    console.log(
        JSON.stringify({
            level: 'info',
            event: 'relay.started',
            host: config.host,
            port: server.port,
            webhookPath: config.relay.webhookPath,
            events: config.relay.allowedEvents,
        })
    )

    const shutdown = () => {
        server.stop()
        store.close()
        process.exit(0)
    }

    process.on('SIGINT', shutdown)
    process.on('SIGTERM', shutdown)
}
