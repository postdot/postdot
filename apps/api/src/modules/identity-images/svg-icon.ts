import { identityImageMaxBytes, identityImageMaxDimension } from '@postdot/db'
import { Resvg } from '@resvg/resvg-js'

/**
 * Rasterizes a downloaded SVG icon to PNG at the stored identity image size.
 * The SVG itself is never stored or served. Resvg does not fetch external
 * resources, and system fonts stay disabled, so a hostile document cannot
 * make the server load anything while it renders.
 */
export function rasterizeSvgIcon(bytes: Uint8Array): Uint8Array {
    if (bytes.byteLength === 0 || bytes.byteLength > identityImageMaxBytes) {
        throw new Error('SVG icon is empty or too large')
    }
    // Entity declarations allow exponential expansion from a small input.
    // Real icons do not need them.
    if (/<!entity/i.test(Buffer.from(bytes).toString('latin1'))) {
        throw new Error('SVG icon with entity declarations is not supported')
    }
    const png = new Resvg(Buffer.from(bytes), {
        fitTo: { mode: 'width', value: identityImageMaxDimension },
        font: { loadSystemFonts: false },
        logLevel: 'error',
    })
        .render()
        .asPng()
    if (png.byteLength === 0) {
        throw new Error('SVG icon rendered no image')
    }
    return png
}
