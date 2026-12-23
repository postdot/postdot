import { expect, it } from 'bun:test'

import { MobileApiError } from './api'
import { helpFailure, withWording } from './writing-help'

it('replaces only the words that were chosen', () => {
    expect(withWording('One two three', { start: 4, end: 7 }, 'deux')).toBe('One deux three')
    expect(withWording('One two three', null, 'All new')).toBe('All new')
})

it('says a spent budget and a missing model apart from a failure', () => {
    const failed = 'composer_assist_failed'
    expect(helpFailure(new MobileApiError(429, 'x', ''), failed)).toBe(
        'inbox_assist_budget_message'
    )
    expect(helpFailure(new MobileApiError(503, 'assistant_unavailable', ''), failed)).toBe(
        'inbox_assist_unavailable_message'
    )
    // The client reports a broken connection as a 503 of its own.
    expect(helpFailure(new MobileApiError(503, 'request_failed', ''), failed)).toBe(failed)
})
