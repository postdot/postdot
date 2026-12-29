import { expect, it } from 'bun:test'

import { parseApiError } from './api'
import { refusalWord } from './refusals'

it('tells apart no answer, a server in trouble and a refusal', () => {
    const answered = (status: number, code: string) =>
        refusalWord(parseApiError(status, { error: { code, message: 'In English' } }))
    expect(answered(503, 'unreachable')).toBe('api_request_failed')
    expect(answered(500, 'internal_error')).toBe('api_error_unavailable')
    expect(answered(409, 'stale_revision')).toBe('api_write_conflict')
    expect(answered(422, 'something_newer')).toBe('api_error_unexpected_message')
    expect(refusalWord(new Error('a mistake of the app'))).toBe('api_action_unfinished')
})

it('explains why an image link failed even when the remote host did not answer', () => {
    const reason = (status: number, code: string) =>
        refusalWord(parseApiError(status, { error: { code } }))
    expect(reason(502, 'media_url_unavailable')).toBe('api_media_url_unavailable')
    expect(reason(415, 'media_url_unsupported_type')).toBe('api_media_url_unsupported_type')
    expect(reason(413, 'media_url_too_large')).toBe('api_media_url_too_large')
})

it('identifies an invalid platform setup when saving an application', () => {
    const error = parseApiError(400, { error: { code: 'invalid_provider_application' } })
    expect(refusalWord(error)).toBe('api_invalid_provider_application')
})
