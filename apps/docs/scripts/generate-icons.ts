/**
 * Renders raster icons from `public/icon.svg` at build time, so tools that
 * only read PNG or ICO icons (including Postdot's own website icon import)
 * find one even though the site declares an SVG icon. The generated files
 * land in `public`, next to the SVG they come from.
 */
import { readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'

import { Resvg } from '@resvg/resvg-js'

import { appRoot } from './docs-paths'

const svg = await readFile(join(appRoot, 'public/icon.svg'))

function renderPng(width: number): Uint8Array {
    return new Resvg(svg, {
        fitTo: { mode: 'width', value: width },
        font: { loadSystemFonts: false },
        logLevel: 'error',
    })
        .render()
        .asPng()
}

function pngToIco(png: Uint8Array, width: number, height: number): Uint8Array {
    const ico = new Uint8Array(22 + png.byteLength)
    const view = new DataView(ico.buffer)
    view.setUint16(0, 0, true)
    view.setUint16(2, 1, true)
    view.setUint16(4, 1, true)
    ico[6] = width >= 256 ? 0 : width
    ico[7] = height >= 256 ? 0 : height
    ico[9] = 0
    view.setUint16(10, 1, true)
    view.setUint16(12, 32, true)
    view.setUint32(14, png.byteLength, true)
    view.setUint32(18, 22, true)
    ico.set(png, 22)
    return ico
}

const publicRoot = join(appRoot, 'public')
await writeFile(join(publicRoot, 'apple-touch-icon.png'), renderPng(180))
await writeFile(join(publicRoot, 'icon-192.png'), renderPng(192))
await writeFile(join(publicRoot, 'favicon.ico'), pngToIco(renderPng(32), 32, 32))
console.log('Icons: apple-touch-icon.png, icon-192.png, favicon.ico from icon.svg.')
