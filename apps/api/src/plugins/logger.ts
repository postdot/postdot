import { randomUUID } from 'node:crypto'

import type { Logger as OtelLogger } from '@opentelemetry/api'
import { Elysia } from 'elysia'
import pino, { type DestinationStream, type Logger } from 'pino'

import type { PostdotLoggingConfig } from '../config'
import { emitPinoLine, requestPathForTelemetry } from '../telemetry-instrumentation'

const levelNames: Record<number, string> = {
    10: 'TRACE',
    20: 'DEBUG',
    30: 'INFO',
    40: 'WARN',
    50: 'ERROR',
    60: 'FATAL',
}

interface LogRecord {
    readonly level?: unknown
    readonly time?: unknown
    readonly msg?: unknown
    readonly [key: string]: unknown
}

export function createRequestLogger(options: PostdotLoggingConfig | undefined, logger?: Logger) {
    if (options?.enabled !== true) {
        return new Elysia({ name: 'postdot-request-logger-disabled' })
    }

    const requestLogger = logger ?? createPostdotLogger(options)

    const requestStartTimes = new WeakMap<Request, number>()
    return new Elysia({ name: 'postdot-request-logger' })
        .decorate('log', requestLogger)
        .onRequest(({ request }) => {
            requestStartTimes.set(request, performance.now())
        })
        .onAfterResponse(({ request, path, route, set }) => {
            const status = typeof set.status === 'number' ? set.status : 200
            if (status >= 500 && typeof set.headers['x-request-id'] === 'string') {
                requestDuration(request, requestStartTimes)
                return
            }

            const requestId =
                status >= 400 ? (set.headers['x-request-id'] ?? randomUUID()) : undefined
            if (requestId !== undefined) set.headers['x-request-id'] = requestId
            const fields = requestFields(
                request,
                requestPathForTelemetry(route ?? path),
                status,
                requestDuration(request, requestStartTimes),
                requestId
            )

            if (status >= 500) {
                requestLogger.error(fields, 'request completed')
            } else if (status >= 400) {
                requestLogger.warn(fields, 'request completed')
            } else {
                requestLogger.info(fields, 'request completed')
            }
        })
        .as('global')
}

/**
 * The API logger. With an OpenTelemetry logger, every line is also exported as a log record
 * carrying the active trace, while stdout keeps the same output.
 */
export function createPostdotLogger(
    options: PostdotLoggingConfig,
    otelLogger?: OtelLogger
): Logger {
    const loggerOptions = {
        base: null,
        level: options.level,
        name: 'postdot-api',
        timestamp: pino.stdTimeFunctions.isoTime,
    }

    if (otelLogger === undefined) {
        return options.pretty ? pino(loggerOptions, createPrettyStream()) : pino(loggerOptions)
    }
    const output = options.pretty ? createPrettyStream() : stdoutStream
    return pino(loggerOptions, {
        write(line: string) {
            output.write(line)
            emitPinoLine(otelLogger, line)
        },
    })
}

const stdoutStream: DestinationStream = {
    write(line) {
        process.stdout.write(line)
    },
}

function requestFields(
    request: Request,
    path: string,
    status: number,
    durationMs: number,
    requestId?: string
) {
    return {
        method: request.method,
        path,
        status,
        durationMs,
        ...(requestId === undefined ? {} : { requestId }),
    }
}

function requestDuration(request: Request, requestStartTimes: WeakMap<Request, number>): number {
    const startedAt = requestStartTimes.get(request)
    requestStartTimes.delete(request)
    if (startedAt === undefined) return 0

    const duration = performance.now() - startedAt
    return Math.round(duration * 100) / 100
}

function createPrettyStream(): DestinationStream {
    return {
        write(line) {
            try {
                process.stdout.write(formatPrettyLog(JSON.parse(line) as LogRecord))
            } catch {
                process.stdout.write(line)
            }
        },
    }
}

function formatPrettyLog(record: LogRecord): string {
    const timestamp = typeof record.time === 'string' ? record.time : new Date().toISOString()
    const level = typeof record.level === 'number' ? (levelNames[record.level] ?? 'LOG') : 'LOG'
    const message = typeof record.msg === 'string' ? record.msg : ''
    const fields = Object.entries(record)
        .filter(([key]) => key !== 'level' && key !== 'time' && key !== 'msg')
        .map(([key, value]) => `${key}=${formatValue(value)}`)
        .join(' ')

    return `${timestamp} ${level.padEnd(5)} ${message}${fields === '' ? '' : ` ${fields}`}\n`
}

function formatValue(value: unknown): string {
    if (typeof value === 'string') return JSON.stringify(value)
    if (typeof value === 'number' || typeof value === 'boolean' || value === null) {
        return String(value)
    }

    try {
        return JSON.stringify(value)
    } catch {
        return '[unserializable]'
    }
}
