import { expect, test } from 'bun:test'

import { drawable, menuIcons } from './mobile-menu-icons'

const icons = `const glyphs: Record<IconName, IconGlyph> = {
    check: { paths: ['M5 13L9 17L19 7'] },
    dots: {
        circles: [{ cx: 5, cy: 12, r: 2 }],
    },
}
`

test('draws one glyph and nothing of the next, whether it is written on one line or many', () => {
    expect(drawable(icons, 'check').match(/pathData="[^"]*"/g)).toEqual([
        'pathData="M5 13L9 17L19 7"',
    ])
    expect(drawable(icons, 'dots')).toContain('M3 12a2 2 0 1 0 4 0a2 2 0 1 0 -4 0')
    expect(() => drawable(icons, 'missing')).toThrow('missing')
})

test('reads the names a menu can show', () => {
    expect(menuIcons("export type MenuIcon =\n    | 'pen'\n    | 'trash'\n\nexport")).toEqual([
        'pen',
        'trash',
    ])
})

test('the drawings of the app are those of its icons', async () => {
    const check = Bun.spawn(['bun', 'run', `${import.meta.dir}/mobile-menu-icons.ts`, '--check'])
    expect(await check.exited).toBe(0)
})
