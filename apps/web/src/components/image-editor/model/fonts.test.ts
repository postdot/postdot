import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { FONTS, nearestWeight, toggleBold } from './fonts'

const css = readFileSync(join(import.meta.dir, 'fonts.css'), 'utf8')

test('every font has a stack that also reaches an Arabic-script face', () => {
    expect(new Set(FONTS.map(font => font.id)).size).toBe(FONTS.length)
    for (const { id } of FONTS) {
        const stack = new RegExp(`--font-canvas-${id}:([^;]+);`, 'u').exec(css)?.[1] ?? ''
        expect([id, /--font-canvas-script|Noto Sans Arabic|Vazirmatn/u.test(stack)]).toEqual([
            id,
            true,
        ])
    }
})

test('asks a face only for weights it has', () => {
    expect(nearestWeight('poppins', 500)).toBe(400)
    expect(nearestWeight('bebas', 800)).toBe(400)
    expect(toggleBold({ typeface: 'inter', weight: 400 })).toBe(700)
    expect(toggleBold({ typeface: 'inter', weight: 800 })).toBe(400)
})
