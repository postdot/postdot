import { expect, test } from 'bun:test'

import { applyMatrix } from '../canvas/adjust-pixels'
import { colorMatrix, NO_ADJUSTMENTS, type Adjustments } from './adjustments'

function adjust(color: [number, number, number], values: Partial<Adjustments>) {
    const data = new Uint8ClampedArray([...color, 200])
    applyMatrix(data, colorMatrix({ ...NO_ADJUSTMENTS, ...values }))
    return [...data] as [number, number, number, number]
}

test('each setting does what its name says and keeps transparency', () => {
    expect(adjust([200, 100, 50], {})).toEqual([200, 100, 50, 200])
    expect(adjust([100, 100, 100], { brightness: 50 })[0]).toBeGreaterThan(120)
    expect(adjust([100, 100, 100], { brightness: -50 })[0]).toBeLessThan(80)

    const [dark] = adjust([64, 64, 64], { contrast: 50 })
    const [light] = adjust([192, 192, 192], { contrast: 50 })
    expect(light - dark).toBeGreaterThan(128)

    const [r, g, b, alpha] = adjust([200, 100, 50], { saturation: -100 })
    expect(Math.max(r, g, b) - Math.min(r, g, b)).toBeLessThanOrEqual(1)
    expect(alpha).toBe(200)

    const [red, , blue] = adjust([128, 128, 128], { warmth: 60 })
    expect(red).toBeGreaterThan(blue)
})
