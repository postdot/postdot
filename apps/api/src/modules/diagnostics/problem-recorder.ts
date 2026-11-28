import type { Logger as OtelLogger } from '@opentelemetry/api'
import {
    toSafeProblemMessage,
    type InstallationProblemsStore,
    type RecordInstallationProblemInput,
} from '@postdot/db'

import { emitProblemLog } from '../../telemetry-instrumentation'
import { describeSmtpFailure, type SmtpFailureReason } from '../email/smtp-failure'
import { OidcSettingsError } from '../sign-in/oidc-settings'

const smtpReasonMessages: Readonly<Record<SmtpFailureReason, string>> = {
    dns: 'The SMTP server host name could not be resolved.',
    refused: 'The SMTP server refused the connection.',
    timeout: 'The connection to the SMTP server timed out.',
    tls: 'The SMTP server failed TLS verification.',
    authentication: 'The SMTP server rejected the credentials.',
    sender_rejected: 'The SMTP server rejected the sender address.',
    recipient_rejected: 'The SMTP server rejected a recipient address.',
    unknown: 'An e-mail could not be sent.',
}

export function describeSmtpProblem(error: unknown): {
    readonly reason: SmtpFailureReason
    readonly message: string
} {
    const failure = describeSmtpFailure(error)
    return {
        reason: failure.reason,
        message: smtpReasonMessages[failure.reason],
    }
}

export function describeOidcDiscoveryProblem(error: unknown): {
    readonly code: string
    readonly message: string
} {
    if (error instanceof OidcSettingsError) {
        if (error.reason === 'invalid_issuer') {
            return {
                code: 'oidc_issuer_mismatch',
                message: 'The single sign-on provider returned an unexpected issuer address.',
            }
        }
        const httpStatusMatch =
            /^The provider answered HTTP (\d{3}) for its OpenID configuration$/i.exec(error.message)
        if (httpStatusMatch) {
            return {
                code: 'oidc_discovery_http_error',
                message: `The provider answered HTTP ${httpStatusMatch[1]} for its OpenID configuration.`,
            }
        }
        if (/lacks an issuer/i.test(error.message)) {
            return {
                code: 'oidc_discovery_incomplete',
                message: 'The provider OpenID configuration is missing required fields.',
            }
        }
        return {
            code: 'oidc_discovery_failed',
            message: 'The provider OpenID configuration could not be read.',
        }
    }
    return {
        code: 'oidc_discovery_failed',
        message: toSafeProblemMessage('sign_in', error),
    }
}

export interface SafeProblemRecorder {
    record(input: RecordInstallationProblemInput): void
    recordEmailFailure(input: {
        readonly codePrefix: string
        readonly error: unknown
        readonly projectId?: string | null
        readonly subjectType?: string | null
        readonly subjectId?: string | null
    }): void
    recordOidcDiscoveryFailure(error: unknown): void
}

/**
 * Fire-and-forget wrapper around the installation problems store.
 * Never throws and never blocks hot paths.
 */
export function createSafeProblemRecorder(
    store: InstallationProblemsStore,
    options: { readonly otelLogger?: OtelLogger } = {}
): SafeProblemRecorder {
    const record = (input: RecordInstallationProblemInput): void => {
        try {
            if (options.otelLogger !== undefined) {
                emitProblemLog(options.otelLogger, {
                    source: input.source,
                    code: input.code,
                    message: input.message ?? toSafeProblemMessage(input.source, input.error),
                })
            }
            void store.record(input).catch(() => {
                // Diagnostic recording failures must never break the caller.
            })
        } catch {
            // Diagnostic recording failures must never break the caller.
        }
    }

    return {
        record,
        recordEmailFailure({ codePrefix, error, projectId, subjectType, subjectId }) {
            const { reason, message } = describeSmtpProblem(error)
            record({
                source: 'email',
                code: `${codePrefix}_${reason}`,
                message,
                projectId,
                subjectType,
                subjectId,
            })
        },
        recordOidcDiscoveryFailure(error) {
            const { code, message } = describeOidcDiscoveryProblem(error)
            record({
                source: 'sign_in',
                code,
                message,
            })
        },
    }
}
