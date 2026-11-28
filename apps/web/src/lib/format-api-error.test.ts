import { expect, test } from 'bun:test'

import * as m from '@/paraglide/messages.js'

// The API module builds its client from the page origin when loaded.
Object.defineProperty(globalThis, 'window', {
    value: { location: { origin: 'https://postdot.example' } },
    configurable: true,
})
const memory = new Map<string, string>()
Object.defineProperty(globalThis, 'localStorage', {
    value: {
        getItem: (key: string) => memory.get(key) ?? null,
        setItem: (key: string, value: string) => void memory.set(key, value),
        removeItem: (key: string) => void memory.delete(key),
    },
    configurable: true,
})
const { ApiError, formatApiError } = await import('./api')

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
