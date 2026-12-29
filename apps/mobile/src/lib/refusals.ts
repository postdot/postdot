import { isUnanswered, MobileApiError } from './api'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** What each refusal of the server means, in Studio's words (`apiErrorMessage` there). */
const reasons: Readonly<Record<string, StudioMessageKey>> = {
    credential_exists: studioKey('api_credential_exists'),
    endpoint_path_not_supported: studioKey('api_endpoint_path_not_supported'),
    forbidden: studioKey('api_forbidden'),
    invalid_access_token: studioKey('api_invalid_token'),
    invalid_admin_api_key: studioKey('api_invalid_api_key'),
    invalid_authentication: studioKey('api_invalid_authentication'),
    invalid_connection: studioKey('api_invalid_connection'),
    invalid_endpoint_url: studioKey('api_invalid_endpoint_url'),
    invalid_homeserver_url: studioKey('api_invalid_endpoint_url'),
    invalid_input: studioKey('api_invalid_input'),
    invalid_instance_url: studioKey('api_invalid_endpoint_url'),
    invalid_provider_application: studioKey('api_invalid_provider_application'),
    invalid_site_url: studioKey('api_invalid_endpoint_url'),
    invalid_token: studioKey('api_invalid_token'),
    media_url_empty: studioKey('api_media_url_empty'),
    media_url_http_error: studioKey('api_media_url_http_error'),
    media_url_invalid: studioKey('api_media_url_invalid'),
    media_url_missing_type: studioKey('api_media_url_missing_type'),
    media_url_redirect: studioKey('api_media_url_redirect'),
    media_url_too_large: studioKey('api_media_url_too_large'),
    media_url_unavailable: studioKey('api_media_url_unavailable'),
    media_url_unsupported_type: studioKey('api_media_url_unsupported_type'),
    media_url_upload_failed: studioKey('api_media_url_upload_failed'),
    network_policy_denied: studioKey('api_network_policy_denied'),
    network_resolution_failed: studioKey('api_network_resolution_failed'),
    not_found: studioKey('api_not_found'),
    publisher_exists: studioKey('api_publisher_exists'),
    publisher_has_active_work: studioKey('api_publisher_has_active_work'),
    resource_read_only: studioKey('lifecycle_error_read_only'),
    retirement_required: studioKey('api_retirement_required'),
    stale_revision: studioKey('api_write_conflict'),
    validation_error: studioKey('api_validation_error'),
    write_conflict: studioKey('api_write_conflict'),
}

/** Why something did not happen, never the server's own sentence, which is in its language. */
export function refusalWord(error: unknown): StudioMessageKey {
    if (!(error instanceof MobileApiError)) return studioKey('api_action_unfinished')
    // A media host can be unreachable (502) even when Postdot answered.
    if (Object.hasOwn(reasons, error.code)) return reasons[error.code]!
    if (isUnanswered(error)) return studioKey('api_request_failed')
    return error.status >= 500
        ? studioKey('api_error_unavailable')
        : studioKey('api_error_unexpected_message')
}
