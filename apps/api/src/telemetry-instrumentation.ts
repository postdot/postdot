import {
    context,
    propagation,
    SeverityNumber,
    SpanKind,
    SpanStatusCode,
    trace,
    type Attributes,
    type Span,
    type Logger as OtelLogger,
} from '@opentelemetry/api'
import { Elysia } from 'elysia'

const unTracedPaths = new Set(['/health', '/ready', '/metrics'])
const routedSpans = new WeakSet<Span>()

// Routes whose segment after the prefix is a bearer token.
const tokenPathPrefixes = [
    '/api/media/public/',
    '/api/access/invitations/',
    '/api/auth/reset-password/',
    '/api/project-exports/',
    '/api/settings/backups/downloads/',
    '/review/',
    '/share/',
    '/connect/',
] as const
// Fixed segments that share a token prefix but carry no secret.
const literalTokenSegments = new Set(['accept', 'fonts', 'result'])

/** Replace a bearer token carried in the request path before it reaches logs or spans. */
export function requestPathForTelemetry(path: string): string {
    const prefix = tokenPathPrefixes.find(candidate => path.startsWith(candidate))
    if (prefix === undefined) return path
    const rest = path.slice(prefix.length)
    const separator = rest.indexOf('/')
    const segment = separator === -1 ? rest : rest.slice(0, separator)
    // A route template (":invitationId") or a fixed segment is not a secret.
    if (segment.startsWith(':') || literalTokenSegments.has(segment)) return path
    return `${prefix}:token${separator === -1 ? '' : rest.slice(separator)}`
}

/**
 * Server spans for every HTTP request, named after the matched route template. Spans record
 * the method, route, path and status only: no headers, cookies, query strings or bodies.
 * Incoming `traceparent` headers are honoured so a reverse proxy's trace continues here.
 * When export is off this returns an empty plugin, adding no hook to the router.
 */
export function createHttpTracingPlugin(enabled: boolean) {
    if (!enabled) return new Elysia({ name: 'postdot-http-tracing-disabled' })
    const tracer = trace.getTracer('postdot-api')
    return new Elysia({ name: 'postdot-http-tracing' })
        .wrap(handle => request => {
            const url = new URL(request.url)
            if (unTracedPaths.has(url.pathname)) return handle(request)
            const path = requestPathForTelemetry(url.pathname)
            const parent = propagation.extract(
                context.active(),
                Object.fromEntries(request.headers.entries())
            )
            return tracer.startActiveSpan(
                `${request.method} ${path}`,
                {
                    kind: SpanKind.SERVER,
                    attributes: {
                        'http.request.method': request.method,
                        'url.path': path,
                        'url.scheme': url.protocol.replace(':', ''),
                    },
                },
                parent,
                async span => {
                    try {
                        const response = await handle(request)
                        span.setAttribute('http.response.status_code', response.status)
                        // An unknown path is not a route: one name for all, not one per path.
                        if (response.status === 404 && !routedSpans.has(span))
                            span.updateName(`${request.method} unmatched`)
                        if (response.status >= 500) span.setStatus({ code: SpanStatusCode.ERROR })
                        return response
                    } catch (error) {
                        span.recordException({ name: 'RequestError' })
                        span.setStatus({ code: SpanStatusCode.ERROR })
                        throw error
                    } finally {
                        span.end()
                    }
                }
            )
        })
        .onTransform(({ request, route }) => {
            if (!route) return
            const span = trace.getActiveSpan()
            if (span === undefined) return
            routedSpans.add(span)
            span.updateName(`${request.method} ${route}`)
            span.setAttribute('http.route', route)
        })
        .as('global')
}

/**
 * Runs background work (a publication delivery, a webhook delivery, an e-mail) in its own
 * span, so the platform calls it makes appear as its children. A no-op tracer is used when
 * export is off.
 */
export function withWorkSpan<T>(
    name: string,
    attributes: Attributes,
    work: () => Promise<T>
): Promise<T> {
    return trace
        .getTracer('postdot-worker')
        .startActiveSpan(name, { kind: SpanKind.INTERNAL, attributes }, async span => {
            try {
                return await work()
            } catch (error) {
                span.recordException({ name: 'BackgroundWorkError' })
                span.setStatus({ code: SpanStatusCode.ERROR })
                throw error
            } finally {
                span.end()
            }
        })
}

const pinoSeverity: Record<number, { readonly number: SeverityNumber; readonly text: string }> = {
    10: { number: SeverityNumber.TRACE, text: 'TRACE' },
    20: { number: SeverityNumber.DEBUG, text: 'DEBUG' },
    30: { number: SeverityNumber.INFO, text: 'INFO' },
    40: { number: SeverityNumber.WARN, text: 'WARN' },
    50: { number: SeverityNumber.ERROR, text: 'ERROR' },
    60: { number: SeverityNumber.FATAL, text: 'FATAL' },
}

/**
 * Sends one Pino JSON line to OpenTelemetry as a log record. Runs synchronously inside the
 * logging call, so the record carries the active span's trace and span identifiers.
 */
export function emitPinoLine(logger: OtelLogger, line: string): void {
    let record: Record<string, unknown>
    try {
        record = JSON.parse(line) as Record<string, unknown>
    } catch {
        return
    }
    const { level, time, msg, ...fields } = record
    const severity = typeof level === 'number' ? pinoSeverity[level] : undefined
    const attributes: Attributes = {}
    for (const [key, value] of Object.entries(fields)) {
        if (typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean')
            attributes[key] = value
    }
    logger.emit({
        ...(severity === undefined
            ? {}
            : { severityNumber: severity.number, severityText: severity.text }),
        body: typeof msg === 'string' ? msg : '',
        attributes,
        ...(typeof time === 'string' ? { timestamp: new Date(time) } : {}),
        context: context.active(),
    })
}

/** Records an installation problem (already redacted) as an OpenTelemetry error log. */
export function emitProblemLog(
    logger: OtelLogger,
    problem: { readonly source: string; readonly code: string; readonly message: string }
): void {
    logger.emit({
        severityNumber: SeverityNumber.ERROR,
        severityText: 'ERROR',
        body: problem.message,
        attributes: {
            'postdot.problem.source': problem.source,
            'postdot.problem.code': problem.code,
        },
        context: context.active(),
    })
}
