import { context, logs, propagation, trace, type Logger as OtelLogger } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import { OTLPLogExporter as OTLPLogHttpExporter } from '@opentelemetry/exporter-logs-otlp-http'
import { OTLPLogExporter as OTLPLogProtoExporter } from '@opentelemetry/exporter-logs-otlp-proto'
import { OTLPTraceExporter as OTLPTraceHttpExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { OTLPTraceExporter as OTLPTraceProtoExporter } from '@opentelemetry/exporter-trace-otlp-proto'
import {
    detectResources,
    resourceAttributesEnvDetector,
    resourceFromAttributes,
    serviceNameEnvDetector,
} from '@opentelemetry/resources'
import {
    BatchLogRecordProcessor,
    LoggerProvider,
    SimpleLogRecordProcessor,
} from '@opentelemetry/sdk-logs'
import {
    BatchSpanProcessor,
    SimpleSpanProcessor,
    TracerProvider,
} from '@opentelemetry/sdk-trace'

import type { EnvironmentSource } from './environment'

export const TELEMETRY_SHUTDOWN_TIMEOUT_MS = 2_000
export const DEFAULT_TELEMETRY_SERVICE_NAME = 'postdot'

export type TelemetryProtocol = 'http/protobuf' | 'http/json'

export interface TelemetryStatusSummary {
    readonly enabled: boolean
    readonly endpointOrigin: string | null
    readonly protocol: TelemetryProtocol
    readonly serviceName: string
}

export interface TelemetryInitOptions {
    readonly env?: EnvironmentSource
    /** Use synchronous simple processors instead of batching (intended for fast tests). */
    readonly simpleProcessors?: boolean
}

export interface TelemetryHandle {
    readonly status: TelemetryStatusSummary
    readonly tracerProvider: TracerProvider | null
    readonly loggerProvider: LoggerProvider | null
    readonly otelLogger: OtelLogger | null
    shutdown(timeoutMs?: number): Promise<void>
}

interface ParsedTelemetryEnv {
    readonly status: TelemetryStatusSummary
    readonly baseEndpoint: string | null
    readonly tracesEndpoint: string | null
    readonly logsEndpoint: string | null
}

function parseValidHttpUrl(raw: string | undefined): URL | null {
    const trimmed = raw?.trim()
    if (!trimmed) return null
    try {
        const parsed = new URL(trimmed)
        if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
            return null
        }
        return parsed
    } catch {
        return null
    }
}

function parseServiceNameFromResourceAttributes(raw: string | undefined): string | null {
    const trimmed = raw?.trim()
    if (!trimmed) return null
    for (const pair of trimmed.split(',')) {
        const separatorIndex = pair.indexOf('=')
        if (separatorIndex <= 0) continue
        const key = pair.slice(0, separatorIndex).trim()
        const value = pair.slice(separatorIndex + 1).trim()
        if (key === 'service.name' && value.length > 0) {
            try {
                return decodeURIComponent(value)
            } catch {
                return value
            }
        }
    }
    return null
}

function resolveProtocol(raw: string | undefined): TelemetryProtocol {
    const normalized = raw?.trim().toLowerCase()
    if (normalized === 'http/json') return 'http/json'
    return 'http/protobuf'
}

function parseTelemetryEnv(source: EnvironmentSource = process.env): ParsedTelemetryEnv {
    const protocol = resolveProtocol(source.OTEL_EXPORTER_OTLP_PROTOCOL)
    const explicitServiceName = source.OTEL_SERVICE_NAME?.trim()
    const serviceName =
        (explicitServiceName && explicitServiceName.length > 0 ? explicitServiceName : null) ??
        parseServiceNameFromResourceAttributes(source.OTEL_RESOURCE_ATTRIBUTES) ??
        DEFAULT_TELEMETRY_SERVICE_NAME

    const disabled = source.OTEL_SDK_DISABLED?.trim().toLowerCase() === 'true'
    if (disabled) {
        return {
            status: {
                enabled: false,
                endpointOrigin: null,
                protocol,
                serviceName,
            },
            baseEndpoint: null,
            tracesEndpoint: null,
            logsEndpoint: null,
        }
    }

    const baseUrl = parseValidHttpUrl(source.OTEL_EXPORTER_OTLP_ENDPOINT)
    const tracesUrl = parseValidHttpUrl(source.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT)
    const logsUrl = parseValidHttpUrl(source.OTEL_EXPORTER_OTLP_LOGS_ENDPOINT)
    const primaryUrl = baseUrl ?? tracesUrl ?? logsUrl

    if (primaryUrl === null) {
        return {
            status: {
                enabled: false,
                endpointOrigin: null,
                protocol,
                serviceName,
            },
            baseEndpoint: null,
            tracesEndpoint: null,
            logsEndpoint: null,
        }
    }

    return {
        status: {
            enabled: true,
            // URL.origin includes only protocol + host + port, stripping userinfo, path, query, and hash.
            endpointOrigin: primaryUrl.origin,
            protocol,
            serviceName,
        },
        baseEndpoint: baseUrl ? sanitizeEndpointUrl(baseUrl) : null,
        tracesEndpoint: tracesUrl ? sanitizeEndpointUrl(tracesUrl) : null,
        logsEndpoint: logsUrl ? sanitizeEndpointUrl(logsUrl) : null,
    }
}

function sanitizeEndpointUrl(url: URL): string {
    const clone = new URL(url.toString())
    clone.username = ''
    clone.password = ''
    return clone.toString()
}

function joinSignalPath(baseUrlString: string, signalSuffix: string): string {
    const url = new URL(baseUrlString)
    const basePath = url.pathname.replace(/\/+$/, '')
    url.pathname = `${basePath}/${signalSuffix}`
    return url.toString()
}

/**
 * Returns a redacted summary of the OpenTelemetry export state from standard `OTEL_*` variables.
 * Never includes `OTEL_EXPORTER_OTLP_HEADERS`, URL userinfo, paths, or query parameters.
 */
export function readTelemetryStatus(source: EnvironmentSource = process.env): TelemetryStatusSummary {
    return parseTelemetryEnv(source).status
}

let activeTelemetry: TelemetryHandle | null = null

export function getActiveTelemetry(): TelemetryHandle | null {
    return activeTelemetry
}

/**
 * Initializes OpenTelemetry trace and log export when enabled by `OTEL_*` environment variables.
 * When disabled or unconfigured, registers no providers, processors, or context managers.
 */
export function initializeTelemetry(options: TelemetryInitOptions = {}): TelemetryHandle {
    const parsed = parseTelemetryEnv(options.env ?? process.env)
    if (!parsed.status.enabled) {
        return {
            status: parsed.status,
            tracerProvider: null,
            loggerProvider: null,
            otelLogger: null,
            async shutdown() {},
        }
    }

    const contextManager = new AsyncLocalStorageContextManager()
    contextManager.enable()
    context.setGlobalContextManager(contextManager)
    propagation.setGlobalPropagator(new W3CTraceContextPropagator())

    const detected = detectResources({
        detectors: [resourceAttributesEnvDetector, serviceNameEnvDetector],
    })
    const resource = resourceFromAttributes({
        'service.name': parsed.status.serviceName,
    }).merge(detected)

    const resolvedTracesUrl =
        parsed.tracesEndpoint ??
        (parsed.baseEndpoint ? joinSignalPath(parsed.baseEndpoint, 'v1/traces') : null)
    const resolvedLogsUrl =
        parsed.logsEndpoint ??
        (parsed.baseEndpoint ? joinSignalPath(parsed.baseEndpoint, 'v1/logs') : null)

    let tracerProvider: TracerProvider | null = null
    if (resolvedTracesUrl !== null) {
        const traceExporter =
            parsed.status.protocol === 'http/json'
                ? new OTLPTraceHttpExporter({ url: resolvedTracesUrl })
                : new OTLPTraceProtoExporter({ url: resolvedTracesUrl })
        const spanProcessor = options.simpleProcessors
            ? new SimpleSpanProcessor({ exporter: traceExporter })
            : new BatchSpanProcessor({ exporter: traceExporter })
        tracerProvider = new TracerProvider({
            resource,
            spanProcessors: [spanProcessor],
        })
        trace.setGlobalTracerProvider(tracerProvider)
    }

    let loggerProvider: LoggerProvider | null = null
    let otelLogger: OtelLogger | null = null
    if (resolvedLogsUrl !== null) {
        const logExporter =
            parsed.status.protocol === 'http/json'
                ? new OTLPLogHttpExporter({ url: resolvedLogsUrl })
                : new OTLPLogProtoExporter({ url: resolvedLogsUrl })
        const logProcessor = options.simpleProcessors
            ? new SimpleLogRecordProcessor({ exporter: logExporter })
            : new BatchLogRecordProcessor({ exporter: logExporter })
        loggerProvider = new LoggerProvider({
            resource,
            processors: [logProcessor],
        })
        logs.setGlobalLoggerProvider(loggerProvider)
        otelLogger = loggerProvider.getLogger('postdot-api')
    }

    let shutdownPromise: Promise<void> | null = null
    const handle: TelemetryHandle = {
        status: parsed.status,
        tracerProvider,
        loggerProvider,
        otelLogger,
        shutdown(timeoutMs = TELEMETRY_SHUTDOWN_TIMEOUT_MS): Promise<void> {
            if (shutdownPromise !== null) return shutdownPromise
            shutdownPromise = (async () => {
                if (activeTelemetry === handle) {
                    activeTelemetry = null
                }
                const tasks: Promise<unknown>[] = []
                if (tracerProvider !== null) tasks.push(tracerProvider.shutdown())
                if (loggerProvider !== null) tasks.push(loggerProvider.shutdown())

                if (tasks.length > 0) {
                    let timer: ReturnType<typeof setTimeout> | undefined
                    try {
                        await Promise.race([
                            Promise.allSettled(tasks),
                            new Promise<void>(resolve => {
                                timer = setTimeout(resolve, Math.max(1, timeoutMs))
                            }),
                        ])
                    } finally {
                        if (timer !== undefined) clearTimeout(timer)
                    }
                }

                trace.disable()
                logs.disable()
                propagation.disable()
                context.disable()
            })()
            return shutdownPromise
        },
    }

    activeTelemetry = handle
    return handle
}
