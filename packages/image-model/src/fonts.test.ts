import { expect, test } from 'bun:test'

import { FONTS, nearestWeight, toggleBold } from './fonts'

test('no two fonts share an id, which documents store', () => {
    expect(new Set(FONTS.map(font => font.id)).size).toBe(FONTS.length)
})

test('asks a face only for weights it has', () => {
    expect(nearestWeight('poppins', 500)).toBe(400)
    expect(nearestWeight('bebas', 800)).toBe(400)
    expect(toggleBold({ typeface: 'inter', weight: 400 })).toBe(700)
    expect(toggleBold({ typeface: 'inter', weight: 800 })).toBe(400)
})
