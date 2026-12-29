import { afterEach, describe, expect, it } from 'bun:test'
import { join } from 'node:path'

import {
    createBlankDocument,
    createImage,
    createShape,
    createText,
    MAX_LAYERS,
    MAX_PATH_POINTS,
    pathOf,
    type Layer,
} from '@postdot/image-model'

import { createDesignRenderer, type DesignRenderer, type RendererOptions } from './client'

const command = [process.execPath, join(import.meta.dir, 'process.ts')]
const pixel = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
    'base64'
)
const design = (...layers: Layer[]) =>
    JSON.stringify({
        ...createBlankDocument(),
        page: { width: 400, height: 200, color: '#ffffff' },
        layers,
    })

const renderers: DesignRenderer[] = []
const renderer = (options: Partial<RendererOptions> = {}) => {
    const made = createDesignRenderer({ command, ...options })
    renderers.push(made)
    return made
}
afterEach(() => {
    for (const made of renderers.splice(0)) made.stop()
})

/** How many pixels of a drawing are of this color. */
async function count(bytes: Uint8Array, [r, g, b]: readonly [number, number, number]) {
    const { createCanvas, loadImage } = await import('@napi-rs/canvas')
    const image = await loadImage(bytes)
    const ctx = createCanvas(image.width, image.height).getContext('2d')
    ctx.drawImage(image, 0, 0)
    const { data } = ctx.getImageData(0, 0, image.width, image.height)
    let found = 0
    for (let at = 0; at < data.length; at += 4)
        if (data[at] === r && data[at + 1] === g && data[at + 2] === b) found += 1
    return found
}

describe('the renderer', () => {
    it('draws a design at its size, or smaller, and says where everything stands', async () => {
        const draw = renderer()
        expect(draw.running()).toBe(false)
        const document = design(
            { ...createShape('rect', '#ff0000'), x: 0, y: 0, width: 100, height: 100 },
            { ...createText({ text: 'Tide', fontSize: 40, color: '#000000' }), x: 150, y: 50 }
        )
        const whole = await draw.render({ document, images: [], format: 'png' })
        expect([whole.width, whole.height]).toEqual([400, 200])
        expect(await count(whole.bytes, [255, 0, 0])).toBe(10_000)
        // The box of a text is not known before it is written.
        expect(whole.boxes[1]!.width).toBeGreaterThan(60)
        const small = await draw.render({ document, images: [], format: 'webp', edge: 100 })
        expect([small.width, small.height]).toEqual([100, 50])
        const { document: fitted } = await draw.measure({ document })
        expect(JSON.parse(fitted).layers[1].width).toBeCloseTo(whole.boxes[1]!.width)
    }, 20_000)

    it('writes the scripts of every language Postdot speaks', async () => {
        const { GlobalFonts } = await import('@napi-rs/canvas')
        const draw = renderer()
        const picture = async (text: string) => {
            const { bytes } = await draw.render({
                document: design({
                    ...createText({ text, fontSize: 80, color: '#000000', typeface: 'poster' }),
                    x: 20,
                    y: 20,
                }),
                images: [],
                format: 'png',
            })
            return Buffer.from(bytes).toString('base64')
        }
        // Two letters of the same script: a missing one is drawn as the same box as the other.
        const pairs = [
            ['ğ', 'ş'],
            ['Н', 'ж'],
            ['Đ', 'ể'],
            ['ع', 'ک'],
            ['न', 'म'],
            ['ส', 'ด'],
            ['밤', '물'],
            // Installed beside the renderer in the production image, and not on every machine.
            ...(GlobalFonts.has('Droid Sans Fallback')
                ? [
                      ['夜', '海'],
                      ['ひ', 'カ'],
                  ]
                : []),
        ]
        for (const [one, other] of pairs)
            expect([one, (await picture(one!)) === (await picture(other!))]).toEqual([one, false])
    }, 20_000)

    it('writes each weight with its own face', async () => {
        const draw = renderer()
        const inks: number[] = []
        for (const weight of [400, 700, 900]) {
            const { bytes } = await draw.render({
                document: design({
                    ...createText({
                        text: 'مرحبا',
                        fontSize: 80,
                        color: '#000000',
                        weight,
                        typeface: 'arabic',
                    }),
                    x: 20,
                    y: 20,
                }),
                images: [],
                format: 'png',
            })
            inks.push(await count(bytes, [0, 0, 0]))
        }
        expect(inks[0]!).toBeLessThan(inks[1]!)
        expect(inks[1]!).toBeLessThan(inks[2]!)
    }, 20_000)

    it('draws a path: its area, its line and the ends of it, in a picture and as a drawing', async () => {
        const draw = renderer()
        const corner = (x: number, y: number) => ({ x, y, in: null, out: null })
        const line = [corner(100, 100), corner(300, 100)]
        const inked = async (...layers: Layer[]) => {
            const { bytes } = await draw.render({
                document: design(...layers),
                images: [],
                format: 'png',
            })
            return count(bytes, [255, 0, 0])
        }
        const look = { stroke: '#ff0000', strokeWidth: 20 }
        expect(await inked(pathOf(line, false, { ...look, cap: 'butt' }))).toBe(200 * 20)
        expect(await inked(pathOf(line, false, { ...look, cap: 'square' }))).toBe(220 * 20)
        const arch = [
            { ...corner(100, 150), out: { x: 0, y: -100 } },
            { ...corner(300, 150), in: { x: 0, y: -100 } },
        ]
        // Three quarters of the box its handles make, less the round shoulders.
        const area = await inked(pathOf(arch, true, { fill: '#ff0000', stroke: null }))
        expect(area).toBeGreaterThan(11_500)
        expect(area).toBeLessThan(12_500)

        const { bytes } = await draw.render({
            document: design(pathOf(arch, true, look)),
            images: [],
            format: 'svg',
        })
        expect(Buffer.from(bytes).toString()).toMatch(/<path[^>]*\bd="M[^"]*C/u)
    }, 20_000)

    it('gets through as many wild paths as a design may hold', async () => {
        const wild = Array.from({ length: MAX_PATH_POINTS }, (_, index) => ({
            x: index % 2 ? 1e300 : -1e300,
            y: index % 3 ? 1e9 : -5,
            in: { x: 1e308, y: -1e308 },
            out: { x: -1e308, y: 1e-308 },
        }))
        const layers = Array.from({ length: MAX_LAYERS }, (_, index) => ({
            ...pathOf([{ x: 0, y: 0, in: null, out: null }], true, {
                fill: '#ff000080',
                soften: index % 8 === 0 ? 200 : 0,
            }),
            width: 1e300,
            view: { x: -1e300, y: 1e300, width: 1e-300, height: 1e300 },
            points: wild,
        }))
        const { bytes } = await renderer().render({
            document: design(...layers),
            images: [],
            format: 'png',
        })
        expect(bytes.length).toBeGreaterThan(0)
    }, 20_000)

    it('ends when idle and begins again', async () => {
        const draw = renderer({ idleMs: 50 })
        const document = design()
        await draw.measure({ document })
        await Bun.sleep(200)
        expect(draw.running()).toBe(false)
        await expect(draw.measure({ document })).resolves.toBeDefined()
    }, 20_000)

    it('refuses what it cannot read, and goes on', async () => {
        const draw = renderer()
        await expect(
            draw.render({ document: 'null', images: [], format: 'png' })
        ).rejects.toMatchObject({ reason: 'failed' })
        const document = design(createImage('photo', { width: 10, height: 10 }))
        for (const format of ['png', 'svg'] as const)
            await expect(draw.render({ document, images: [], format })).rejects.toMatchObject({
                reason: 'failed',
            })
        await expect(
            draw.render({ document, images: [['photo', Buffer.from('no picture')]], format: 'png' })
        ).rejects.toMatchObject({ reason: 'failed' })
        await expect(
            draw.render({ document, images: [['photo', pixel]], format: 'png' })
        ).resolves.toBeDefined()
    }, 20_000)

    it('gives up on a design that takes too long, and on a crowd', async () => {
        const slow = renderer({
            command: [
                process.execPath,
                '-e',
                'setInterval(() => {}, 1000); process.on("message", () => {})',
            ],
            timeoutMs: 100,
            waiting: 2,
        })
        const asked = [1, 2, 3].map(() =>
            slow.measure({ document: design() }).catch(error => error.reason)
        )
        expect(await Promise.all(asked)).toEqual(['timeout', 'timeout', 'busy'])
        expect(slow.running()).toBe(false)
        const absent = renderer({ command: ['/nowhere/bun'] })
        await expect(absent.measure({ document: design() })).rejects.toMatchObject({
            reason: 'unavailable',
        })
        const dying = renderer({ command: [process.execPath, '-e', 'process.exit(1)'] })
        await expect(dying.measure({ document: design() })).rejects.toMatchObject({
            reason: 'unavailable',
        })
    }, 20_000)

    it('is given none of the secrets of the server', async () => {
        process.env.POSTDOT_TEST_SECRET = 'hidden'
        const spy = renderer({
            command: [
                process.execPath,
                '-e',
                'process.on("message", job => process.send({ id: job.id, ok: false, message: JSON.stringify(process.env) }))',
            ],
        })
        const said = await spy.measure({ document: design() }).catch(error => String(error.message))
        delete process.env.POSTDOT_TEST_SECRET
        expect(said).not.toContain('hidden')
    }, 20_000)
})
