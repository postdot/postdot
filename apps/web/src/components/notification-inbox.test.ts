import { beforeAll, expect, test } from 'bun:test'

import { loadLocale } from '@/lib/i18n-store'

import {
    closePanelOnEscape,
    mentionsRefetchInterval,
    MENTIONS_FALLBACK_INTERVAL_MS,
    notificationChannelNames,
} from './notification-inbox'

beforeAll(async () => {
    await loadLocale('fr')
})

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

// QA2B-11: the channel clause ended with one fixed phrase, so the French row carried a plural
// that never agreed and English dangled "and 1 more". Two names at most, then the rest counted
// in the locale's plural.
test('counts the channels a row cannot show in the locale plural', () => {
    expect(notificationChannelNames(['Alpha', 'Beta', 'Gamma'], 'en')).toBe(
        'Alpha, Beta, and 1 more'
    )
    expect(notificationChannelNames(['Alpha', 'Beta', 'Gamma', 'Delta'], 'en')).toBe(
        'Alpha, Beta, and 2 more'
    )
    // cspell:disable
    expect(notificationChannelNames(['Alpha', 'Beta', 'Gamma'], 'fr')).toBe(
        'Alpha, Beta et 1 autre'
    )
    // cspell:enable
})

test('names two channels or fewer without counting anything', () => {
    expect(notificationChannelNames(['Alpha'], 'en')).toBe('Alpha')
    expect(notificationChannelNames(['Alpha', 'Beta'], 'en')).toBe('Alpha and Beta')
})
