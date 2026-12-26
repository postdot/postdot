import { expect, test } from 'bun:test'

import {
    clampBrowserWidth,
    readBrowserPanelPreferences,
    saveBrowserPanelPreferences,
} from './browser-panel'

test('clamps the split width between 480 px and 70 percent', () => {
    expect(clampBrowserWidth(200, 1440)).toBe(480)
    expect(clampBrowserWidth(640, 1440)).toBe(640)
    expect(clampBrowserWidth(5000, 1440)).toBe(1007)
    expect(clampBrowserWidth(640, 800)).toBe(560)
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
