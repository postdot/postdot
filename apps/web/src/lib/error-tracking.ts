interface SentryBrowserLike {
    init(options: Record<string, unknown>): void
    captureException(error: unknown): void
}

/**
 * Client-side stale-chunk recovery and optional error reporting for Studio.
 *
 * Sentry (`@sentry/browser`) is loaded dynamically after first paint only when
 * `VITE_SENTRY_DSN` is supplied at build time; self-hosted deployments without
 * a DSN ship zero reporting overhead.
 */
interface ErrorTrackingEnv {
    VITE_SENTRY_DSN?: string
    VITE_APP_RELEASE?: string
}

const viteEnv = (import.meta as { env?: ErrorTrackingEnv }).env
const sentryDsn = viteEnv?.VITE_SENTRY_DSN ?? ''
const appRelease = viteEnv?.VITE_APP_RELEASE ?? ''

const CHUNK_RELOAD_KEY = 'postdot:web-chunk-reload-at'
const CHUNK_RELOAD_WINDOW_MS = 30_000
const MAX_QUEUED_ERRORS = 20

let installed = false
let sentryLoading = false
let sentryClient: SentryBrowserLike | null = null
const queuedErrors: unknown[] = []

function loadSentry(): void {
    if (!sentryDsn || sentryLoading || sentryClient || typeof window === 'undefined') return
    sentryLoading = true

    void import('@sentry/browser')
        .then(Sentry => {
            Sentry.init({
                dsn: sentryDsn,
                release: appRelease || undefined,
                tracesSampleRate: 0,
                sendClientReports: false,
            })
            sentryClient = Sentry
            for (const err of queuedErrors.splice(0)) {
                Sentry.captureException(err)
            }
        })
        .catch(() => {
            sentryLoading = false
        })
}

export function reportError(error: unknown): void {
    if (!sentryDsn || typeof window === 'undefined') return

    if (sentryClient) {
        sentryClient.captureException(error)
        return
    }

    if (queuedErrors.length < MAX_QUEUED_ERRORS) {
        queuedErrors.push(error)
    }
    loadSentry()
}

function shouldReloadForStaleChunk(): boolean {
    try {
        const last = Number(window.sessionStorage.getItem(CHUNK_RELOAD_KEY) ?? '0')
        if (Number.isFinite(last) && Date.now() - last < CHUNK_RELOAD_WINDOW_MS) {
            return false
        }
        window.sessionStorage.setItem(CHUNK_RELOAD_KEY, String(Date.now()))
        return true
    } catch {
        return false
    }
}

export function installErrorTracking(): void {
    if (installed || typeof window === 'undefined') return
    installed = true

    window.addEventListener('vite:preloadError', event => {
        reportError(event.payload)
        if (shouldReloadForStaleChunk()) {
            event.preventDefault()
            window.location.reload()
        }
    })

    if (!sentryDsn) return

    const schedule = () => {
        if ('requestIdleCallback' in window) {
            window.requestIdleCallback(() => loadSentry(), { timeout: 3000 })
        } else {
            globalThis.setTimeout(() => loadSentry(), 1500)
        }
    }

    if (document.readyState === 'complete') {
        schedule()
    } else {
        window.addEventListener('load', schedule, { once: true })
    }
}
