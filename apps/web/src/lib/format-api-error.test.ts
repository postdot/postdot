import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

import { ApiError, describeApiError, formatApiError } from './api'
import { errorFrom } from './api-error'

// UX-705 (SPEC-016): say what failed instead of always blaming the connection.
test('blames the connection only when Postdot could not be reached', () => {
    const offline = new TypeError('Failed to fetch')
    expect(formatApiError(offline)).toBe(m.api_request_failed())
    expect(formatApiError(errorFrom(503, { value: offline }))).toBe(m.api_request_failed())
    expect(formatApiError(errorFrom(503, { value: {} }))).toBe(m.api_error_unavailable())
    expect(formatApiError(new Error('NotAllowedError'))).toBe(m.api_action_unfinished())
})

// QA2A-15: the server's English sentence and the machine code reached French readers inside a
// French frame. What a person reads is now a catalog sentence; the server's words wait behind
// the details disclosure, and the caller decides whether to offer it.
test('a code Studio has no sentence for reads in the reader’s language, never the server text', () => {
    const refused = describeApiError(
        new ApiError(409, 'channel_busy', 'The channel is being moved')
    )

    expect(refused.message).toBe(m.api_error_unexpected_message())
    expect(refused.message).not.toContain('The channel is being moved')
    expect(refused.message).not.toContain('channel_busy')
    expect(refused.detail).toBe('The channel is being moved')
})

test('an unexpected failure on the server side names a next step, not a code', () => {
    const unavailable = describeApiError(new ApiError(500, 'upstream_down', ''))

    expect(unavailable.message).toBe(m.api_error_unavailable())
    expect(unavailable.message).not.toContain('upstream_down')
    expect(unavailable.detail).toBeNull()
})

test('a known code reads as its catalog sentence, with the server text kept apart', () => {
    const refused = describeApiError(
        new ApiError(400, 'avatar_metadata', 'Image location data could not be removed')
    )

    expect(refused.message).toBe(m.account_photo_metadata())
    expect(refused.message).not.toContain('Image location data')
})

test('a failed notification test says what to check and keeps the report out of the sentence', () => {
    const failure = describeApiError(
        new ApiError(
            400,
            'notification_test_failed',
            'Test failed for ntfy. The notification server address could not be resolved'
        )
    )

    expect(failure.message).toBe(m.personal_notifications_test_failed())
    expect(failure.message).not.toContain('Test failed for ntfy')
    expect(failure.message).not.toContain('notification_test_failed')
    expect(failure.detail).toBe(
        'Test failed for ntfy. The notification server address could not be resolved'
    )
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
    expect(formatApiError(new ApiError(502, 'upstream_down', ''))).toBe(m.api_error_unavailable())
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
