import { describe, expect, test } from 'bun:test'

import { popoverPlace } from './popover-place'

describe('a popover stays on the screen', () => {
    for (const screen of [320, 384, 412, 800])
        for (const rtl of [false, true])
            test(`${screen} wide, ${rtl ? 'right to left' : 'left to right'}`, () => {
                for (const x of [0, 40, screen / 2, screen - 40]) {
                    const { start, width } = popoverPlace({ x, width: 40 }, screen, rtl)
                    const from = (rtl ? screen - x - 40 : x) + start
                    expect(from).toBeGreaterThanOrEqual(12)
                    expect(from + width).toBeLessThanOrEqual(screen - 12)
                }
            })
})
