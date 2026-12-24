import { MobileApiError } from './api'
import { studioKey, type StudioMessageKey } from './studio-messages'

/** Why a connection could not be kept, in the words of Studio. */
export function connectionProblem(caught: unknown): StudioMessageKey {
    switch (caught instanceof MobileApiError ? caught.code : '') {
        case 'assistant_missing_fields':
            return studioKey('assistant_settings_error_model')
        case 'assistant_invalid_base_url':
            return studioKey('assistant_settings_error_base_url')
        case 'assistant_missing_api_key':
            return studioKey('assistant_settings_error_api_key')
        case 'assistant_too_many_connections':
            return studioKey('assistant_connection_error_too_many')
        default:
            return studioKey('assistant_settings_save_failed')
    }
}
