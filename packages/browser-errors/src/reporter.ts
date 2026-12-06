import { parseErrorReportingDsn } from './dsn'

const errorTypes = {
    runtime: 'BrowserError',
    rejection: 'UnhandledRejection',
    route: 'RouteError',
    chunk: 'ChunkLoadError',
}

export type BrowserErrorSource = keyof typeof errorTypes

function readFrames(error: unknown, origin: string, isLoadedAsset: (url: string) => boolean) {
    if (!(error instanceof Error) || typeof error.stack !== 'string') return []
    const frames: { filename: string; lineno: number; colno: number; in_app: true }[] = []
    // Ignore the error message, functions, external scripts and non-bundled paths.
    for (const line of error.stack.slice(0, 16_384).split('\n')) {
        const match = /(?:^|[(\s@])(https?:\/\/[^\s()]+):(\d{1,7}):(\d{1,7})\)?$/.exec(line)
        if (!match) continue
        const url = URL.parse(match[1]!)
        if (url?.origin !== origin) continue
        // Keep only the generated chunk fingerprint. File paths and URL metadata can carry PII.
        const hash = /^\/assets\/[\w.-]+-([\w-]{8})\.js$/.exec(url.pathname)?.[1]
        if (!hash || !isLoadedAsset(url.origin + url.pathname)) continue
        frames.push({
            filename: `app:///assets/${hash}.js`,
            lineno: Number(match[2]),
            colno: Number(match[3]),
            in_app: true,
        })
        if (frames.length === 20) break
    }
    return frames.reverse()
}

/** Build an allowlisted exception. Never copy an event, exception, or request wholesale. */
export function scrubBrowserError(
    error: unknown,
    source: BrowserErrorSource,
    origin: string,
    isLoadedAsset: (url: string) => boolean
) {
    const frames = readFrames(error, origin, isLoadedAsset)
    if (frames.length === 0 && source !== 'chunk') return null
    return {
        type: errorTypes[source],
        ...(frames.length ? { stacktrace: { frames } } : {}),
    }
}

export function startBrowserErrorReporter({
    dsn,
    surface,
    release,
    isCurrent,
}: {
    dsn: string
    surface: 'studio' | 'docs'
    release?: string
    isCurrent?: () => Promise<boolean>
}): () => void {
    const target = parseErrorReportingDsn(dsn)
    if (!target) return () => {}
    const { endpoint } = target

    const controller = new AbortController()
    const seen = new Set<string>()
    const safeRelease = /^[\da-f]{40}$/i.test(release ?? '') ? release : undefined

    function isLoadedAsset(url: string) {
        const timings = performance.getEntriesByName(url, 'resource') as PerformanceResourceTiming[]
        return timings.some(
            entry => entry.initiatorType === 'script' || entry.initiatorType === 'link'
        )
    }

    async function capture(error: unknown, source: BrowserErrorSource) {
        if (seen.size >= 10) return
        try {
            const exception = scrubBrowserError(
                error,
                source,
                window.location.origin,
                isLoadedAsset
            )
            if (!exception) return
            const fingerprint = JSON.stringify(exception)
            if (seen.has(fingerprint)) return
            seen.add(fingerprint)

            if (isCurrent && !(await isCurrent())) return
            if (controller.signal.aborted) return

            const eventId = crypto.randomUUID().replaceAll('-', '')
            const envelope = [
                JSON.stringify({ event_id: eventId }),
                JSON.stringify({ type: 'event' }),
                JSON.stringify({
                    event_id: eventId,
                    timestamp: Date.now() / 1000,
                    platform: 'javascript',
                    level: 'error',
                    release: safeRelease,
                    tags: { surface },
                    exception: { values: [exception] },
                }),
            ].join('\n')
            await fetch(endpoint, {
                method: 'POST',
                headers: { 'content-type': 'text/plain' },
                body: envelope,
                credentials: 'omit',
                referrerPolicy: 'no-referrer',
                redirect: 'error',
                keepalive: true,
                signal: controller.signal,
            })
        } catch {
            // Reporting is best effort. Even a custom Error.stack getter can throw.
        }
    }

    const options = { signal: controller.signal }
    window.addEventListener('error', event => void capture(event.error, 'runtime'), options)
    window.addEventListener(
        'unhandledrejection',
        event => void capture(event.reason, 'rejection'),
        options
    )
    window.addEventListener('vite:preloadError', () => void capture(null, 'chunk'), options)
    window.addEventListener(
        'postdot:route-error',
        event => void capture((event as CustomEvent<unknown>).detail, 'route'),
        options
    )
    return () => controller.abort()
}
