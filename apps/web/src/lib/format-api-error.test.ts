import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import { ApiError, formatApiError } from './api'

// UX-705 (SPEC-016): say what failed instead of always blaming the connection.
test('blames the connection only when Postdot could not be reached', () => {
    expect(formatApiError(new TypeError('Failed to fetch'))).toBe(m.api_request_failed())
    expect(formatApiError(new Error('NotAllowedError'))).toBe(m.api_action_unfinished())
})

test('shows the server explanation for a code Studio has no sentence for', () => {
    const refused = new ApiError(409, 'channel_busy', 'The channel is being moved')
    expect(formatApiError(refused)).toBe(
        m.api_refused_with_detail({ detail: 'The channel is being moved', code: 'channel_busy' })
    )
    expect(formatApiError(new ApiError(400, 'odd_case', ''))).toBe(
        m.api_refused({ code: 'odd_case' })
    )
})

test('reads an avatar metadata refusal in words, not the server sentence', () => {
    expect(
        formatApiError(
            new ApiError(400, 'avatar_metadata', 'Image location data could not be removed')
        )
    ).toBe(m.account_photo_metadata())
})

test('webhook address failures read as plain words, never a raw code', () => {
    expect(
        formatApiError(
            new ApiError(422, 'network_resolution_failed', 'The hostname could not be resolved')
        )
    ).toBe(m.api_network_resolution_failed())
    expect(formatApiError(new ApiError(400, 'invalid_webhook_url', 'bad url'))).toBe(
        m.api_invalid_webhook_url()
    )
})

test('separates declared outages from unexpected failures on the server side', () => {
    expect(formatApiError(new ApiError(503, 'avatar_unavailable', 'Storage unavailable'))).toBe(
        m.api_unavailable_with_detail({ detail: 'Storage unavailable', code: 'avatar_unavailable' })
    )
    expect(formatApiError(new ApiError(502, 'upstream_down', ''))).toBe(
        m.api_server_failed({ code: 'upstream_down' })
    )
    expect(formatApiError(new ApiError(500, 'internal_error', 'x'))).toBe(
        m.api_server_failed({ code: 'internal_error' })
    )
})

// Audit Q4: a blocker Studio has no words for is named in a phrase that fits the
// sentence `api_blockers` builds, never a channel sentence that ends the line twice
// or blames a channel the error is not about.
test('names an unknown blocker without blaming a channel or doubling the period', () => {
    const refused = new ApiError(409, 'write_conflict', 'Someone changed this', ['not_a_blocker'])
    const message = formatApiError(refused)

    expect(message).toBe(
        m.api_blockers({ message: m.api_write_conflict(), blockers: m.api_blocker_unknown() })
    )
    expect(message).not.toContain(m.api_validation_issue())
    expect(message.endsWith('..')).toBe(false)
})
