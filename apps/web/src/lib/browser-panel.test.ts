import { expect, test } from 'bun:test'

import {
    browserStreamPath,
    clampBrowserWidth,
    deriveBrowserPhase,
    faviconUrl,
    normalizeAddressInput,
    pointerTravelMs,
    readBrowserPanelPreferences,
    saveBrowserPanelPreferences,
    tabTitle,
} from './browser-panel'

test('normalizes addresses, bare hosts, and searches', () => {
    expect(normalizeAddressInput('https://blog.example/Post')).toBe('https://blog.example/Post')
    expect(normalizeAddressInput('blog.example/post')).toBe('https://blog.example/post')
    expect(normalizeAddressInput('localhost:3000/x')).toBe('https://localhost:3000/x')
    expect(normalizeAddressInput('plain words here')).toBe(
        'https://duckduckgo.com/?q=plain%20words%20here'
    )
    expect(normalizeAddressInput('  ')).toBeNull()
    expect(normalizeAddressInput('https://user:pass@blog.example/')).toBeNull()
})

test('clamps the split width between 480 px and 70 percent', () => {
    expect(clampBrowserWidth(200, 1440)).toBe(480)
    expect(clampBrowserWidth(640, 1440)).toBe(640)
    expect(clampBrowserWidth(5000, 1440)).toBe(1007)
    expect(clampBrowserWidth(640, 800)).toBe(560)
})

test('pointer travel respects rushed actions and reduced motion', () => {
    expect(pointerTravelMs({ distancePx: 100, sinceLastMs: 1_000, reducedMotion: false })).toBe(180)
    expect(pointerTravelMs({ distancePx: 900, sinceLastMs: 1_000, reducedMotion: false })).toBe(280)
    expect(pointerTravelMs({ distancePx: 900, sinceLastMs: 100, reducedMotion: false })).toBe(0)
    expect(pointerTravelMs({ distancePx: 900, sinceLastMs: 1_000, reducedMotion: true })).toBe(0)
})

test('derives panel phases from control and stream facts', () => {
    const base = { connected: true, hasState: true, owned: false }
    expect(deriveBrowserPhase({ ...base, controlState: 'assistant' })).toBe('live-agent')
    expect(deriveBrowserPhase({ ...base, controlState: 'assistant', agentActing: true })).toBe(
        'live-acting'
    )
    expect(deriveBrowserPhase({ ...base, owned: true, controlState: 'taken' })).toBe('yours')
    expect(deriveBrowserPhase({ ...base, controlState: 'taken' })).toBe('other-tab')
    expect(
        deriveBrowserPhase({ ...base, controlState: 'paused', pauseReason: 'lease_expired' })
    ).toBe('paused-expired')
    expect(deriveBrowserPhase({ connected: false, hasState: true, owned: false })).toBe(
        'reconnecting'
    )
    expect(deriveBrowserPhase({ connected: false, hasState: false, owned: false })).toBe('starting')
    expect(deriveBrowserPhase({ ...base, controlState: 'assistant', signedOut: true })).toBe(
        'signed-out'
    )
    expect(deriveBrowserPhase({ ...base, controlState: 'assistant', accessLost: true })).toBe(
        'access-lost'
    )
})

test('round-trips panel preferences per person', () => {
    const data = new Map<string, string>()
    const storage = {
        getItem: (key: string) => data.get(key) ?? null,
        setItem: (key: string, value: string) => {
            data.set(key, value)
        },
    }
    saveBrowserPanelPreferences(
        'user-1',
        { width: 720, side: 'left', maximized: true, actualSize: true, autoOpen: false },
        () => storage
    )
    expect(readBrowserPanelPreferences('user-1', () => storage)).toEqual({
        width: 720,
        side: 'left',
        maximized: true,
        actualSize: true,
        autoOpen: false,
    })
    expect(readBrowserPanelPreferences('other', () => storage).side).toBe('right')
})

test('builds favicon and tab titles without inventing pages', () => {
    expect(faviconUrl('https://blog.example/post')).toBe('https://blog.example/favicon.ico')
    expect(faviconUrl('about:blank')).toBeNull()
    expect(tabTitle('https://blog.example/post', '')).toBe('blog.example')
    expect(tabTitle('about:blank', '')).toBe('New tab')
    expect(tabTitle('https://blog.example/', 'Launch post')).toBe('Launch post')
    expect(browserStreamPath('p 1')).toBe('/api/projects/p%201/browser/stream?profile=default')
})
