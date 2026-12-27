import { expect, test } from 'bun:test'

import { dragZoom, NO_ZOOM, pinchZoom, underFinger } from './picture-zoom'

const size = { width: 400, height: 800 }

test('two fingers enlarge what is between them, and never leave a gap', () => {
    const at = { x: 100, y: 600 }
    const zoom = pinchZoom(NO_ZOOM, at, at, 2, size)
    expect(zoom).toEqual({ scale: 2, x: -100, y: -600 })
    expect(underFinger(zoom, at)).toEqual(at)
    expect(pinchZoom(zoom, at, at, 0.1, size)).toEqual(NO_ZOOM)
    expect(pinchZoom(NO_ZOOM, at, at, 50, size).scale).toBe(4)
})

test('a drag moves the picture first, then the page', () => {
    const zoom = { scale: 2, x: -100, y: -780 }
    expect(dragZoom(zoom, 0, 50, size)).toEqual({
        zoom: { scale: 2, x: -100, y: -800 },
        left: { x: 0, y: 15 },
    })
    expect(dragZoom(NO_ZOOM, 0, 50, size)).toEqual({ zoom: NO_ZOOM, left: { x: 0, y: 50 } })
})
