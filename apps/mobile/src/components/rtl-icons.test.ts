import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'

const files = [
    '../screens/OverviewScreen.tsx',
    'assistant-blocks.tsx',
    'image-editor/trays.tsx',
] as const

describe('mobile directional chevrons flip in RTL', () => {
    for (const file of files) {
        test(`${file} does not render a fixed chevronRight`, () => {
            const source = readFileSync(join(import.meta.dir, file), 'utf8')

            // Every chevronRight must either swap with chevronLeft under RTL or carry mirrored={...}.
            expect(source).not.toMatch(/name="chevronRight"/)
            expect(source).not.toMatch(/name=\{shut \? 'chevronRight' : 'chevronDown'\}/)
        })
    }
})
