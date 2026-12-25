import { expect, test } from 'bun:test'

import { Glob } from 'bun'

const root = new URL('..', import.meta.url).pathname

/** Lightness, chroma and hue of a colour written as `#rrggbb` or `oklch()`. */
function oklch(color: string): readonly [number, number, number] {
    if (!color.startsWith('#')) {
        const [light = 0, chroma = 0, hue = 0] = (color.match(/[\d.]+/gu) ?? []).map(Number)
        return [light, chroma, hue]
    }
    const [r = 0, g = 0, b = 0] = [1, 3, 5]
        .map(at => Number.parseInt(color.slice(at, at + 2), 16) / 255)
        .map(part => (part <= 0.04045 ? part / 12.92 : ((part + 0.055) / 1.055) ** 2.4))
    const l = Math.cbrt(0.4122 * r + 0.5363 * g + 0.0515 * b)
    const m = Math.cbrt(0.2119 * r + 0.6807 * g + 0.1074 * b)
    const s = Math.cbrt(0.0883 * r + 0.2817 * g + 0.63 * b)
    const a = 1.978 * l - 2.4286 * m + 0.4506 * s
    const across = 0.0259 * l + 0.7828 * m - 0.8087 * s
    return [
        0.2105 * l + 0.7936 * m - 0.0041 * s,
        Math.hypot(a, across),
        ((Math.atan2(across, a) * 180) / Math.PI + 360) % 360,
    ]
}

/** Between the red of a failure and yellow: orange, and brown when it is dark. */
const isOrange = (color: string) => {
    const [light, chroma, hue] = oklch(color)
    return chroma > 0.08 && hue > 33 && hue < 80 && light < 0.85
}

const themes = [
    'packages/ui/src/styles/globals.css',
    'packages/email/src/styles.ts',
    'apps/web/src/styles.css',
    'apps/docs/src/**/*.css',
]
/** Colours that belong to someone else, or to a picture. */
const notOurs = [
    'n8n-canvas.css', // n8n's own orange, in a drawing of its editor.
    'product-page.css', // A colour picked from a photograph.
]

test('no orange or brown among the colours of Studio, the site and the emails', async () => {
    const found: string[] = []
    for (const pattern of themes)
        for await (const file of new Glob(pattern).scan(root)) {
            if (notOurs.some(name => file.endsWith(name))) continue
            // The Overview icon has one colour in Studio and on the phone: both change together.
            const text = (await Bun.file(root + file).text()).replaceAll(
                /--navigation-orange: #[0-9a-f]{6};/gu,
                ''
            )
            for (const color of text.match(/#[0-9a-f]{6}\b|oklch\([\d. ]+\)/giu) ?? [])
                if (isOrange(color)) found.push(`${file} ${color}`)
        }
    expect(found).toEqual([])
})

test('no orange or amber class of Tailwind in Studio and the shared components', async () => {
    const found: string[] = []
    for (const pattern of ['apps/web/src/**/*.tsx', 'packages/ui/src/**/*.tsx'])
        for await (const file of new Glob(pattern).scan(root)) {
            // The calendar library lists every colour an event could take; Studio gives its own.
            if (file.includes('/reui/')) continue
            const text = await Bun.file(root + file).text()
            for (const name of text.match(/\b[a-z]+-(?:orange|amber)-\d+/gu) ?? [])
                found.push(`${file} ${name}`)
        }
    expect(found).toEqual([])
})

test('the old orange is recognised', () => {
    for (const color of ['#c2570c', '#c2410c', '#b8730a', 'oklch(0.55 0.16 45)', '#ff9f5a'])
        expect(isOrange(color)).toBe(true)
    for (const color of ['#2457d6', '#a6dc2f', '#c62828', 'oklch(0.52 0.16 28)', '#5b6785'])
        expect(isOrange(color)).toBe(false)
})
