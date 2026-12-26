import * as m from '@/paraglide/messages.js'

import type { CadenceWarning } from './cadence-confirmation'
import { formatChannelLifecycleConflict } from './channel-lifecycle-feedback'

export interface ProfileDefinitionIssue {
    readonly code: string
    readonly path: string
}

export class ApiError extends Error {
    readonly status: number
    readonly code: string
    readonly blockers: readonly string[]

    constructor(
        status: number,
        code: string,
        message: string,
        blockers: readonly string[] = [],
        readonly profileIssues: readonly ProfileDefinitionIssue[] = [],
        readonly profileIssueCount: number = profileIssues.length,
        readonly confirmation?: string,
        readonly warnings?: readonly CadenceWarning[],
        readonly conflictingPublicationIds: readonly string[] = [],
        /** The form input the server's refusal belongs to, when it names one. */
        readonly field: string | null = null,
        /** With `disk_full`: what must be free on the server, and what is. */
        readonly disk: {
            readonly neededBytes: number | null
            readonly freeBytes: number | null
        } = {
            neededBytes: null,
            freeBytes: null,
        }
    ) {
        super(message)
        this.name = 'ApiError'
        this.status = status
        this.code = code
        this.blockers = blockers
    }
}

export function errorFrom(status: number, value: unknown) {
    const envelope =
        typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : undefined
    const payload =
        envelope?.value !== null && typeof envelope?.value === 'object'
            ? (envelope.value as Record<string, unknown>)
            : envelope
    // Eden wraps a rejected browser fetch in a synthetic 503. A real HTTP
    // response cannot carry a TypeError object in its JSON body.
    if (status === 503 && payload instanceof TypeError) {
        return new ApiError(status, 'network_error', '')
    }
    const details =
        payload?.error !== null && typeof payload?.error === 'object'
            ? (payload.error as Record<string, unknown>)
            : payload
    const blockers = Array.isArray(details?.blockers)
        ? details.blockers.filter((blocker): blocker is string => typeof blocker === 'string')
        : []
    return new ApiError(
        status,
        typeof details?.code === 'string' ? details.code : 'request_failed',
        typeof details?.message === 'string' ? details.message : '',
        blockers,
        Array.isArray(details?.issues)
            ? details.issues
                  .filter(
                      (issue): issue is ProfileDefinitionIssue =>
                          typeof issue === 'object' &&
                          issue !== null &&
                          typeof issue.code === 'string' &&
                          typeof issue.path === 'string' &&
                          issue.path.length <= 512
                  )
                  .slice(0, 20)
            : [],
        typeof details?.issueCount === 'number' &&
            Number.isSafeInteger(details.issueCount) &&
            details.issueCount > 0
            ? details.issueCount
            : 0,
        typeof details?.confirmation === 'string' ? details.confirmation : undefined,
        Array.isArray(details?.warnings) ? (details.warnings as CadenceWarning[]) : undefined,
        Array.isArray(details?.conflictingPublicationIds)
            ? details.conflictingPublicationIds.filter((id): id is string => typeof id === 'string')
            : [],
        typeof details?.field === 'string' && details.field.length <= 64 ? details.field : null,
        {
            neededBytes: typeof details?.neededBytes === 'number' ? details.neededBytes : null,
            freeBytes: typeof details?.freeBytes === 'number' ? details.freeBytes : null,
        }
    )
}

export function unwrap<T>(result: {
    readonly data: T | null
    readonly error: unknown
    readonly status: number
}): T {
    if (result.error !== null) throw errorFrom(result.status, result.error)
    if (result.data === null) throw new ApiError(result.status, 'empty_response', '')
    return result.data
}

/** An answer without content: only a refusal matters. */
export function unwrapEmpty(result: { readonly error: unknown; readonly status: number }): void {
    if (result.error !== null) throw errorFrom(result.status, result.error)
}

/** What a person reads about a failed request, and the server's own words for a disclosure. */
export interface ApiErrorDescription {
    /** The result in the reader's language: no server sentence and no machine code (ADR-103 §1). */
    readonly message: string
    /**
     * The server's own explanation, shown only behind a details disclosure. It is technical
     * text in the server's language, so it never joins the sentence a person reads first.
     */
    readonly detail: string | null
    /** The form input this refusal belongs to, when the server named one. */
    readonly field: string | null
}

/**
 * One mapping for every surface (QA2A-15). A code Studio has a sentence for is read in the
 * catalog; anything else becomes an outcome and a next step in the reader's language, and the
 * raw server text waits behind a disclosure instead of being spliced into the frame.
 */
export function describeApiError(error: unknown): ApiErrorDescription {
    if (!(error instanceof ApiError)) {
        // fetch rejects with a TypeError only when the server could not be reached.
        return {
            message:
                error instanceof TypeError ? m.api_request_failed() : m.api_action_unfinished(),
            detail: null,
            field: null,
        }
    }
    const detail = error.message.trim()
    return {
        message: apiErrorDescription(error),
        detail: detail.length > 0 ? detail : null,
        field: error.field,
    }
}

function apiErrorDescription(error: ApiError): string {
    if (error.code === 'cadence_conflict')
        return error.warnings?.length === 0
            ? m.cadence_timing_changed()
            : m.cadence_conflict_description()
    if (error.code === 'channel_lifecycle_conflict')
        return formatChannelLifecycleConflict(error.blockers)
    const message = apiErrorMessage(error.code) ?? unexpectedApiErrorMessage(error)
    if (error.blockers.length === 0) return message

    const labels = error.blockers.map(channelLifecycleBlockerLabel).join(', ')
    return m.api_blockers({ message, blockers: labels })
}

export function formatApiError(error: unknown): string {
    return describeApiError(error).message
}

function channelLifecycleBlockerLabel(blocker: string): string {
    if (blocker === 'active_work') return m.api_blocker_active_work()
    if (blocker === 'pending_authorization') return m.api_blocker_pending_authorization()
    if (blocker === 'publications') return m.api_blocker_publications()
    if (blocker === 'publisher') return m.api_blocker_publisher()
    if (blocker === 'must_be_archived') return m.api_blocker_must_be_archived()
    if (blocker === 'shared') return m.api_blocker_shared()
    // An unrecognized blocker becomes a neutral phrase that fits the sentence
    // `api_blockers` builds; the slug stays in the API so Diagnostics can report it
    // (ADR-103 §1). A full sentence here would end the line with two periods and blame
    // a channel the error may not be about.
    return m.api_blocker_unknown()
}

function apiErrorMessage(code: string): string | null {
    switch (code) {
        case 'network_error':
            return m.api_request_failed()
        case 'destination_changed':
            return m.publication_remote_removal_destination_changed()
        case 'stale_impact':
            return m.lifecycle_error_stale()
        case 'cancellation_required':
            return m.lifecycle_error_cancel()
        case 'name_required':
            return m.lifecycle_error_name()
        case 'uncertain_outcomes':
            return m.lifecycle_error_uncertain()
        case 'replacement_required':
            return m.lifecycle_error_replacement()
        case 'workspace_archived':
            return m.lifecycle_error_workspace()
        case 'retirement_started':
            return m.lifecycle_error_started()
        case 'resource_read_only':
            return m.lifecycle_error_read_only()
        case 'stale_revision':
            return m.api_write_conflict()
        case 'retirement_required':
            return m.api_retirement_required()

        case 'empty_response':
            return m.api_empty_response()
        case 'restoring':
            return m.api_restoring_description()
        case 'unauthorized':
            return m.api_unauthorized()
        case 'authentication_required':
            return m.api_authentication_required()
        case 'forbidden':
            return m.api_forbidden()
        case 'self_approval_forbidden':
            return m.api_self_approval_forbidden()
        case 'approval_not_allowed':
            return m.api_approval_not_allowed()
        case 'approval_required':
            return m.api_approval_required()
        case 'not_found':
            return m.api_not_found()
        case 'validation_error':
            return m.api_validation_error()
        case 'invalid_input':
            return m.api_invalid_input()
        case 'invalid_transition':
            return m.api_invalid_transition()
        case 'write_conflict':
            return m.api_write_conflict()
        case 'post_in_trash':
            return m.post_trash_notice_title()
        case 'post_sending':
            return m.post_delete_refused_sending()
        case 'post_needs_answer':
            return m.post_delete_refused_needs_answer()
        case 'published_post_removal_forbidden':
            return m.post_delete_refused_published()
        case 'account_changed':
            return m.api_account_changed()
        case 'avatar_metadata':
            return m.account_photo_metadata()
        case 'provider_unavailable':
            return m.api_provider_unavailable()
        case 'media_capacity_exhausted':
            return m.media_capacity_exhausted()
        case 'publisher_exists':
            return m.api_publisher_exists()
        case 'credential_exists':
            return m.api_credential_exists()
        case 'invalid_connection':
            return m.api_invalid_connection()
        case 'endpoint_path_not_supported':
            return m.api_endpoint_path_not_supported()
        case 'invalid_endpoint_url':
        case 'invalid_site_url':
        case 'invalid_instance_url':
        case 'invalid_homeserver_url':
            return m.api_invalid_endpoint_url()
        case 'invalid_authentication':
            return m.api_invalid_authentication()
        case 'invalid_provider_application':
            return m.api_invalid_provider_application()
        case 'invalid_destination':
            return m.api_invalid_destination()
        case 'invalid_token':
        case 'invalid_access_token':
            return m.api_invalid_token()
        case 'invalid_bootstrap_token':
            return m.auth_setup_invalid_bootstrap_token()
        case 'already_claimed':
            return m.auth_setup_unavailable()
        case 'invalid_api_key':
        case 'invalid_admin_api_key':
            return m.api_invalid_api_key()
        case 'invalid_instance':
            return m.api_invalid_instance()
        case 'network_policy_denied':
            return m.api_network_policy_denied()
        case 'network_resolution_failed':
            return m.api_network_resolution_failed()
        case 'invalid_webhook_url':
            return m.api_invalid_webhook_url()
        case 'unknown_channel':
            return m.api_unknown_channel()
        case 'unsupported_channel':
            return m.api_unsupported_channel()
        case 'insufficient_permissions':
            return m.api_insufficient_permissions()
        case 'publisher_has_active_work':
            return m.api_publisher_has_active_work()
        case 'media_unavailable':
            return m.api_media_unavailable()
        case 'media_in_use':
            return m.api_media_in_use()
        case 'media_url_invalid':
            return m.api_media_url_invalid()
        case 'media_url_unavailable':
            return m.api_media_url_unavailable()
        case 'media_url_redirect':
            return m.api_media_url_redirect()
        case 'media_url_http_error':
            return m.api_media_url_http_error()
        case 'media_url_missing_type':
            return m.api_media_url_missing_type()
        case 'media_url_unsupported_type':
            return m.api_media_url_unsupported_type()
        case 'media_url_too_large':
            return m.api_media_url_too_large()
        case 'media_url_empty':
            return m.api_media_url_empty()
        case 'media_url_upload_failed':
            return m.api_media_url_upload_failed()
        case 'media_storage_unavailable':
        case 'media_storage_failure':
            return m.api_media_storage_unavailable()
        case 'upload_expired':
            return m.api_upload_expired()
        case 'size_mismatch':
            return m.api_size_mismatch()
        case 'provider_failure':
            return m.api_provider_failure()
        case 'rate_limited':
            return m.api_rate_limited()
        case 'internal_error':
            return m.api_server_failed({ code: 'internal_error' })
        case 'notification_test_failed':
            return m.personal_notifications_test_failed()
        case 'payload_too_large':
            return m.project_archive_too_large_message()
        case 'not_a_postdot_archive':
            return m.project_archive_not_archive_message()
        case 'unsupported_archive_version':
            return m.project_archive_newer_message()
        case 'invalid_archive':
            return m.project_archive_damaged_message()
        case 'empty_archive':
            return m.project_archive_empty_message()
        case 'no_workspace':
            return m.project_archive_forbidden_message()
        case 'expired':
            return m.project_archive_expired_message()
        case 'not_ready':
            return m.project_archive_preparing_message()
        default:
            return null
    }
}

/**
 * An error code Studio has no sentence for. The person still gets an outcome and a next step
 * in their language; the server's own words are offered separately, behind a disclosure, and
 * never as the sentence itself.
 */
function unexpectedApiErrorMessage(error: ApiError): string {
    // Only a declared outage has its reason in the catalog; an unexpected failure on the
    // server side is recorded for Diagnostics, which the sentence points at.
    return error.status >= 500 ? m.api_error_unavailable() : m.api_error_unexpected_message()
}
