import { randomUUID } from 'node:crypto'

import { DomainInvariantError } from '@postdot/core'
import { CadenceConflictError, MediaSourceCapacityError, ResourceLifecycleError } from '@postdot/db'
import { isResourceReadOnlyTriggerError } from '@postdot/db'
import { MediaStoreError } from '@postdot/media'
import { Elysia, NotFound, ParseError, ValidationError } from 'elysia'
import type { Logger } from 'pino'

import { payloadTooLarge } from '../request-body'
import { requestPathForTelemetry } from '../telemetry-instrumentation'

type ResponseHeaders = Record<string, string | number | string[]>

/**
 * Called once per request that failed on the server, with its route template when known.
 * Never the concrete path: it can hold identifiers.
 */
export type ServerFailureReporter = (route: string | undefined, status: number) => void

/**
 * A refused approval decision is about the caller's authority, not about the
 * shape of the request: the person who submitted a request cannot decide it,
 * a member without approval rights cannot decide another person's, and a
 * member whose publications need approval cannot schedule them alone.
 */
function approvalAuthorityRefusal(code: string): boolean {
    return (
        code === 'self_approval_forbidden' ||
        code === 'approval_not_allowed' ||
        code === 'approval_required'
    )
}

const shownProblems = 3

/**
 * Which fields are wrong and why, so that a caller without a form, such as an agent, can correct
 * its request at once. Names and rules only: the values sent are never repeated.
 */
function shapeProblems(error: ValidationError): string {
    // A response the server got wrong is not the caller's to read.
    if (error.type === 'response') return ''
    const reasons = new Map<string, { message: string; allowed: unknown[] }>()
    for (const { path, message, params } of error.all as {
        readonly path?: unknown
        readonly message?: unknown
        readonly params?: { readonly allowedValue?: unknown }
    }[]) {
        if (typeof path !== 'string' || typeof message !== 'string') continue
        const field = path === 'root' ? (error.type ?? 'request') : path
        const known = reasons.get(field) ?? { message, allowed: [] }
        if (params?.allowedValue !== undefined) known.allowed.push(params.allowedValue)
        reasons.set(field, known)
    }
    if (reasons.size === 0) return ''
    const problems = [...reasons].map(([field, { message, allowed }]) =>
        allowed.length === 0 ? `${field} ${message}` : `${field} must be ${allowed.join(' or ')}`
    )
    const rest = problems.length - shownProblems
    return `: ${problems.slice(0, shownProblems).join('; ')}${rest > 0 ? `; and ${rest} more` : ''}`
}

export function createErrorHandler(logger?: Logger, reportServerFailure?: ServerFailureReporter) {
    const loggedRequests = new WeakSet<Request>()
    const requestIds = new WeakMap<Request, string>()

    const app = new Elysia({ name: 'postdot-error-handler' })

    app.onRequest(({ request, set }) => {
        if (logger === undefined) return

        const requestId = randomUUID()
        requestIds.set(request, requestId)
        set.headers['x-request-id'] = requestId
    })

    app.onError('global', ({ error, request, path, route, set }) => {
        if (error instanceof ResourceLifecycleError || isResourceReadOnlyTriggerError(error)) {
            set.status = 409
            return {
                error: {
                    code: 'resource_read_only',
                    message: 'Resource retirement prevents this mutation',
                },
            }
        }
        if (error instanceof ValidationError) {
            set.status = 422
            return {
                error: {
                    code: 'validation_error',
                    message: `The request does not match the expected shape${shapeProblems(error)}`,
                },
            }
        }

        // Broken or empty JSON is the caller's mistake: no server failure to record.
        if (error instanceof ParseError) {
            set.status = 400
            return {
                error: {
                    code: 'invalid_body',
                    message: 'The request body could not be read',
                },
            }
        }

        if (error instanceof CadenceConflictError) {
            set.status = 409
            return {
                error: {
                    code: 'cadence_conflict',
                    message: error.message,
                    confirmation: error.confirmation,
                    warnings: error.warnings,
                },
            }
        }

        if (error instanceof DomainInvariantError) {
            set.status = approvalAuthorityRefusal(error.code)
                ? 403
                : error.code === 'invalid_transition' || error.code === 'write_conflict'
                  ? 409
                  : 400
            return {
                error: {
                    code: error.code,
                    message: error.message,
                    ...(error.field === null ? {} : { field: error.field }),
                },
            }
        }

        if (error instanceof NotFound) {
            set.status = 404
            return {
                error: {
                    code: 'not_found',
                    message: 'The requested resource was not found',
                },
            }
        }

        if (error instanceof MediaSourceCapacityError) {
            set.status = 409
            return { error: { code: 'media_capacity_exhausted', message: error.message } }
        }

        if (error instanceof MediaStoreError) {
            if (error.code === 'write_limit_exceeded') {
                set.status = 413
                return payloadTooLarge
            }
            const clientInputError =
                error.code === 'invalid_byte_limit' ||
                error.code === 'invalid_content_type' ||
                error.code === 'invalid_source' ||
                error.code === 'size_mismatch'
            set.status = clientInputError ? 400 : 500
            if (set.status >= 500) {
                reportServerFailure?.(route, set.status)
                logUnexpectedFailure(
                    logger,
                    request,
                    route ?? path,
                    set.status,
                    error,
                    set,
                    loggedRequests,
                    requestIds
                )
            }
            return {
                error: {
                    code: clientInputError ? error.code : 'media_storage_failure',
                    message: clientInputError
                        ? 'The media upload does not satisfy the storage constraints'
                        : 'Media storage is temporarily unavailable',
                },
            }
        }

        set.status = 500
        reportServerFailure?.(route, set.status)
        logUnexpectedFailure(
            logger,
            request,
            route ?? path,
            set.status,
            error,
            set,
            loggedRequests,
            requestIds
        )
        return {
            error: {
                code: 'internal_error',
                message: 'The request could not be completed',
            },
        }
    })

    app.onAfterResponse(({ request, path, route, set }) => {
        const status = typeof set.status === 'number' ? set.status : 200
        if (status < 500 || logger === undefined) return

        if (loggedRequests.has(request)) {
            loggedRequests.delete(request)
            return
        }

        logUnexpectedFailure(
            logger,
            request,
            route ?? path,
            status,
            undefined,
            set,
            loggedRequests,
            requestIds
        )
    })

    return app.as('global')
}

function logUnexpectedFailure(
    logger: Logger | undefined,
    request: Request,
    path: string,
    status: number,
    error: unknown,
    set: { headers: ResponseHeaders },
    loggedRequests: WeakSet<Request>,
    requestIds: WeakMap<Request, string>
): void {
    if (logger === undefined) return

    const requestId = requestIds.get(request) ?? randomUUID()
    requestIds.set(request, requestId)
    set.headers['x-request-id'] = requestId
    logger.error(
        {
            method: request.method,
            path: requestPathForTelemetry(path),
            status,
            requestId,
            ...(error === undefined ? { errorType: 'HttpResponse' } : safeErrorDetails(error)),
        },
        'request failed'
    )
    loggedRequests.add(request)
}

function safeErrorType(error: unknown): string {
    if (!(error instanceof Error)) return typeof error

    const name = error.constructor.name
    return /^[A-Za-z_$][\w$]{0,63}$/.test(name) ? name : 'Error'
}

function safeErrorDetails(error: unknown): {
    readonly errorType: string
    readonly errorStack?: string
} {
    if (!(error instanceof Error)) return { errorType: typeof error }

    const stack = error.stack?.split('\n').slice(1, 13).join('\n')
    return {
        errorType: safeErrorType(error),
        ...(stack === undefined || stack.length === 0 ? {} : { errorStack: stack }),
    }
}
