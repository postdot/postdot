import type { RemoteEditRequest } from '@postdot/core'

import {
    LINKEDIN_API_BASE_URL,
    LINKEDIN_DEFAULT_API_VERSION,
    LINKEDIN_RESTLI_PROTOCOL_VERSION,
} from './contract'

export function linkedinEditRequest(urn: string, token: string, text: string): RemoteEditRequest {
    return {
        url: `${LINKEDIN_API_BASE_URL}/rest/posts/${encodeURIComponent(urn)}`,
        method: 'POST',
        headers: {
            authorization: `Bearer ${token}`,
            'linkedin-version': LINKEDIN_DEFAULT_API_VERSION,
            'x-restli-protocol-version': LINKEDIN_RESTLI_PROTOCOL_VERSION,
            'x-restli-method': 'PARTIAL_UPDATE',
        },
        body: { patch: { $set: { commentary: text } } },
        confirm: response => response.status === 204,
    }
}
