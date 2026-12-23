import { expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

import { FONTS } from '@postdot/image-model'

const css = readFileSync(join(import.meta.dir, 'fonts.css'), 'utf8')

test('every font has a stack that also reaches an Arabic-script face', () => {
    for (const { id } of FONTS) {
        const stack = new RegExp(`--font-canvas-${id}:([^;]+);`, 'u').exec(css)?.[1] ?? ''
        expect([id, /--font-canvas-script|Noto Sans Arabic|Vazirmatn/u.test(stack)]).toEqual([
            id,
            true,
        ])
    }
})
