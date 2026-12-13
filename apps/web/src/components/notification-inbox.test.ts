import { expect, test } from 'bun:test'

import {
    closePanelOnEscape,
    mentionsRefetchInterval,
    MENTIONS_FALLBACK_INTERVAL_MS,
} from './notification-inbox'

test('Escape closes the notifications panel', () => {
    let closed = 0
    closePanelOnEscape({ key: 'Escape' }, () => {
        closed += 1
    })
    expect(closed).toBe(1)
})

test('other keys leave the notifications panel open', () => {
    let closed = 0
    for (const key of ['Tab', 'Enter', 'a', 'ArrowDown']) {
        closePanelOnEscape({ key }, () => {
            closed += 1
        })
    }
    expect(closed).toBe(0)
})

test('mentions do not poll while realtime is connected', () => {
    expect(mentionsRefetchInterval({ sseConnected: true, tabVisible: true })).toBe(false)
    expect(mentionsRefetchInterval({ sseConnected: true, tabVisible: false })).toBe(false)
})

test('mentions never poll in the background', () => {
    expect(mentionsRefetchInterval({ sseConnected: false, tabVisible: false })).toBe(false)
})

test('mentions fall back gently only while disconnected and visible', () => {
    expect(mentionsRefetchInterval({ sseConnected: false, tabVisible: true })).toBe(
        MENTIONS_FALLBACK_INTERVAL_MS
    )
    expect(MENTIONS_FALLBACK_INTERVAL_MS).toBeGreaterThanOrEqual(30_000)
})
