import { expect, test } from 'bun:test'

import {
    browserStreamPath,
    clampBrowserWidth,
    deriveBrowserPhase,
    effectiveViewportSize,
    mapFractionToViewport,
    normalizeAddressInput,
    pointerTravelMs,
    readBrowserPanelPreferences,
    resizeMessage,
    sanitizeBrowserTabUrl,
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

test('maps still-frame points against the sidecar viewport at dpr 2', () => {
    // The decoded image is 2560x1600 (device scale factor 2) but page
    // coordinates are CSS pixels: the sidecar viewport (1280x800) wins
    // over the image natural size.
    const viewport = effectiveViewportSize({
        stillFrames: true,
        stillViewport: { width: 1280, height: 800 },
        frameSize: { width: 2560, height: 1600 },
    })
    expect(viewport).toEqual({ width: 1280, height: 800 })
    expect(mapFractionToViewport(0.5, 0.25, viewport!)).toEqual({ x: 640, y: 200 })
})

test('defaults the still viewport to the image natural size, then 1280x800', () => {
    expect(
        effectiveViewportSize({ stillFrames: true, frameSize: { width: 1000, height: 500 } })
    ).toEqual({ width: 1000, height: 500 })
    expect(
        effectiveViewportSize({ stillFrames: true, frameSize: { width: 0, height: 0 } })
    ).toEqual({ width: 1280, height: 800 })
    expect(effectiveViewportSize({ stillFrames: true })).toEqual({ width: 1280, height: 800 })
})

test('rescales a release point when the viewport changed since the press', () => {
    // Pressed at the centre of a 1280x800 viewport (640, 400); the
    // viewport is now 800x600, so the same fraction lands at its centre.
    expect(mapFractionToViewport(0.5, 0.5, { width: 800, height: 600 })).toEqual({
        x: 400,
        y: 300,
    })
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

test('derives the queue phases before any frame arrives', () => {
    const waiting = { connected: true, hasState: false, owned: false }
    expect(deriveBrowserPhase({ ...waiting, queuePosition: 2 })).toBe('queued')
    expect(deriveBrowserPhase({ ...waiting, queuePosition: 0 })).toBe('starting')
    expect(deriveBrowserPhase({ ...waiting, queueCancelled: true, queuePosition: 2 })).toBe(
        'queue-cancelled'
    )
    expect(deriveBrowserPhase({ ...waiting, queueBusy: true })).toBe('busy-server')
    expect(
        deriveBrowserPhase({ connected: true, hasState: true, owned: false, queueBusy: true })
    ).toBe('busy-server')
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
        { width: 720, side: 'left', maximized: true, autoOpen: false },
        () => storage
    )
    expect(readBrowserPanelPreferences('user-1', () => storage)).toEqual({
        width: 720,
        side: 'left',
        maximized: true,
        autoOpen: false,
    })
    expect(readBrowserPanelPreferences('other', () => storage).side).toBe('right')
})

test('builds resize messages at the spec quality with the surface flag', () => {
    expect(resizeMessage(880, 700, 2, false)).toEqual({
        type: 'resize',
        width: 880,
        height: 700,
        dpr: 2,
        quality: 62,
        mobile: false,
    })
    expect(resizeMessage(390, 700, 3, true).mobile).toBe(true)
})

test('sanitizes tab urls exactly like the store so popup comparisons match', () => {
    expect(sanitizeBrowserTabUrl(' https://oauth.example/cb?code=one&next=/home#frag ')).toBe(
        'https://oauth.example/cb?next=%2Fhome'
    )
    expect(sanitizeBrowserTabUrl('https://oauth.example/cb?State=x&TOKEN=y&ok=1')).toBe(
        'https://oauth.example/cb?ok=1'
    )
    expect(sanitizeBrowserTabUrl('about:blank')).toBe('about:blank')
    expect(sanitizeBrowserTabUrl('not a url')).toBe('not a url')
})

test('builds tab titles without inventing pages', () => {
    expect(tabTitle('https://blog.example/post', '')).toBe('blog.example')
    expect(tabTitle('about:blank', '')).toBe('New tab')
    expect(tabTitle('https://blog.example/', 'Launch post')).toBe('Launch post')
    expect(browserStreamPath('p 1')).toBe('/api/projects/p%201/browser/stream?profile=default')
})
