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
