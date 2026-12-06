import { expect, test } from 'bun:test'

import { browserFrameRefetchInterval } from './assistant-browser'

test('stops screenshot polling after an error instead of hammering a dead profile', () => {
    expect(browserFrameRefetchInterval('error')).toBe(false)
    expect(browserFrameRefetchInterval('success')).toBe(1000)
    expect(browserFrameRefetchInterval('pending')).toBe(1000)
})
