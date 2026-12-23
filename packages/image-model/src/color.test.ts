import { expect, test } from 'bun:test'

import { hexToHsv, hsvToHex, parseHex } from './color'

test('converts colors both ways without drift', () => {
    for (const color of ['#000000', '#ffffff', '#2457d6', '#ff0000', '#00ff7f', '#8b5cf680'])
        expect(hsvToHex(hexToHsv(color))).toBe(color)
})

test('reads the color codes people paste', () => {
    expect(parseHex('#FFF')).toBe('#ffffff')
    expect(parseHex(' 2457D6 ')).toBe('#2457d6')
    expect(parseHex('#2457d6ff')).toBe('#2457d6')
    expect(parseHex('#2457d680')).toBe('#2457d680')
    expect(parseHex('#24')).toBeNull()
    expect(parseHex('blue')).toBeNull()
})
