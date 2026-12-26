import { afterAll, describe, expect, it } from 'bun:test'
import { join } from 'node:path'

import {
    cleanSvg,
    createBlankDocument,
    createVector,
    parseDocument,
    splitVector,
    type ImageDocument,
    type VectorLayer,
} from '@postdot/image-model'

import { createDesignRenderer } from './client'

const renderer = createDesignRenderer({
    command: [process.execPath, join(import.meta.dir, 'process.ts')],
})
afterAll(() => renderer.stop())

const page = { width: 480, height: 360, color: '#ffffff' }

function holding(inside: string, look: Partial<VectorLayer> = {}, root = 'viewBox="0 0 240 180"') {
    const drawing = cleanSvg(`<svg xmlns="http://www.w3.org/2000/svg" ${root}>${inside}</svg>`)!
    const layer = createVector(drawing.svg, { width: 480, height: 360 }, look)
    return { document: { ...createBlankDocument(), page, layers: [layer] }, layer }
}

async function pixels(document: ImageDocument) {
    const { createCanvas, loadImage } = await import('@napi-rs/canvas')
    const drawn = { document: JSON.stringify(document), images: [], format: 'png' } as const
    const image = await loadImage((await renderer.render(drawn)).bytes)
    const context = createCanvas(image.width, image.height).getContext('2d')
    context.drawImage(image, 0, 0)
    return context.getImageData(0, 0, image.width, image.height).data
}

/** The share of the pixels that are clearly another color. Smooth edges differ a little. */
async function difference(one: ImageDocument, other: ImageDocument) {
    const [a, b] = await Promise.all([pixels(one), pixels(other)])
    let found = 0
    for (let at = 0; at < a.length; at += 4)
        if ([0, 1, 2].some(channel => Math.abs(a[at + channel]! - b[at + channel]!) > 48))
            found += 1
    return found / (a.length / 4)
}

async function apart(inside: string, look?: Partial<VectorLayer>, root?: string) {
    const { document, layer } = holding(inside, look, root)
    const split = splitVector(document, layer.id)
    if (split === null) throw new Error('It did not come apart')
    // What is kept is what is read back.
    const read = parseDocument(JSON.parse(JSON.stringify(split.document)))!
    expect(read.layers).toHaveLength(split.document.layers.length)
    expect(await difference(document, read)).toBeLessThan(0.002)
    return read.layers
}
const kinds = (layers: ImageDocument['layers']) => layers.map(({ kind }) => kind).join(' ')

const shapes = `
    <rect width="100%" height="100%" fill="#fdf0d5"/>
    <g id="left-leaf" transform="translate(60 90) rotate(30)" stroke="#003049" stroke-width="3">
        <ellipse rx="40" ry="18" fill="seagreen"/>
        <path d="M-40 0H40" stroke-linecap="round" fill="none"/>
    </g>
    <circle cx="180" cy="50" r="22" fill="hsl(40 90% 55%)" opacity=".8"/>
    <path d="M120 150c10-40 40-40 50 0s-20 20-25 5-15 10-25-5z" fill="rgb(193,18,31)"/>
    <path d="M130 100a20 12 25 1 0 30 8q8-18 20 0t20 0" fill="none" stroke="#111" stroke-width="2"/>
    <polygon points="20,20 60,20 40,50" fill="#669bbc" transform="skewX(15)"/>
    <rect x="195" y="120" width="30" height="40" rx="6" fill="#780000" stroke="#111" stroke-width="2"/>`

describe('a drawing taken apart', () => {
    it('looks the same in layers of its own', async () => {
        const layers = await apart(shapes)
        expect(kinds(layers)).toBe('shape shape path shape path path path shape')
    })

    it('looks the same turned, stretched, or in a corner', async () => {
        await apart(shapes, { x: 200, y: 40, width: 200, height: 150, rotation: 20 })
        await apart(shapes, { x: 10, y: 10, width: 400, height: 120 })
        await apart(shapes, {}, 'viewBox="-20 -10 400 200" width="300" height="300"')
    })

    it('keeps what no layer can show as smaller drawings', async () => {
        const layers = await apart(`
            <defs>
                <linearGradient id="sky" x2="0" y2="1"><stop stop-color="#0077b6"/><stop offset="1" stop-color="#caf0f8"/></linearGradient>
                <clipPath id="round"><circle cx="60" cy="120" r="30"/></clipPath>
                <filter id="soft"><feGaussianBlur stdDeviation="6"/></filter>
            </defs>
            <rect width="240" height="100" fill="url(#sky)"/>
            <g clip-path="url(#round)"><rect x="20" y="80" width="80" height="80" fill="#c1121f"/></g>
            <path d="M150 110h60v50h-60zM165 122v26h30v-26z" fill="#003049"/>
            <path d="M120 170h100" stroke="#111" stroke-dasharray="6 4" stroke-width="3"/>
            <circle cx="200" cy="40" r="14" fill="#fff" filter="url(#soft)"/>
            <circle cx="40" cy="40" r="14" fill="#ffd60a"/>`)
        expect(kinds(layers)).toBe('vector vector vector vector vector shape')
        // Where it stands, not over the whole of the drawing.
        expect(layers[1]).toMatchObject({ x: 40, y: 160, width: 160 })
    })

    it('keeps together what is seen through as one', async () => {
        const over =
            '<g opacity=".5"><circle cx="60" cy="60" r="40"/><circle cx="90" cy="60" r="40"/></g>'
        const beside =
            '<g opacity=".5"><circle cx="60" cy="150" r="10"/><circle cx="90" cy="150" r="10"/></g>'
        expect(kinds(await apart(over + beside))).toBe('vector shape shape')
    })

    it('shows nothing past its own edges', async () => {
        const inside =
            '<circle cx="0" cy="90" r="60" fill="#c1121f"/><circle cx="120" cy="90" r="20"/>'
        const corner = await apart(inside, { x: 200, y: 40, width: 240, height: 180 })
        expect(kinds(corner)).toBe('vector shape')
        // The edge of the page cuts it already.
        expect(kinds(await apart(inside))).toBe('shape shape')
    })

    it('draws what is repeated where it is repeated', async () => {
        const layers = await apart(`<defs><g id="tree"><path d="M0 0l12 30h-24z" fill="#2d6a4f"/>
            <rect x="-3" y="30" width="6" height="10" fill="#7f4f24"/></g></defs>
            <use href="#tree" x="50" y="60"/><use href="#tree" transform="translate(150 40) scale(2)"/>`)
        expect(kinds(layers)).toBe('path shape path shape')
    })

    it('joins its smallest shapes when there are too many', async () => {
        const dots = Array.from(
            { length: 300 },
            (_, at) =>
                `<circle cx="${10 + (at % 20) * 11}" cy="${10 + Math.floor(at / 20) * 11}" r="4" fill="#${(at * 13_331 + 4_096).toString(16).padStart(6, '0').slice(-6)}"/>`
        )
        expect(await apart(dots.join(''))).toHaveLength(64)
    })
})
