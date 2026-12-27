import { afterAll, beforeAll, beforeEach, describe, expect, test } from 'bun:test'

import { context, logs, propagation, SpanKind, trace } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import {
    InMemoryLogRecordExporter,
    LoggerProvider,
    SimpleLogRecordProcessor,
} from '@opentelemetry/sdk-logs'
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'
import { tracedFetcher } from '@postdot/custom-http'
import { Elysia } from 'elysia'

import { createPostdotLogger } from './plugins/logger'
import { readTelemetryStatus } from './telemetry'
import {
    createHttpTracingPlugin,
    emitProblemLog,
    requestPathForTelemetry,
    withWorkSpan,
} from './telemetry-instrumentation'

const spans = new InMemorySpanExporter()
const logRecords = new InMemoryLogRecordExporter()
const loggerProvider = new LoggerProvider({
    processors: [new SimpleLogRecordProcessor({ exporter: logRecords })],
})
const otelLogger = loggerProvider.getLogger('test')

beforeAll(() => {
    const contextManager = new AsyncLocalStorageContextManager()
    contextManager.enable()
    context.setGlobalContextManager(contextManager)
    propagation.setGlobalPropagator(new W3CTraceContextPropagator())
    trace.setGlobalTracerProvider(
        new TracerProvider({ spanProcessors: [new SimpleSpanProcessor({ exporter: spans })] })
    )
})

afterAll(() => {
    trace.disable()
    logs.disable()
    propagation.disable()
    context.disable()
})

beforeEach(() => {
    spans.reset()
    logRecords.reset()
})

describe('HTTP server spans', () => {
    const app = new Elysia()
        .use(createHttpTracingPlugin(true))
        .get('/api/things/:id', () => ({ ok: true }))
        .get('/api/broken', ({ set }) => {
            set.status = 503
            return { error: 'unavailable' }
        })
        .get('/api/media/public/:token', () => 'media')
        .get('/review/:token', () => 'review')
        .get('/review/fonts/:file', () => 'font')
        .get('/health', () => 'ok')

    test('names the span after the route template and records no query string', async () => {
        const response = await app.handle(
            new Request('http://postdot.test/api/things/42?token=secret')
        )
        expect(response.status).toBe(200)
        const [span] = spans.getFinishedSpans()
        expect(span?.name).toBe('GET /api/things/:id')
        expect(span?.kind).toBe(SpanKind.SERVER)
        expect(span?.attributes['http.route']).toBe('/api/things/:id')
        expect(span?.attributes['url.path']).toBe('/api/things/42')
        expect(span?.attributes['http.response.status_code']).toBe(200)
        expect(JSON.stringify(span?.attributes)).not.toContain('secret')
    })

    test('redacts signed media path tokens from server spans', async () => {
        await app.handle(new Request('http://postdot.test/api/media/public/signed-secret'))
        const [span] = spans.getFinishedSpans()
        expect(span?.attributes['url.path']).toBe('/api/media/public/:token')
        expect(JSON.stringify(span?.attributes)).not.toContain('signed-secret')
    })

    test('redacts invitation and password reset tokens from server spans', async () => {
        for (const path of [
            '/api/access/invitations/invite-secret',
            '/api/auth/reset-password/reset-secret',
        ]) {
            spans.reset()
            await app.handle(new Request(`http://postdot.test${path}`))
            const [span] = spans.getFinishedSpans()
            expect(String(span?.attributes['url.path'])).toEndWith('/:token')
            expect(JSON.stringify([span?.name, span?.attributes])).not.toMatch(
                /invite-secret|reset-secret/
            )
        }
    })

    test('redacts a review link token from server spans but keeps the font path', async () => {
        const token = 'review-link-secret-token-43-characters-xy'
        spans.reset()
        await app.handle(new Request(`http://postdot.test/review/${token}`))
        const [span] = spans.getFinishedSpans()
        expect(String(span?.attributes['url.path'])).toBe('/review/:token')
        expect(JSON.stringify([span?.name, span?.attributes])).not.toContain(token)

        spans.reset()
        await app.handle(new Request('http://postdot.test/review/fonts/host-grotesk.woff2'))
        const [fontSpan] = spans.getFinishedSpans()
        expect(String(fontSpan?.attributes['url.path'])).toBe('/review/fonts/host-grotesk.woff2')
    })

    test('keeps the suffix after a redacted path token', () => {
        expect(requestPathForTelemetry('/api/media/public/abc/file.png')).toBe(
            '/api/media/public/:token/file.png'
        )
        expect(requestPathForTelemetry('/api/things/42')).toBe('/api/things/42')
    })

    test('keeps route templates and fixed segments under a token prefix', () => {
        expect(requestPathForTelemetry('/api/access/invitations/accept')).toBe(
            '/api/access/invitations/accept'
        )
        expect(requestPathForTelemetry('/api/access/invitations/:invitationId')).toBe(
            '/api/access/invitations/:invitationId'
        )
    })

    test('continues the trace from an incoming traceparent header', async () => {
        const traceId = '4bf92f3577b34da6a3ce929d0e0e4736'
        await app.handle(
            new Request('http://postdot.test/api/things/1', {
                headers: { traceparent: `00-${traceId}-00f067aa0ba902b7-01` },
            })
        )
        expect(spans.getFinishedSpans()[0]?.spanContext().traceId).toBe(traceId)
    })

    test('marks server errors and skips health probes', async () => {
        await app.handle(new Request('http://postdot.test/api/broken'))
        await app.handle(new Request('http://postdot.test/health'))
        const finished = spans.getFinishedSpans()
        expect(finished).toHaveLength(1)
        expect(finished[0]?.attributes['http.response.status_code']).toBe(503)
        expect(finished[0]?.status.code).toBe(2)
    })

    test('gives unknown paths one span name, not one per path', async () => {
        await app.handle(new Request('http://postdot.test/wp-admin/install.php'))
        expect(spans.getFinishedSpans()[0]?.name).toBe('GET unmatched')
    })

    test('adds nothing when export is off', async () => {
        const off = new Elysia().use(createHttpTracingPlugin(false)).get('/api/things', () => 'ok')
        await off.handle(new Request('http://postdot.test/api/things'))
        expect(spans.getFinishedSpans()).toHaveLength(0)
    })
})

describe('outgoing calls and background work', () => {
    test('a platform call is a child of its work span and sends no traceparent', async () => {
        const seenHeaders: Headers[] = []
        const fetcher = tracedFetcher(async (_input, init) => {
            seenHeaders.push(new Headers(init?.headers))
            return new Response('{}', { status: 201 })
        })
        await withWorkSpan('postdot.publication.deliver', {}, () =>
            fetcher('https://mastodon.example/api/v1/statuses?access_token=secret', {
                method: 'post',
            })
        )
        const finished = spans.getFinishedSpans()
        const client = finished.find(span => span.kind === SpanKind.CLIENT)
        const work = finished.find(span => span.name === 'postdot.publication.deliver')
        expect(client?.name).toBe('POST mastodon.example')
        expect(client?.attributes['server.address']).toBe('mastodon.example')
        expect(client?.attributes['url.path']).toBeUndefined()
        expect(client?.attributes['http.response.status_code']).toBe(201)
        expect(JSON.stringify(client?.attributes)).not.toContain('secret')
        expect(client?.parentSpanContext?.spanId).toBe(work?.spanContext().spanId)
        expect(seenHeaders[0]?.has('traceparent')).toBe(false)
    })

    test('outbound exceptions do not export request URLs', async () => {
        const url = 'https://provider.test/oauth/access_token?client_secret=synthetic-secret'
        const fetcher = tracedFetcher(async () => {
            throw new Error(`Failed to fetch ${url}`)
        })
        await expect(fetcher(url)).rejects.toThrow(url)
        const [span] = spans.getFinishedSpans()
        expect(span?.status.code).toBe(2)
        expect(JSON.stringify(span?.events)).not.toContain('synthetic-secret')
    })

    test('a failed work item records the error', async () => {
        await expect(
            withWorkSpan('postdot.webhook.deliver', {}, async () => {
                throw new Error('refused')
            })
        ).rejects.toThrow('refused')
        expect(spans.getFinishedSpans()[0]?.status.code).toBe(2)
    })
})

describe('logs', () => {
    test('API log lines are exported with the active trace and still written out', async () => {
        const written: string[] = []
        const originalWrite = process.stdout.write.bind(process.stdout)
        process.stdout.write = ((chunk: string) => {
            written.push(chunk)
            return true
        }) as typeof process.stdout.write
        try {
            const logger = createPostdotLogger(
                { enabled: true, level: 'info', pretty: false },
                otelLogger
            )
            await withWorkSpan('request', {}, async () => {
                logger.warn({ path: '/api/things', status: 404 }, 'request completed')
            })
        } finally {
            process.stdout.write = originalWrite
        }
        expect(written.join('')).toContain('request completed')
        const [record] = logRecords.getFinishedLogRecords()
        expect(record?.body).toBe('request completed')
        expect(record?.severityText).toBe('WARN')
        expect(record?.attributes.status).toBe(404)
        expect(record?.spanContext?.traceId).toBe(
            spans.getFinishedSpans()[0]?.spanContext().traceId
        )
    })

    test('recorded problems become error logs', () => {
        emitProblemLog(otelLogger, {
            source: 'worker',
            code: 'publication_worker_error',
            message: 'The publication worker stopped.',
        })
        const [record] = logRecords.getFinishedLogRecords()
        expect(record?.severityText).toBe('ERROR')
        expect(record?.attributes['postdot.problem.code']).toBe('publication_worker_error')
    })
})

describe('readTelemetryStatus', () => {
    test('is off without an endpoint or when disabled', () => {
        expect(readTelemetryStatus({}).enabled).toBe(false)
        expect(
            readTelemetryStatus({
                OTEL_EXPORTER_OTLP_ENDPOINT: 'http://collector:4318',
                OTEL_SDK_DISABLED: 'true',
            }).enabled
        ).toBe(false)
    })

    test('shows only the endpoint origin, never credentials, path or headers', () => {
        const status = readTelemetryStatus({
            OTEL_EXPORTER_OTLP_ENDPOINT: 'https://user:pass@collector.example:4318/otlp?key=x',
            OTEL_EXPORTER_OTLP_HEADERS: 'Authorization=Bearer%20secret',
            OTEL_EXPORTER_OTLP_PROTOCOL: 'http/json',
            OTEL_RESOURCE_ATTRIBUTES: 'service.name=postdot-eu',
        })
        expect(status).toEqual({
            enabled: true,
            endpointOrigin: 'https://collector.example:4318',
            protocol: 'http/json',
            serviceName: 'postdot-eu',
        })
    })
})

describe('secret path redaction in telemetry', () => {
    test('redacts export download tokens and backup download tickets from server paths', () => {
        expect(requestPathForTelemetry('/api/project-exports/export-secret-token')).toBe(
            '/api/project-exports/:token'
        )
        expect(requestPathForTelemetry('/api/settings/backups/downloads/backup-ticket-123')).toBe(
            '/api/settings/backups/downloads/:token'
        )
    })

    test('omits arbitrary secret URL paths from outbound client spans by default', async () => {
        const fakeFetch = tracedFetcher(async () => new Response('ok', { status: 200 }))
        const urls = [
            'https://api.telegram.org/bot123456:TG_SECRET_TOKEN/sendMessage',
            'https://discord.com/api/webhooks/123456789/DISCORD_SECRET_TOKEN',
            'https://hooks.slack.com/services/T000/B000/SLACK_SECRET_TOKEN',
            'https://hooks.example.com/custom/CUSTOM_PATH_SECRET/publish',
        ]
        for (const url of urls) {
            await fakeFetch(url, { method: 'POST' })
        }
        const serialized = JSON.stringify(spans.getFinishedSpans().map(span => span.attributes))
        expect(serialized).not.toContain('TG_SECRET_TOKEN')
        expect(serialized).not.toContain('DISCORD_SECRET_TOKEN')
        expect(serialized).not.toContain('SLACK_SECRET_TOKEN')
        expect(serialized).not.toContain('CUSTOM_PATH_SECRET')
        for (const span of spans.getFinishedSpans()) {
            expect(span.attributes['url.path']).toBeUndefined()
        }
    })
})
