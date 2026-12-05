import { context, logs, propagation, trace, type Logger as OtelLogger } from '@opentelemetry/api'
import { AsyncLocalStorageContextManager } from '@opentelemetry/context-async-hooks'
import { W3CTraceContextPropagator } from '@opentelemetry/core'
import { OTLPLogExporter as OTLPLogHttpExporter } from '@opentelemetry/exporter-logs-otlp-http'
import { OTLPLogExporter as OTLPLogProtoExporter } from '@opentelemetry/exporter-logs-otlp-proto'
import { OTLPTraceExporter as OTLPTraceHttpExporter } from '@opentelemetry/exporter-trace-otlp-http'
import { OTLPTraceExporter as OTLPTraceProto } from '@opentelemetry/exporter-trace-otlp-proto'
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
import { BatchSpanProcessor, SimpleSpanProcessor, TracerProvider } from '@opentelemetry/sdk-trace'

import type { ParsedTelemetryEnv, TelemetryInitOptions } from './telemetry'

function joinSignalPath(baseUrlString: string, signalSuffix: string): string {
    const url = new URL(baseUrlString)
    const basePath = url.pathname.replace(/\/+$/, '')
    url.pathname = `${basePath}/${signalSuffix}`
    return url.toString()
}

export function startTelemetryProviders(parsed: ParsedTelemetryEnv, options: TelemetryInitOptions) {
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
                : new OTLPTraceProto({ url: resolvedTracesUrl })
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

    return { tracerProvider, loggerProvider, otelLogger }
}
